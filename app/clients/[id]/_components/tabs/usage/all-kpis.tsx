"use client";

import { COLORS } from "@/app/clients/_components/theme";
import type { ClientAdoption } from "@/lib/clients/adoption-types";
import type { ScoredProgram } from "@/lib/clients/platform-programs";
import type { CoachingType, RatingStat, UsageCounts } from "@/lib/platform/normalize";
import { billingMode, billingUnit } from "@/lib/platform/billing";
import { fmtYmd, type PeriodKey } from "@/lib/platform/windows";
import { Card } from "../../ui";
import { byLeftToStart } from "./programs-card";
import { FIRST, Head, Kpi, LAST, LEVEL_COLOR, STEP_COLORS, TD, TH, cameBack, completedOf, consumptionColor, fmtN, fmtP, notJudged, onboardingOf, programNotJudged, rate, startColor } from "./shared";

// Vue "All KPIs" de l'onglet Usage (demande d'Arthur du 2026-12-21, pour les
// CSM qui veulent le détail) : où les users s'arrêtent, tous les KPI avec les
// quatre périodes côte à côte, l'état du jour, et les mêmes KPI par programme. Pas de sélecteur de période : tout est en colonnes.

const PERIODS: PeriodKey[] = ["all", "contract", "d90", "d30"];

export function WhereUsersStop({ u, judged, returns = true }: { u: UsageCounts; judged: boolean; returns?: boolean }) {
  const onb = onboardingOf(u);
  const steps = [
    { label: "Enrolled", n: u.enrolled, color: STEP_COLORS[0] },
    ...(onb
      ? [
          { label: "Opened the onboarding", n: onb.started, color: STEP_COLORS[1] },
          { label: "Finished the onboarding", n: onb.completed, color: STEP_COLORS[2] },
        ]
      : []),
    { label: "Had a first session", n: u.started, color: STEP_COLORS[3] },
    ...(returns ? [{ label: "Came back", n: cameBack(u), color: STEP_COLORS[4] }] : []),
  ];
  // Fin du parcours (statut Completed, toujours All time ici). Ceux qui n'y
  // sont pas encore sont surtout en cours : pas de "did not get here".
  const done = completedOf(u);
  return (
    <Card padding="16px 20px 20px">
      <Head title="Where users stop" note="All time" />
      {u.enrolled === 0 ? (
        <div style={{ fontSize: 13, color: COLORS.ink2 }}>Nobody enrolled yet.</div>
      ) : (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 16 }}>
          {steps.map((s, i) => {
            // Certains démarrent sans finir l'onboarding : jamais de perte négative.
            const lost = i ? Math.max(0, steps[i - 1].n - s.n) : 0;
            return (
              <div key={s.label} style={{ minWidth: 0 }}>
                <div style={{ height: 80, display: "flex", alignItems: "flex-end", borderBottom: `1px solid ${COLORS.ink5}` }}>
                  <div style={{ width: "100%", height: `${Math.max(3, Math.min(100, (s.n / u.enrolled) * 100))}%`, background: s.color, borderRadius: "6px 6px 0 0" }} />
                </div>
                <div style={{ marginTop: 8, fontSize: 13, color: COLORS.ink1 }}>{s.label}</div>
                <div style={{ fontSize: 21, fontWeight: 700, letterSpacing: "-0.02em", color: COLORS.ink0, fontVariantNumeric: "tabular-nums" }}>
                  {fmtN(s.n)} {i > 0 && <span style={{ fontSize: 13, fontWeight: 400, letterSpacing: 0, color: COLORS.ink2 }}>{fmtP(rate(s.n, u.enrolled))}</span>}
                </div>
                {i > 0 && (
                  <div style={{ fontSize: 13, fontWeight: 500, color: judged && lost / u.enrolled >= 0.25 ? COLORS.err : lost > 0 ? COLORS.ink1 : COLORS.ink2 }}>
                    {lost > 0 ? `${fmtN(lost)} did not get here` : "No one lost"}
                  </div>
                )}
              </div>
            );
          })}
          {done && (
            <div style={{ minWidth: 0 }} title="Coaching completed on the platform (status Completed). The rate is computed on the users the platform gives a status to.">
              <div style={{ height: 80, display: "flex", alignItems: "flex-end", borderBottom: `1px solid ${COLORS.ink5}` }}>
                <div style={{ width: "100%", height: `${Math.max(3, Math.min(100, (done.completed / done.of) * 100))}%`, background: STEP_COLORS[5], borderRadius: "6px 6px 0 0" }} />
              </div>
              <div style={{ marginTop: 8, fontSize: 13, color: COLORS.ink1 }}>Completed the coaching</div>
              <div style={{ fontSize: 21, fontWeight: 700, letterSpacing: "-0.02em", color: COLORS.ink0, fontVariantNumeric: "tabular-nums" }}>
                {fmtN(done.completed)} <span style={{ fontSize: 13, fontWeight: 400, letterSpacing: 0, color: COLORS.ink2 }}>{fmtP(rate(done.completed, done.of))}</span>
              </div>
              <div style={{ fontSize: 13, fontWeight: 500, color: COLORS.ink2 }}>
                {fmtN(done.ongoing)} ongoing, {fmtN(done.paused)} paused
              </div>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}

type KpiRow = { label: string; cells: React.ReactNode[]; color?: string };

function KpiRows({ title, heads, rows }: { title: string; heads: string[] | null; rows: KpiRow[] }) {
  const w = ["32%", "17%", "17%", "17%", "17%"];
  return (
    <table style={{ width: "100%", minWidth: 820, borderCollapse: "collapse", tableLayout: "fixed", marginTop: heads ? 0 : 14 }}>
      <thead>
        <tr>
          <th scope="col" style={{ ...TH, ...FIRST, width: w[0], fontSize: 13, fontWeight: 700, color: COLORS.ink0 }}>
            {title}
          </th>
          {[0, 1, 2, 3].map((i) => (
            <th key={i} scope="col" style={{ ...TH, width: w[i + 1], ...(i === 3 ? LAST : {}) }}>
              {heads?.[i]}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.label}>
            <th scope="row" style={{ ...TD, ...FIRST, fontWeight: 500 }}>
              {r.label}
            </th>
            {r.cells.map((c, i) => (
              <td key={i} style={{ ...TD, ...(i === 0 ? { fontWeight: 600, color: r.color ?? COLORS.ink0 } : {}), ...(i === r.cells.length - 1 ? LAST : {}) }}>
                {c}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function ByPeriod({ adoption, type }: { adoption: ClientAdoption; type: CoachingType }) {
  const us = PERIODS.map((p) => adoption.usage[type]?.[p]?.usage ?? null);
  const rs = PERIODS.map((p) => adoption.ratings[p]?.ratings ?? null);
  const row = (label: string, f: (u: UsageCounts, p: PeriodKey) => React.ReactNode, color?: string): KpiRow => ({ label, cells: us.map((u, i) => (u ? f(u, PERIODS[i]) : "-")), color });
  const part = (n: number | null | undefined, of: number) => (n === null || n === undefined || !of ? "-" : `${fmtN(n)} (${fmtP(rate(n, of))})`);
  const stat = (s: RatingStat | undefined) => (s?.avg != null ? `${s.avg.toFixed(2)} (${fmtN(s.count)})` : "-");
  const fixed = (n: number | null | undefined, d: number) => (n === null || n === undefined ? "-" : n.toFixed(d));
  const start = adoption.usage[type]?.contract?.window.start;
  const onb = onboardingOf(us[0]);
  const own = rs[0]?.client_coaches;
  const usersRows = [
    row("Enrolled", (u) => fmtN(u.enrolled)),
    ...(onb ? [row("Finished the onboarding", (u) => part(u.onboarding.completed, u.enrolled))] : []),
    row("Started", (u) => part(u.started, u.enrolled), startColor(us[0], notJudged(adoption, type, "all"))),
    row("Left to start", (u) => fmtN(Math.max(0, u.enrolled - u.started))),
    // Inscrits depuis moins de 30 jours : ils n'ont pas tous eu 30 jours.
    row("First session within 30 days", (u, p) => (p === "d30" ? "Too early" : part(u.engaged_30d, u.enrolled))),
  ];
  const sessionRows = [
    row("First session after", (u) => (u.avg_days_to_first === null ? "-" : `${Math.round(u.avg_days_to_first)} days`)),
    row("Sessions per user who started", (u) => fixed(u.avg_sessions_per_started, 1)),
    row("Sessions held, estimated", (u) => (u.started === 0 ? "0" : u.avg_sessions_per_started === null ? "-" : fmtN(u.started * u.avg_sessions_per_started))),
    row("Stopped after 1 session", (u) => part(u.single_session, u.started)),
  ];
  const ratingRows: KpiRow[] = [
    { label: type === "human" ? "Sessions" : "AI", cells: rs.map((r) => stat(type === "human" ? r?.session : r?.ai)) },
    { label: "Platform", cells: rs.map((r) => stat(r?.platform)) },
    ...(type === "human" && own && own.count > 0
      ? [
          { label: "Coachello coaches", cells: rs.map((r) => stat(r?.coachello_coaches)) },
          { label: "Client's own coaches", cells: rs.map((r) => stat(r?.client_coaches)) },
        ]
      : []),
  ];
  return (
    <Card padding="16px 20px 12px">
      <Head
        title="By period"
        note="Users are counted by enrollment date, ratings by the date they were given."
      />
      <div style={{ overflowX: "auto" }}>
        <KpiRows title="Users" heads={["All time", start ? `Since ${fmtYmd(start, adoption.today)}` : "Contract to date", "Last 90 days", "Last 30 days"]} rows={usersRows} />
        <KpiRows title="Sessions" heads={null} rows={sessionRows} />
        <KpiRows title="Ratings out of 5" heads={null} rows={ratingRows} />
      </div>
    </Card>
  );
}

function RightNow({ adoption, type }: { adoption: ClientAdoption; type: CoachingType }) {
  const u = adoption.usage[type]?.all?.usage ?? null;
  const c = adoption.consumption;
  const renewal = adoption.criteria.find((x) => x.kind === "renewal_soon");
  const enrolled = Math.max(adoption.usage.human?.all?.usage?.enrolled ?? 0, adoption.usage.ai?.all?.usage?.enrolled ?? 0);
  const employees = adoption.hubspot?.employees ?? null;
  const items: Array<{ label: string; value: string; sub: string; color?: string }> = [];
  if (type === "human" && u) {
    items.push({ label: "Coaching ongoing", value: fmtN(u.status.ongoing), sub: "users" }, { label: "Coaching completed", value: fmtN(u.status.completed), sub: "users" }, { label: "Paused", value: fmtN(u.status.paused), sub: "users" });
  }
  if (adoption.types.human && c) {
    const mode = billingMode(c.subscription_method);
    const Unit = billingUnit(mode, true);
    if (mode) items.push({ label: "Billing method", value: mode.label, sub: mode.method === "mixed" ? "several platform accounts" : mode.capped ? "bought upfront" : "billed on use, no cap" });
    if (c.credits_total) {
      items.push({ label: `${Unit} left`, value: fmtN(c.credits_remaining ?? Math.max(0, c.credits_total - (c.credits_used ?? 0))), sub: `of ${fmtN(c.credits_total)} purchased` });
      items.push({ label: "Consumption pace", value: c.pace?.toFixed(2) ?? "-", sub: c.pace !== null ? `${fmtP(c.used_pct)} used, ${fmtP(c.elapsed_pct)} elapsed` : "no contract dates", color: consumptionColor(adoption) });
    } else {
      items.push({ label: `${Unit} used`, value: fmtN(c.credits_used), sub: "billed on use, no total" });
    }
  }
  items.push(
    c?.contract_end
      ? { label: "Contract end", value: renewal?.today?.replace(/^In /, "") ?? fmtYmd(c.contract_end, adoption.today), sub: fmtYmd(c.contract_end, adoption.today), color: renewal?.status === "triggered" ? LEVEL_COLOR[renewal.severity] : undefined }
      : { label: "Contract end", value: "-", sub: "date missing in HubSpot" },
  );
  if (employees) {
    const share = (enrolled / employees) * 100;
    items.push({ label: "Headcount covered", value: share >= 1 ? fmtP(share) : `${share.toFixed(1)}%`, sub: `${fmtN(enrolled)} of ${fmtN(employees)} employees` });
  }
  return (
    <Card padding="16px 20px 18px">
      <Head title="Right now" />
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(145px, 1fr))", gap: "18px 20px" }}>
        {items.map((k) => (
          <Kpi key={k.label} label={k.label} value={k.value} sub={k.sub} color={k.color} size={20} />
        ))}
      </div>
    </Card>
  );
}

function ByProgram({ adoption, type, programs }: { adoption: ClientAdoption; type: CoachingType; programs: ScoredProgram[] }) {
  const rows = programs.filter(({ p }) => p.coaching_type === type).sort((a, b) => byLeftToStart(a.p, b.p));
  const human = type === "human";
  const heads = ["Enrolled", "Started", "Within 30 days", "First session after", "Sessions / user", "Stopped after 1", ...(human ? ["Ongoing", "Completed", "Paused"] : [])];
  return (
    <Card padding="16px 20px 12px">
      <Head title="By program" note={`All time, ${human ? "human" : "AI"} coaching`} style={{ marginBottom: 6 }} />
      {rows.length === 0 ? (
        <div style={{ fontSize: 13, color: COLORS.ink2, paddingBottom: 6 }}>{adoption.programs.length ? "No program with enrolled users." : "Not collected yet: the list is read every Monday, or with Refresh usage."}</div>
      ) : (
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", minWidth: human ? 980 : 760, borderCollapse: "collapse" }}>
            <thead>
              <tr>
                <th scope="col" style={{ ...TH, ...FIRST }}>
                  Program
                </th>
                {heads.map((h, i) => (
                  <th key={h} scope="col" style={{ ...TH, ...(i === heads.length - 1 ? LAST : {}) }}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map(({ p, name }) => {
                const u = p.usage as UsageCounts;
                const cells: React.ReactNode[] = [
                  fmtN(u.enrolled),
                  <b key="s" style={{ color: startColor(u, programNotJudged(p, adoption)) }}>{`${fmtN(u.started)} (${fmtP(rate(u.started, u.enrolled))})`}</b>,
                  fmtN(u.engaged_30d),
                  u.avg_days_to_first !== null ? `${Math.round(u.avg_days_to_first)} days` : "-",
                  u.avg_sessions_per_started?.toFixed(1) ?? "-",
                  fmtN(u.single_session),
                  ...(human ? [fmtN(u.status.ongoing), fmtN(u.status.completed), fmtN(u.status.paused)] : []),
                ];
                return (
                  <tr key={p.program_id}>
                    <th scope="row" style={{ ...TD, ...FIRST, fontWeight: 500 }}>
                      {name}
                    </th>
                    {cells.map((c, i) => (
                      <td key={i} style={{ ...TD, ...(i === cells.length - 1 ? LAST : {}) }}>
                        {c}
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

export function AllKpis({ adoption, type, programs }: { adoption: ClientAdoption; type: CoachingType; programs: ScoredProgram[] }) {
  const u = adoption.usage[type]?.all?.usage ?? null;
  return (
    <>
      {u && <WhereUsersStop u={u} judged={!notJudged(adoption, type, "all")} />}
      <ByPeriod adoption={adoption} type={type} />
      <RightNow adoption={adoption} type={type} />
      <ByProgram adoption={adoption} type={type} programs={programs} />
    </>
  );
}
