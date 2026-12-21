"use client";

import { ListFilter, X } from "lucide-react";
import { COLORS } from "@/app/clients/_components/theme";
import type { ClientAdoption } from "@/lib/clients/adoption-types";
import { stoppedAfterOne, type ScoredProgram } from "@/lib/clients/platform-programs";
import type { UsageCounts } from "@/lib/platform/normalize";
import { Card } from "../../ui";
import { WhereUsersStop } from "./all-kpis";
import { Head, Kpi, cameBack, fmtN, fmtP, programNotJudged, rate, startColor } from "./shared";

// Onglet Usage filtré sur un programme de la plateforme (demande d'Arthur du
// 2026-12-21). La plateforme donne par programme les inscrits, les démarrages et
// les sessions, depuis le début ; notes, crédits, contrat et alertes n'existent
// que pour tout le compte et ne sont donc pas montrés ici.

export function ProgramSelect({ programs, value, onChange }: { programs: ScoredProgram[]; value: number | null; onChange: (id: number | null) => void }) {
  return (
    <select
      aria-label="Platform program"
      value={value ?? ""}
      onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)}
      style={{ font: "inherit", fontSize: 12.5, fontWeight: 500, height: 32, maxWidth: 170, padding: "0 8px", border: `1px solid ${value ? COLORS.brandTint : COLORS.lineStrong}`, borderRadius: 9, background: value ? COLORS.brandTint : COLORS.bgCard, color: value ? COLORS.brandDark : COLORS.ink0 }}
    >
      <option value="">All programs</option>
      {programs.map(({ p, name }) => (
        <option key={p.program_id} value={p.program_id}>
          {name} ({fmtN(p.usage?.enrolled)})
        </option>
      ))}
    </select>
  );
}

/** Même bandeau que la liste /clients : un filtre actif se voit toujours. */
export function ProgramStrip({ name, onClear }: { name: string; onClear: () => void }) {
  return (
    <div role="status" style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", padding: "7px 14px", borderRadius: 10, background: COLORS.brandTintSoft, border: `1px solid ${COLORS.brandTint}`, fontSize: 12, color: COLORS.ink1 }}>
      <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontWeight: 700, color: COLORS.brandDark }}>
        <ListFilter size={14} />
        Filtered view
      </span>
      <span style={{ display: "inline-flex", alignItems: "center", gap: 4, padding: "2px 4px 2px 9px", borderRadius: 999, background: COLORS.bgCard, border: `1px solid ${COLORS.brandTint}` }}>
        <span style={{ color: COLORS.ink2 }}>Program</span>
        <span style={{ fontWeight: 600, color: COLORS.ink0 }}>{name}</span>
        <button type="button" aria-label="Remove the program filter" title="Remove" onClick={onClear} className="ds-filter-chip-clear" style={{ marginRight: 0 }}>
          <X size={11} strokeWidth={2.5} />
        </button>
      </span>
      <span style={{ color: COLORS.ink2 }}>Alerts, ratings, credits and contract are only known for the whole account.</span>
    </div>
  );
}

export function ProgramView({ adoption, program }: { adoption: ClientAdoption; program: ScoredProgram }) {
  const { p, score } = program;
  const u = p.usage as UsageCounts;
  const neutral = programNotJudged(p, adoption);
  // Retour après la 1re session : pas mesuré par la plateforme en AI.
  const returns = stoppedAfterOne(p.coaching_type, u) !== null;
  const statuses = p.coaching_type === "human" && u.status.ongoing !== null;
  return (
    <>
      <Card padding="16px 20px">
        <Head title="KPIs" note="All time" style={{ marginBottom: 10 }} />
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: "18px 24px" }}>
          <Kpi label="Enrolled" value={fmtN(u.enrolled)} sub={`${fmtN(Math.max(0, u.enrolled - u.started))} left to start`} />
          <Kpi label="Started" value={fmtP(rate(u.started, u.enrolled))} sub={`${fmtN(u.started)} user${u.started === 1 ? "" : "s"}`} color={startColor(u, neutral)} />
          <Kpi label="First session after" value={u.avg_days_to_first !== null ? `${Math.round(u.avg_days_to_first)} days` : "-"} sub="on average" />
          <Kpi label="Sessions per user" value={u.avg_sessions_per_started?.toFixed(1) ?? "-"} sub="among users who started" />
          {returns && <Kpi label="Came back" value={u.started ? fmtP(rate(cameBack(u), u.started)) : "-"} sub="after a first session" />}
          {statuses && <Kpi label="Coaching ongoing" value={fmtN(u.status.ongoing)} sub={`${fmtN(u.status.completed)} completed, ${fmtN(u.status.paused)} paused`} />}
        </div>
      </Card>
      <WhereUsersStop u={u} judged={!neutral && score.health !== null} returns={returns} />
    </>
  );
}
