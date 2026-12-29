"use client";

import { Fragment } from "react";
import { COLORS } from "@/app/clients/_components/theme";
import type { ClientAdoption } from "@/lib/clients/adoption-types";
import type { CoachingType, UsageCounts } from "@/lib/platform/normalize";
import { billingMode, billingUnit } from "@/lib/platform/billing";
import { fmtYmd, type PeriodKey } from "@/lib/platform/windows";
import { InfoTip } from "../../info-tip";
import { PotentialTip } from "../../score-explain";
import { Card } from "../../ui";
import { Head, Kpi, Line, STEP_COLORS, cameBack, completedOf, consumptionColor, fmtN, fmtP, onboardingOf, rate, ratingColor, ratings, startColor, notJudged } from "./shared";

// Blocs de la vue d'ensemble de l'onglet Usage (maquette du 2026-12-21) : KPI,
// Users, Contract, Satisfaction, Potential. La période n'agit que sur les KPI
// (hors crédits) et Users ; le reste dit sa propre fenêtre.

export const PERIOD_NOTE: Record<PeriodKey, string> = {
  all: "All time",
  contract: "Users enrolled since the contract started",
  d90: "Users enrolled in the last 90 days",
  d30: "Users enrolled in the last 30 days",
};

/** Raison d'une période vide. */
export function missingPeriod(period: PeriodKey): string {
  return period === "contract" ? "No contract start date: this period is not available." : "Not collected yet for this period.";
}

function creditsKpi(a: ClientAdoption): { label: string; value: string; sub: string } | null {
  const c = a.consumption;
  if (!a.types.human || !c || (c.credits_used === null && !c.credits_total)) return null;
  const label = `${billingUnit(billingMode(c.subscription_method), true)} used`;
  if (c.credits_total && c.used_pct !== null) {
    return { label, value: fmtP(c.used_pct), sub: c.elapsed_pct !== null ? `${fmtP(c.elapsed_pct)} of the contract elapsed` : `${fmtN(c.credits_used)} of ${fmtN(c.credits_total)}, no ${c.contract_end ? "start" : "end"} date` };
  }
  return { label, value: fmtN(c.credits_used), sub: "Billed on use, no total" };
}

export function KpiCard({ adoption, type, period, onSeeAll }: { adoption: ClientAdoption; type: CoachingType; period: PeriodKey; onSeeAll: () => void }) {
  const u = adoption.usage[type]?.[period]?.usage ?? null;
  const d90 = adoption.usage[type]?.d90?.usage ?? null;
  const r = adoption.ratings[period]?.ratings?.[type === "human" ? "session" : "ai"] ?? null;
  const credits = creditsKpi(adoption);
  return (
    <Card padding="16px 20px">
      <Head
        title="KPIs"
        note={u ? PERIOD_NOTE[period] : missingPeriod(period)}
        right={
          <button type="button" className="ch-link" style={{ fontSize: 13 }} onClick={onSeeAll}>
            See all KPIs
          </button>
        }
        style={{ marginBottom: 10 }}
      />
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: "18px 24px" }}>
        <Kpi label="Enrolled" value={fmtN(u?.enrolled)} sub={period === "all" ? (d90 ? `${fmtN(d90.enrolled)} in the last 90 days` : null) : "in this period"} />
        <Kpi label="Started" value={fmtP(rate(u?.started, u?.enrolled))} sub={u ? `${fmtN(u.started)} user${u.started === 1 ? "" : "s"}` : null} color={startColor(u, notJudged(adoption, type, period))} />
        <Kpi label="First session after" value={u?.avg_days_to_first != null ? `${Math.round(u.avg_days_to_first)} days` : "-"} sub="on average" />
        <Kpi label="Sessions per user" value={u?.avg_sessions_per_started?.toFixed(1) ?? "-"} sub="among users who started" />
        <Kpi label={type === "human" ? "Session rating" : "AI rating"} value={r?.avg != null ? `${r.avg.toFixed(1)} / 5` : "-"} sub={r?.count ? ratings(r.count) : "No rating"} color={ratingColor(adoption, r, type)} />
        {credits && <Kpi label={credits.label} value={credits.value} sub={credits.sub} color={consumptionColor(adoption)} />}
      </div>
    </Card>
  );
}

function FunnelRow({ label, n, of, color, title }: { label: string; n: number; of: number; color: string; title?: string }) {
  const p = rate(n, of);
  return (
    <div title={title} style={{ display: "grid", gridTemplateColumns: "88px minmax(0, 1fr) 92px", gap: 12, alignItems: "center", fontSize: 13 }}>
      <span style={{ color: COLORS.ink0 }}>{label}</span>
      <div style={{ height: 20, borderRadius: 6, background: COLORS.bgSoft, overflow: "hidden" }}>
        <div style={{ height: 20, borderRadius: 6, width: `${Math.min(100, p ?? 0)}%`, background: color }} />
      </div>
      <span style={{ textAlign: "right", fontVariantNumeric: "tabular-nums" }}>
        <b style={{ fontSize: 14.5, color: COLORS.ink0 }}>{fmtN(n)}</b> {n !== of && <span style={{ color: COLORS.ink2 }}>{fmtP(p)}</span>}
      </span>
    </div>
  );
}

function newUsersText(adoption: ClientAdoption, type: CoachingType): { who: string; value: string } | null {
  const cm = adoption.usage[type]?.cohort_mature;
  if (!cm?.usage) return null;
  const { enrolled, started } = cm.usage;
  return {
    who: `New users, enrolled ${fmtYmd(cm.window.start, adoption.today)} to ${fmtYmd(cm.window.end, adoption.today)}`,
    value: enrolled === 0 ? "nobody" : enrolled < 5 ? `${enrolled} user${enrolled === 1 ? "" : "s"}, too few to compare` : `${fmtN(started)} of ${fmtN(enrolled)} started`,
  };
}

export function UsersCard({ adoption, type, period }: { adoption: ClientAdoption; type: CoachingType; period: PeriodKey }) {
  const u: UsageCounts | null = adoption.usage[type]?.[period]?.usage ?? null;
  const onb = onboardingOf(u);
  // Statuts plateforme : ne suivent la cohorte qu'en All time (cf. completedOf).
  const done = period === "all" ? completedOf(u) : null;
  const fresh = newUsersText(adoption, type);
  return (
    <Card padding="16px 20px 18px">
      <Head title="Users" note={u ? PERIOD_NOTE[period] : null} />
      {!u ? (
        <div style={{ fontSize: 13, color: COLORS.ink2 }}>{missingPeriod(period)}</div>
      ) : u.enrolled === 0 ? (
        <div style={{ fontSize: 13, color: COLORS.ink2 }}>Nobody enrolled in this period.</div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 9 }}>
          <FunnelRow label="Enrolled" n={u.enrolled} of={u.enrolled} color={STEP_COLORS[0]} />
          {onb && <FunnelRow label="Onboarded" n={onb.completed} of={u.enrolled} color={STEP_COLORS[1]} />}
          <FunnelRow label="Started" n={u.started} of={u.enrolled} color={STEP_COLORS[3]} />
          <FunnelRow label="Came back" n={cameBack(u)} of={u.enrolled} color={STEP_COLORS[4]} />
          {done && (
            <FunnelRow
              label="Completed"
              n={done.completed}
              of={done.of}
              color={STEP_COLORS[5]}
              title={`Coaching completed on the platform. ${fmtN(done.ongoing)} still ongoing, ${fmtN(done.paused)} paused.`}
            />
          )}
        </div>
      )}
      {fresh && (
        <div style={{ marginTop: 14, paddingTop: 12, borderTop: `1px solid ${COLORS.line}`, fontSize: 13, color: COLORS.ink2 }}>
          {fresh.who}: <b style={{ color: COLORS.ink0 }}>{fresh.value}</b>
        </div>
      )}
    </Card>
  );
}

function ContractBar({ label, sub, pct, color }: { label: string; sub: string; pct: number; color: string }) {
  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 12, fontSize: 13, color: COLORS.ink0 }}>
        <span>
          {label} <span style={{ color: COLORS.ink2 }}>{sub}</span>
        </span>
        <b style={{ fontVariantNumeric: "tabular-nums" }}>{fmtP(pct)}</b>
      </div>
      <div style={{ height: 9, borderRadius: 99, background: COLORS.sand, marginTop: 6, overflow: "hidden" }}>
        <div style={{ height: 9, borderRadius: 99, width: `${Math.min(100, pct)}%`, background: color }} />
      </div>
    </div>
  );
}

export function ContractCard({ adoption, hubspotUrl }: { adoption: ClientAdoption; hubspotUrl: string | null }) {
  const c = adoption.consumption;
  const human = adoption.types.human;
  const alertColor = consumptionColor(adoption);
  const date = (d: string | null) => fmtYmd(d, adoption.today);
  // Mode de facturation de la plateforme (licence, crédits, à l'usage) : seul
  // un compte humain en a un (null en AI).
  const mode = human ? billingMode(c?.subscription_method) : null;
  const unit = billingUnit(mode);
  const text: string[] = [];
  if (human && c && !c.credits_total) text.push(c.credits_used ? `${fmtN(c.credits_used)} ${unit} used. ${mode && !mode.capped ? mode.explain : "The platform gives no purchased total, so there is nothing to compare with."}` : `No ${unit} purchased or used on the platform.`);
  if (!human) text.push("AI account: the platform has no credits to track.");
  if (c?.projected_pct != null && c.pace !== null) text.push(`At this pace, ${fmtP(c.projected_pct)} of the ${unit} will be used by the end of the contract.`);
  if (c?.contract_end && c.elapsed_pct === null) text.push(`The contract ends ${date(c.contract_end)}.`);
  if (c?.dates_disagree) text.push("HubSpot and the platform disagree on the end date.");
  return (
    <Card padding="16px 20px 18px">
      <Head
        title="Contract"
        note="Current"
        right={
          mode && (
            <span style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: 12.5, color: COLORS.ink2 }}>
              Billing <b style={{ color: COLORS.ink0, fontWeight: 600 }}>{mode.label}</b>
              <InfoTip label="Billing method" size={13}>
                {mode.explain} Billing method set on the Coachello platform.
              </InfoTip>
            </span>
          )
        }
      />
      <div style={{ display: "flex", flexDirection: "column", gap: 13 }}>
        {human && c?.credits_total && c.used_pct !== null ? (
          <ContractBar label={`${billingUnit(mode, true)} used`} sub={`${fmtN(c.credits_used)} of ${fmtN(c.credits_total)}`} pct={c.used_pct} color={alertColor === COLORS.ink0 ? (c.pace !== null ? COLORS.ok : COLORS.ink3) : alertColor} />
        ) : null}
        {c?.elapsed_pct != null && <ContractBar label="Contract elapsed" sub={`${date(c.contract_start)} to ${date(c.contract_end)}`} pct={c.elapsed_pct} color={COLORS.ink3} />}
        {text.length > 0 && <div style={{ fontSize: 13, color: COLORS.ink1, lineHeight: 1.5 }}>{text.join(" ")}</div>}
        {(!c?.contract_end || c.contract_end_from !== "hubspot") && (
          <div style={{ background: COLORS.warnTint, border: `1px solid ${COLORS.warnLine}`, borderRadius: 10, padding: "10px 14px", display: "flex", alignItems: "center", gap: "8px 16px", flexWrap: "wrap", fontSize: 13, color: COLORS.ink0 }}>
            <span style={{ flex: "1 1 220px" }}>{!c?.contract_end
                ? `No contract end date: ${human ? "pace and renewal are" : "renewal is"} not checked.`
                : `End date found ${c.contract_end_from === "conversations" ? "in the exchanges with the client" : "on the platform"}, missing in HubSpot.`}</span>
            {hubspotUrl && (
              <a href={hubspotUrl} target="_blank" rel="noreferrer" className="ch-link">
                Add it in HubSpot
              </a>
            )}
          </div>
        )}
      </div>
    </Card>
  );
}

export function SatisfactionCard({ adoption, type }: { adoption: ClientAdoption; type: CoachingType }) {
  const key = type === "human" ? "session" : "ai";
  const r = adoption.ratings;
  const rows: Array<{ label: string; s: { avg: number | null; count: number } | null | undefined; color?: string }> = [
    { label: "Last 90 days", s: r.d90?.ratings?.[key], color: ratingColor(adoption, r.d90?.ratings?.[key], type) },
    { label: "90 days before", s: r.d90_prev?.ratings?.[key] },
    { label: "Platform, all time", s: r.all?.ratings?.platform },
  ];
  const own = r.all?.ratings?.client_coaches;
  if (type === "human" && own && own.count > 0) {
    rows.push({ label: "Coachello coaches", s: r.all?.ratings?.coachello_coaches }, { label: "Client's own coaches", s: own });
  }
  return (
    <Card padding="16px 20px 10px">
      <Head title="Satisfaction" note={type === "human" ? "Session ratings out of 5" : "AI ratings out of 5"} style={{ marginBottom: 8 }} />
      {Object.keys(r).length === 0 ? (
        <div style={{ fontSize: 13, color: COLORS.ink2, paddingBottom: 8 }}>Not collected yet: ratings are read every Monday, or with Refresh usage.</div>
      ) : (
        rows.map((x) => <Line key={x.label} label={x.label} detail={x.s?.count ? ratings(x.s.count) : "No rating"} value={x.s?.avg != null ? x.s.avg.toFixed(1) : "-"} color={x.color} />)
      )}
    </Card>
  );
}

const SIGNAL_LABEL: Record<string, string> = {
  relationship: "Relationship",
  consumption: "Credits used",
  new_users: "New users",
  started: "Started",
  onboarded: "Onboarded",
  depth: "Sessions per user",
  stopped_after_one: "Stopped after 1",
  headcount: "Headcount",
  // Calculs d'avant le 2026-12-28.
  expansion: "Expansion raised",
  satisfaction: "Session ratings",
};

export function PotentialCard({ adoption }: { adoption: ClientAdoption }) {
  const p = adoption.potential;
  const signals = p.signals.filter((s) => s.status !== "needs_data");
  return (
    <Card padding="16px 20px 10px">
      <Head
        title={
          <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
            Potential {p.score ?? "-"}
            <InfoTip label="How potential is computed">
              <PotentialTip potential={p} />
            </InfoTip>
          </span>
        }
        note={`${p.level ? `${p.level.charAt(0).toUpperCase() + p.level.slice(1)}. ` : ""}Beta, not part of the health score`}
        style={{ marginBottom: 8 }}
      />
      {signals.map((s) => (
        <Fragment key={s.key}>
          <Line label={SIGNAL_LABEL[s.key] ?? s.label} detail={s.note ? `${s.detail} ${s.note}` : s.detail} value={s.status === "scored" ? `${s.points} / ${s.max}` : "-"} />
          {s.parts?.map((x) => (
            <Line
              key={x.key}
              label={<span style={{ display: "block", paddingLeft: 12, color: COLORS.ink2 }}>{x.label}</span>}
              detail={
                <>
                  {x.detail}
                  {x.quote && (
                    <span style={{ display: "block", marginTop: 3, fontSize: 12, color: COLORS.ink3 }}>
                      &ldquo;{x.quote}&rdquo;{x.source ? ` (${x.source})` : ""}
                    </span>
                  )}
                </>
              }
              value={<span style={{ fontWeight: 500, color: COLORS.ink2 }}>{x.points === null ? "-" : x.max ? `${x.points} / ${x.max}` : x.points}</span>}
            />
          ))}
        </Fragment>
      ))}
    </Card>
  );
}
