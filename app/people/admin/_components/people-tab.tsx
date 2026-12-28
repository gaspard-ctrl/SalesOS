"use client";

// Qui participe aux entretiens, son manager, son poste. Tout compte
// CoachelloHQ apparaît ici après son premier login.

import { useState } from "react";
import { Banner } from "@/components/ui/banner";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import type { MemberOption } from "@/lib/reviews/views";
import { Chip } from "../../_components/ui";
import { useReviewsApi } from "../../_components/use-api";

export function PeopleTab({ members, hrIds }: { members: MemberOption[]; hrIds: string[] }) {
  const missing = members.filter((m) => m.active && !m.managerId);
  return (
    <>
      <p className="rv-sub">
        Everyone with a CoachelloHQ account appears here after their first login. For a new colleague: create their account in Clerk, have them log in once,
        then set them up here. A manager change applies to the next campaigns; for an open campaign, change it review by review in the campaign.
      </p>
      {missing.length ? (
        <Banner tone="warn" title={`${missing.length} participant${missing.length > 1 ? "s have" : " has"} no manager`}>
          {missing.map((m) => m.name).join(", ")}: no campaign can open with them until a manager is set.
        </Banner>
      ) : null}
      <div className="rv-card" style={{ padding: "6px 18px" }}>
        <div className="rv-table-wrap">
          <table className="rv-table rv-stack">
            <thead>
              <tr>
                <th>Person</th>
                <th>Job title</th>
                <th>Manager</th>
                <th>Participates</th>
                <th>Slack</th>
              </tr>
            </thead>
            <tbody>
              {/* Clé liée aux valeurs serveur : la ligne repart de la base après un rafraîchissement
                  (ex. donner un manager à une personne pas encore réglée l'inscrit aux campagnes). */}
              {members.map((m) => (
                <PersonRow key={`${m.userId}:${m.managerId ?? ""}:${m.active}`} member={m} members={members} isHr={hrIds.includes(m.userId)} />
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}

function PersonRow({ member: m, members, isHr }: { member: MemberOption; members: MemberOption[]; isHr: boolean }) {
  const { call } = useReviewsApi();
  // Valeurs locales : l'écran suit le clic sans attendre le rafraîchissement.
  const [managerId, setManagerId] = useState(m.managerId ?? "");
  const [active, setActive] = useState(m.active);
  const [title, setTitle] = useState(m.jobTitle ?? "");
  const patch = (body: Record<string, unknown>) => call(`m-${m.userId}`, "/api/reviews/admin/members", "PATCH", { userId: m.userId, ...body });

  return (
    <tr>
      <td data-l="Person">
        <span className="rv-strong">{m.name}</span>
        <span style={{ display: "inline-flex", gap: 4, marginLeft: 6, verticalAlign: "middle" }}>
          {isHr ? <Chip label="HR" tone="brand" /> : null}
        </span>
      </td>
      <td data-l="Job title" style={{ minWidth: 180 }}>
        <Input
          size="sm"
          value={title}
          placeholder="Job title"
          aria-label={`Job title of ${m.name}`}
          onChange={(e) => setTitle(e.target.value)}
          onBlur={() => {
            if (title.trim() !== (m.jobTitle ?? "")) void patch({ jobTitle: title });
          }}
        />
      </td>
      <td data-l="Manager" style={{ minWidth: 190 }}>
        <Select
          size="sm"
          aria-label={`Manager of ${m.name}`}
          value={managerId}
          onChange={async (e) => {
            const next = e.target.value;
            const previous = managerId;
            setManagerId(next);
            const r = await patch({ managerId: next || null });
            if (!r?.ok) setManagerId(previous);
          }}
          options={[{ value: "", label: "No manager" }, ...members.filter((x) => x.userId !== m.userId).map((x) => ({ value: x.userId, label: x.name }))]}
        />
      </td>
      <td data-l="Participates">
        <Switch
          checked={active}
          onChange={async (v) => {
            setActive(v);
            const r = await patch({ active: v });
            if (!r?.ok) setActive(!v);
          }}
        />
      </td>
      <td data-l="Slack">{m.hasSlack ? <Chip label="Connected" tone="ok" /> : <Chip label="Not found" tone="err" />}</td>
    </tr>
  );
}
