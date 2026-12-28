"use client";

// Suivi d'une campagne : avancement, relances, participants, actions par
// review (relancer, changer de manager, annuler). Le nom n'ouvre la review que
// si la personne a le droit d'en lire le contenu (liste RH, manager, salarié).

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Banner } from "@/components/ui/banner";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { Modal } from "@/components/ui/modal";
import { Select } from "@/components/ui/select";
import { formatDay, formatShort } from "@/lib/reviews/dates";
import type { AdminCampaignData, AdminReviewRow, MemberOption, SideState } from "@/lib/reviews/views";
import { Chip, PageHead } from "../../../../_components/ui";
import { slackSentence, useReviewsApi } from "../../../../_components/use-api";

const STATUS_CHIP = {
  draft: { label: "Draft", tone: "neutral" },
  scheduled: { label: "Scheduled", tone: "brand" },
  open: { label: "Open", tone: "ok" },
  closed: { label: "Closed", tone: "neutral" },
} as const;

const days = (list: number[]) => (list.length ? list.map((d) => (d > 0 ? `+${d}` : String(d))).join(", ") + " days" : "none");

function side(s: SideState) {
  if (s.submittedAt) return <span>✓ {formatShort(s.submittedAt)}</span>;
  return <span className="rv-muted">{s.started ? "Draft" : "Not started"}</span>;
}

export function CampaignView({ data, members, slackMode }: { data: AdminCampaignData; members: MemberOption[]; slackMode: string }) {
  const router = useRouter();
  const { call, busy, toast } = useReviewsApi();
  const { confirm, dialog } = useConfirm();
  const { campaign, stats } = data;
  const [adding, setAdding] = useState("");
  const [managerFor, setManagerFor] = useState<AdminReviewRow | null>(null);
  const started = campaign.status === "open" || campaign.status === "closed";
  const url = `/api/reviews/admin/campaigns/${campaign.id}`;
  const inCampaign = new Set(started ? data.rows.map((r) => r.employeeId) : campaign.participantIds);
  const addable = members.filter((m) => !inCampaign.has(m.userId));

  const act = async (action: string, extra: Record<string, unknown> = {}, success?: string) => {
    const r = await call(action, url, "POST", { action, ...extra }, { quiet: false });
    if (r?.ok) toast(`${success ?? "Done."}${slackSentence(r)}`, r.slack?.failed ? "error" : "success");
    return r;
  };

  const remove = async () => {
    const ok = await confirm({
      title: "Delete this campaign?",
      description: data.rows.length ? `This deletes ${data.rows.length} review(s) and every answer in them. It cannot be undone.` : "This deletes the draft.",
      confirmLabel: "Delete",
      danger: true,
    });
    if (!ok) return;
    const r = await call("delete", url, "DELETE", undefined, { refresh: false });
    if (r?.ok) {
      toast("Campaign deleted.", "success");
      router.push("/people/admin");
    }
  };

  return (
    <>
      <PageHead
        crumbs={[
          { href: "/people/admin", label: "Admin" },
          { href: "/people/admin", label: "Campaigns" },
        ]}
        title={campaign.name}
        subtitle={`${campaign.kindLabel} · ${started ? "opened" : "opens"} ${formatDay(campaign.opensOn)} · assessments due ${formatDay(campaign.dueOn)} · 1:1s by ${formatDay(
          campaign.meetingBy,
        )} · reminders ${days(campaign.reminderDays)}${campaign.createdByName ? ` · created by ${campaign.createdByName}` : ""}`}
        right={<Chip label={STATUS_CHIP[campaign.status].label} tone={STATUS_CHIP[campaign.status].tone} />}
      />
      {campaign.intro ? <p className="rv-quote rv-pre">{campaign.intro}</p> : null}
      {slackMode !== "on" && campaign.status !== "closed" ? (
        <Banner tone="info" title={slackMode === "test" ? "Slack is in Test mode" : "Slack is off"}>
          {slackMode === "test"
            ? `Messages of this campaign go to ${campaign.createdByName ?? "its creator"}, not to the participants.`
            : "No message is sent. Switch Slack on in Messages & settings when you are ready."}
        </Banner>
      ) : null}

      {!started ? (
        <div className="rv-card">
          <h2>Participants ({campaign.participantIds.length})</h2>
          {data.participants.map((p) => (
            <div key={p.userId} className="rv-row">
              <span className="rv-grow">
                <span className="rv-strong">{p.name}</span>
                {!p.hasManager ? <span className="rv-small" style={{ color: "#b42318" }}>No manager: set it in People before opening</span> : null}
              </span>
              <Button size="sm" variant="ghost" onClick={() => act("remove_participant", { userId: p.userId }, "Removed.")}>
                Remove
              </Button>
            </div>
          ))}
          <AddParticipant addable={addable} value={adding} onChange={setAdding} onAdd={() => act("add_participant", { userId: adding }, "Added.").then(() => setAdding(""))} busy={busy === "add_participant"} />
          <p className="rv-small" style={{ marginTop: 12 }}>
            The questions are copied from the {campaign.kindLabel.toLowerCase()} template when the campaign opens.
            {campaign.status === "scheduled" ? ` It opens automatically on ${formatDay(campaign.opensOn)} at 9:00.` : ""}
          </p>
          <div style={{ display: "flex", gap: 8, marginTop: 14, flexWrap: "wrap" }}>
            <Button variant="primary" loading={busy === "open"} onClick={() => act("open", {}, "Campaign opened.")}>
              Open now
            </Button>
            <Button variant="ghost" onClick={remove} loading={busy === "delete"}>
              Delete
            </Button>
          </div>
        </div>
      ) : (
        <>
          <div className="rv-grid3">
            {[
              ["Self-assessments", stats.self],
              ["Manager assessments", stats.manager],
              ["Completed", stats.completed],
            ].map(([label, n]) => (
              <div key={label} className="rv-card rv-stat">
                <span className="rv-kicker">{label}</span>
                <b>
                  {n} <span>/ {stats.total}</span>
                </b>
                <span className="rv-progress">
                  <i style={{ width: `${stats.total ? Math.round((Number(n) / stats.total) * 100) : 0}%` }} />
                </span>
              </div>
            ))}
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            {campaign.status === "open" ? (
              <>
                <Button variant="primary" loading={busy === "remind"} onClick={() => act("remind", {}, "Reminders sent.")}>
                  Remind late now
                </Button>
                <Button
                  loading={busy === "close"}
                  onClick={async () => {
                    const ok = await confirm({ title: "Close this campaign?", description: "Reminders stop. Reviews that are not completed can still be completed after the 1:1.", confirmLabel: "Close campaign" });
                    if (ok) await act("close", {}, "Campaign closed.");
                  }}
                >
                  Close campaign
                </Button>
              </>
            ) : (
              <span className="rv-small">Closed: no more reminders. A review can still be completed.</span>
            )}
            <Button variant="ghost" onClick={remove} loading={busy === "delete"}>
              Delete
            </Button>
          </div>

          <div className="rv-card" style={{ padding: "6px 18px" }}>
            <div className="rv-table-wrap">
              <table className="rv-table rv-stack">
                <thead>
                  <tr>
                    <th>Person</th>
                    <th>Manager</th>
                    <th>Self</th>
                    <th>Manager side</th>
                    <th>Status</th>
                    <th>Slack</th>
                    <th aria-label="Actions" />
                  </tr>
                </thead>
                <tbody>
                  {data.rows.map((r) => (
                    <tr key={r.reviewId} className={r.cancelled ? "muted" : undefined}>
                      <td data-l="Person">{r.canOpen ? <Link href={`/people/r/${r.reviewId}`} className="rv-strong">{r.employeeName}</Link> : <span className="rv-strong">{r.employeeName}</span>}</td>
                      <td data-l="Manager">{r.managerName ?? <span className="rv-muted">None</span>}</td>
                      <td data-l="Self" className="nowrap">
                        {side(r.self)}
                      </td>
                      <td data-l="Manager side" className="nowrap">
                        {side(r.manager)}
                      </td>
                      <td data-l="Status">{r.cancelled ? <Chip label="Cancelled" tone="neutral" /> : <Chip label={r.chip.label} tone={r.chip.tone} />}</td>
                      <td data-l="Slack">{r.slack ? <span className={r.slack.failed ? "rv-error" : "rv-small"} style={{ margin: 0 }}>{r.slack.text}</span> : null}</td>
                      <td data-l="" className="nowrap">
                        <RowActions row={r} open={campaign.status === "open"} onManager={() => setManagerFor(r)} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="rv-small" style={{ margin: "10px 0 12px" }}>
              Open a review to read what was submitted (never the drafts).
            </p>
          </div>
          {campaign.status === "open" ? (
            <div className="rv-card">
              <h2>Add a participant</h2>
              <p className="rv-sub">They get the invitation right away, and so does their manager.</p>
              <AddParticipant addable={addable} value={adding} onChange={setAdding} onAdd={() => act("add_participant", { userId: adding }, "Added and invited.").then(() => setAdding(""))} busy={busy === "add_participant"} />
            </div>
          ) : null}
        </>
      )}

      {managerFor ? <ManagerModal row={managerFor} members={members} onClose={() => setManagerFor(null)} /> : null}
      {dialog}
    </>
  );
}

function AddParticipant({ addable, value, onChange, onAdd, busy }: { addable: MemberOption[]; value: string; onChange: (v: string) => void; onAdd: () => void; busy: boolean }) {
  if (!addable.length) return <p className="rv-small" style={{ marginTop: 10 }}>Everyone is already in this campaign.</p>;
  return (
    <div style={{ display: "flex", gap: 8, marginTop: 12, flexWrap: "wrap", alignItems: "center" }}>
      <div style={{ minWidth: 220 }}>
        <Select
          size="sm"
          aria-label="Person to add"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          options={[{ value: "", label: "Choose someone" }, ...addable.map((m) => ({ value: m.userId, label: `${m.name}${m.managerId ? "" : " (no manager)"}` }))]}
        />
      </div>
      <Button size="sm" onClick={onAdd} disabled={!value} loading={busy}>
        Add
      </Button>
    </div>
  );
}

function RowActions({ row, open, onManager }: { row: AdminReviewRow; open: boolean; onManager: () => void }) {
  const { call, busy, toast } = useReviewsApi();
  const { confirm, dialog } = useConfirm();
  const url = `/api/reviews/admin/people/${row.reviewId}`;
  if (row.completed) return null;
  return (
    <span style={{ display: "inline-flex", gap: 2 }}>
      {row.cancelled ? (
        <Button size="sm" variant="ghost" loading={busy === "restore"} onClick={() => call("restore", url, "POST", { action: "restore" }, { success: "Review restored." })}>
          Restore
        </Button>
      ) : (
        <>
          {open ? (
            <Button
              size="sm"
              variant="ghost"
              loading={busy === "remind"}
              onClick={async () => {
                const r = await call("remind", url, "POST", { action: "remind" });
                if (r?.ok) toast(`Reminder sent.${slackSentence(r)}`, "success");
              }}
            >
              Remind
            </Button>
          ) : null}
          <Button size="sm" variant="ghost" onClick={onManager}>
            Manager
          </Button>
          <Button
            size="sm"
            variant="ghost"
            loading={busy === "cancel"}
            onClick={async () => {
              const ok = await confirm({
                title: `Cancel ${row.employeeName}'s review?`,
                description: "For a departure or a leave. No more reminders; what was submitted stays in the history.",
                confirmLabel: "Cancel the review",
                danger: true,
              });
              if (ok) await call("cancel", url, "POST", { action: "cancel" }, { success: "Review cancelled." });
            }}
          >
            Cancel
          </Button>
        </>
      )}
      {dialog}
    </span>
  );
}

function ManagerModal({ row, members, onClose }: { row: AdminReviewRow; members: MemberOption[]; onClose: () => void }) {
  const { call, busy } = useReviewsApi();
  const [managerId, setManagerId] = useState(row.managerId ?? "");
  return (
    <Modal
      open
      onClose={onClose}
      title={`Manager for ${row.employeeName}`}
      description="For this review only. The new manager fills in the manager side and gets the invitation. To change it for good, use People."
      width={460}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            disabled={!managerId || managerId === row.managerId}
            loading={busy === "set_manager"}
            onClick={async () => {
              const r = await call("set_manager", `/api/reviews/admin/people/${row.reviewId}`, "POST", { action: "set_manager", managerId }, { success: "Manager changed." });
              if (r?.ok) onClose();
            }}
          >
            Save
          </Button>
        </>
      }
    >
      <Select
        aria-label="Manager"
        value={managerId}
        onChange={(e) => setManagerId(e.target.value)}
        options={[{ value: "", label: "Choose a manager" }, ...members.filter((m) => m.userId !== row.employeeId).map((m) => ({ value: m.userId, label: m.name }))]}
      />
    </Modal>
  );
}
