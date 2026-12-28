"use client";

// Création d'une campagne : type, année (et trimestre), participants, dates,
// note ajoutée aux invitations. Brouillon, programmée, ou ouverte tout de suite.

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Banner } from "@/components/ui/banner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Drawer } from "@/components/ui/drawer";
import { Input } from "@/components/ui/input";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Textarea } from "@/components/ui/textarea";
import { addDays, formatDay } from "@/lib/reviews/dates";
import { campaignName, KIND_DESCRIPTIONS } from "@/lib/reviews/templates";
import type { ReviewKind, SlackMode } from "@/lib/reviews/types";
import type { MemberOption } from "@/lib/reviews/views";
import { slackSentence, useReviewsApi } from "../../_components/use-api";

const reminderText = (days: number[]) =>
  days.length
    ? days.map((d) => (d === 0 ? "on the deadline" : d < 0 ? `${-d} day${d < -1 ? "s" : ""} before` : `${d} day${d > 1 ? "s" : ""} after`)).join(", ")
    : "no reminders";

export function NewCampaignButton({ members, today, reminderDays, slackMode }: { members: MemberOption[]; today: string; reminderDays: number[]; slackMode: SlackMode }) {
  const router = useRouter();
  const { call, busy, toast } = useReviewsApi();
  const thisYear = Number(today.slice(0, 4));
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<ReviewKind>("kickoff");
  const [year, setYear] = useState(thisYear);
  const [quarter, setQuarter] = useState(1);
  const [name, setName] = useState<string | null>(null);
  const [participants, setParticipants] = useState<string[]>(() => members.filter((m) => m.active && m.managerId).map((m) => m.userId));
  const [opensOn, setOpensOn] = useState(today);
  const [dueOn, setDueOn] = useState(addDays(today, 9));
  const [meetingBy, setMeetingBy] = useState(addDays(today, 16));
  const [intro, setIntro] = useState("");
  const [error, setError] = useState<string | null>(null);

  const autoName = campaignName(kind, year, kind === "quarterly" ? quarter : null);
  const finalName = name ?? autoName;
  const chosen = useMemo(() => members.filter((m) => participants.includes(m.userId)), [members, participants]);
  const noManager = chosen.filter((m) => !m.managerId);
  const noSlack = chosen.filter((m) => !m.hasSlack);

  const submit = async (mode: "draft" | "schedule" | "open") => {
    setError(null);
    const r = await call(
      "create",
      "/api/reviews/admin/campaigns",
      "POST",
      { mode, kind, year, quarter: kind === "quarterly" ? quarter : null, name: finalName, intro, opensOn, dueOn, meetingBy, participantIds: participants, reminderDays },
      { refresh: false, quiet: true },
    );
    if (!r) return;
    if (!r.ok) {
      setError(r.error ?? "Could not create the campaign.");
      return;
    }
    toast(
      mode === "draft" ? "Draft saved." : r.status === "open" ? `Campaign opened.${slackSentence(r)}` : `Scheduled: it opens on ${formatDay(opensOn)} at 9:00.`,
      "success",
    );
    setOpen(false);
    router.push(`/people/admin/campaigns/${r.id as string}`);
  };

  const opensLater = opensOn > today;
  return (
    <>
      <Button variant="primary" onClick={() => setOpen(true)}>
        New campaign
      </Button>
      <Drawer
        open={open}
        onClose={() => setOpen(false)}
        title="New campaign"
        subtitle={KIND_DESCRIPTIONS[kind]}
        width={640}
        footer={
          <>
            <Button variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button onClick={() => submit("draft")} loading={busy === "create"}>
              Save draft
            </Button>
            <Button variant="primary" onClick={() => submit(opensLater ? "schedule" : "open")} loading={busy === "create"}>
              {opensLater ? `Schedule for ${formatDay(opensOn)}` : "Open now"}
            </Button>
          </>
        }
      >
        <div style={{ display: "grid", gap: 18 }}>
          <div>
            <span className="rv-field-label">Type</span>
            <SegmentedControl<ReviewKind>
              options={[
                { value: "kickoff", label: "Kick-off" },
                { value: "quarterly", label: "Check-in" },
                { value: "year_end", label: "Year-end review" },
              ]}
              value={kind}
              onChange={setKind}
            />
          </div>
          <div style={{ display: "flex", gap: 16, flexWrap: "wrap" }}>
            <div>
              <span className="rv-field-label">Year</span>
              <SegmentedControl<string>
                options={[thisYear - 1, thisYear, thisYear + 1].map((y) => ({ value: String(y), label: String(y) }))}
                value={String(year)}
                onChange={(v) => setYear(Number(v))}
              />
            </div>
            {kind === "quarterly" ? (
              <div>
                <span className="rv-field-label">Quarter</span>
                <SegmentedControl<string>
                  options={[1, 2, 3].map((q) => ({ value: String(q), label: `Q${q}` }))}
                  value={String(quarter)}
                  onChange={(v) => setQuarter(Number(v))}
                />
                <span className="rv-small">No Q4: the year-end review replaces it.</span>
              </div>
            ) : null}
          </div>
          <div>
            <label className="rv-field-label" htmlFor="nc-name">
              Name
            </label>
            <Input id="nc-name" value={finalName} onChange={(e) => setName(e.target.value)} />
          </div>

          <div>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 8 }}>
              <span className="rv-field-label">Participants ({participants.length})</span>
              <span style={{ display: "flex", gap: 8 }}>
                <button type="button" className="rv-var" onClick={() => setParticipants(members.filter((m) => m.active && m.managerId).map((m) => m.userId))}>
                  Everyone participating
                </button>
                <button type="button" className="rv-var" onClick={() => setParticipants([])}>
                  Clear
                </button>
              </span>
            </div>
            <div style={{ border: "1px solid #ececf0", borderRadius: 12, padding: "4px 12px", maxHeight: 280, overflowY: "auto" }}>
              {members.map((m) => (
                <div key={m.userId} className="rv-row" style={{ padding: "8px 0" }}>
                  <Checkbox
                    checked={participants.includes(m.userId)}
                    onChange={(c) => setParticipants((p) => (c ? [...p, m.userId] : p.filter((x) => x !== m.userId)))}
                    label={
                      <span>
                        <span className="rv-strong">{m.name}</span>
                        <span className="rv-small">
                          {[m.jobTitle, m.managerName ? `Manager: ${m.managerName}` : "No manager", m.active ? null : "not participating"].filter(Boolean).join(" · ")}
                        </span>
                      </span>
                    }
                  />
                </div>
              ))}
            </div>
            {noManager.length ? (
              <p className="rv-error">
                No manager for {noManager.map((m) => m.name).join(", ")}: set it in People, or untick them. The campaign can be saved as a draft meanwhile.
              </p>
            ) : null}
            {noSlack.length ? (
              <p className="rv-small" style={{ marginTop: 6 }}>
                No Slack account found for {noSlack.map((m) => m.name).join(", ")}: they won&apos;t get the messages, tell them directly.
              </p>
            ) : null}
          </div>

          <div className="rv-grid3" style={{ gap: 12 }}>
            <div>
              <label className="rv-field-label" htmlFor="nc-opens">
                Opens on
              </label>
              <Input id="nc-opens" type="date" value={opensOn} min={today} onChange={(e) => setOpensOn(e.target.value)} />
            </div>
            <div>
              <label className="rv-field-label" htmlFor="nc-due">
                Assessments due
              </label>
              <Input id="nc-due" type="date" value={dueOn} onChange={(e) => setDueOn(e.target.value)} />
            </div>
            <div>
              <label className="rv-field-label" htmlFor="nc-meet">
                1:1s by
              </label>
              <Input id="nc-meet" type="date" value={meetingBy} onChange={(e) => setMeetingBy(e.target.value)} />
            </div>
          </div>
          <p className="rv-small" style={{ marginTop: -8 }}>
            Reminders: {reminderText(reminderDays)}, for the assessments and then for the 1:1. Change the defaults in Messages &amp; settings.
          </p>

          <div>
            <label className="rv-field-label" htmlFor="nc-intro">
              Note added to the invitations (optional)
            </label>
            <Textarea id="nc-intro" minRows={2} value={intro} onChange={(e) => setIntro(e.target.value)} placeholder="Short one this time: 10 minutes, focus on your objectives." />
          </div>

          {slackMode !== "on" ? (
            <Banner tone="info" title={slackMode === "test" ? "Slack is in Test mode" : "Slack is off"}>
              {slackMode === "test"
                ? "Every message of this campaign goes to you, with the name of the person it was meant for. Switch to On in Messages & settings to reach people."
                : "No message will be sent. The campaign opens quietly; invitations go out once Slack is switched on."}
            </Banner>
          ) : null}
          {error ? <Banner tone="err">{error}</Banner> : null}
        </div>
      </Drawer>
    </>
  );
}
