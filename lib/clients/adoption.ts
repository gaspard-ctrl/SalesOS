// Calcul de l'usage plateforme d'un client (plan csm-metrics-adoption §5, §10,
// §11) à partir des snapshots stockés : indicateurs par fenêtre, thèmes
// Activation / Retention / Satisfaction notés sur 100, critères d'alerte,
// score Potentiel. Pur, sans I/O : le chargement est dans lib/platform/sync.ts,
// l'écran et l'outil agent lisent le résultat stocké (clients.adoption).
//
// Règles de fiabilité (CLAUDE.md) : une donnée absente n'est jamais un 0. Une
// composante sans donnée est `skipped` (raison affichée) ou `needs_data`
// (champ demandé à la plateforme, pas encore livré), et ne pèse pas.

import { resolveContractEnd } from "./lifecycle";
import type { AccountPhase } from "./lifecycle";
import { SCORE_RULES, clamp, linear } from "./usage-rules";
import type { ClientFieldValue, ClientProgram, Health } from "./types";
import {
  ALERT_RULES,
  NO_PROGRAM_LINK,
  POTENTIAL_RULES,
  RELATIONSHIP_LABEL,
  USAGE_THEME_WEIGHTS,
  potentialLevel,
  weightedScore,
  type AdoptionHubspot,
  type AdoptionProgram,
  type AdoptionTheme,
  type ClientAdoption,
  type ConsumptionInfo,
  type Criterion,
  type Potential,
  type PotentialPart,
  type PotentialRelation,
  type PotentialSignal,
  type RatingsWindow,
  type ScoreComponent,
  type ThemeScore,
  type UsageWindow,
} from "./adoption-types";
import {
  programType,
  ratingsFromRaw,
  sumRatings,
  sumUsage,
  usageFromRaw,
  type CoachingType,
  type RatingStat,
  type RawKpiRow,
  type RawProgram,
  type RawRatings,
  type UsageCounts,
} from "@/lib/platform/normalize";
import { daysBetween, fmtYmd, toYmd, windowLabel, type WindowBounds, type WindowKey } from "@/lib/platform/windows";

export type SnapshotRow = {
  snapshot_date: string;
  source: "kpi" | "ratings";
  company_id: number;
  // 0 = niveau entreprise.
  program_id: number;
  coaching_type: "human" | "ai" | "all";
  window_key: WindowKey;
  window_start: string | null;
  window_end: string | null;
  payload: unknown;
  fetched_at: string;
};

export type PlatformCompanyInfo = {
  company_id: number;
  name: string;
  has_human: boolean;
  has_ai: boolean;
  missing_runs: number;
};

export type AdoptionInput = {
  today: string;
  companies: PlatformCompanyInfo[];
  // Dernière ligne par clé (source, entreprise, programme, type, fenêtre).
  latest: SnapshotRow[];
  // Snapshots nocturnes "all" d'il y a environ 28 jours (tendances).
  past: SnapshotRow[];
  programs: Array<RawProgram & { company_id: number; last_seen_at?: string | null }>;
  programLinks: Array<{ program_id: number; client_program_id: string; method?: string }>;
  clientPrograms: ClientProgram[];
  closedwonAt: string | null;
  phase: AccountPhase | null;
  contractEndField?: ClientFieldValue | null;
  hubspot: AdoptionHubspot | null;
  // Lecture des échanges au dernier refresh de la fiche (clients.health).
  relation?: PotentialRelation | null;
};

const MIN_SAMPLE = 10;
const USAGE_WINDOWS: WindowKey[] = ["all", "d30", "d90", "contract", "cohort_mature"];
const RATING_WINDOWS: WindowKey[] = ["all", "d30", "d90", "d90_prev", "contract"];

const nf = new Intl.NumberFormat("en-US");
const fmtN = (n: number) => nf.format(Math.round(n));
const fmtP = (n: number) => `${Math.round(n)}%`;

// Un thème n'est noté que si ses mesures disponibles couvrent au moins 30 %
// de son poids : une seule petite composante (ex. arrêts après 1 session, 15 %
// de Retention) ne suffit pas à dire qu'un compte "retient" bien.
const MIN_COVERAGE = 0.3;

function themeResult(theme: AdoptionTheme, comps: ScoreComponent[], emptyReason: string): ThemeScore {
  const total = comps.reduce((s, c) => s + c.weight, 0);
  const measured = comps.filter((c) => c.status === "scored" && c.score !== null).reduce((s, c) => s + c.weight, 0);
  const coverage = total > 0 ? Math.round((measured / total) * 100) / 100 : 0;
  if (measured === 0) return { theme, score: null, components: comps, coverage, skipped: emptyReason };
  if (coverage < MIN_COVERAGE) {
    return {
      theme,
      score: null,
      components: comps,
      coverage,
      skipped: `Only ${Math.round(coverage * 100)}% of the measures are available (30% needed): not scored yet.`,
    };
  }
  return { theme, score: weightedScore(comps), components: comps, coverage, skipped: null };
}

function boundsOf(rows: SnapshotRow[], key: WindowKey): WindowBounds {
  const r = rows[0];
  return { key, start: r?.window_start ?? null, end: r?.window_end ?? null };
}

function oldest(rows: SnapshotRow[]): string | null {
  const ts = rows.map((r) => r.fetched_at).filter(Boolean).sort();
  return ts[0] ?? null;
}

function newest(rows: SnapshotRow[]): string | null {
  const ts = rows.map((r) => r.fetched_at).filter(Boolean).sort();
  return ts.length ? ts[ts.length - 1] : null;
}

function kpiRows(rows: SnapshotRow[], type: CoachingType, window: WindowKey, programId = 0): SnapshotRow[] {
  return rows.filter((r) => r.source === "kpi" && r.program_id === programId && r.coaching_type === type && r.window_key === window);
}

function usageOf(rows: SnapshotRow[]): UsageCounts | null {
  return sumUsage(rows.map((r) => usageFromRaw((r.payload ?? { company_id: r.company_id }) as RawKpiRow)));
}

function ratingsOf(rows: SnapshotRow[]) {
  return sumRatings(rows.map((r) => ratingsFromRaw((r.payload ?? {}) as RawRatings)));
}

function statText(s: RatingStat): string {
  return s.avg !== null ? `${s.avg.toFixed(1)} / 5 (${fmtN(s.count)} rating${s.count > 1 ? "s" : ""})` : "No rating";
}

// ── Consommation du contrat ──────────────────────────────────────────────────

function consumption(input: AdoptionInput, human: UsageCounts | null, pastHuman: UsageCounts | null): ConsumptionInfo | null {
  const hs = input.hubspot;
  const startFromHubspot = toYmd(hs?.contract_start);
  const start = startFromHubspot ?? toYmd(input.closedwonAt);
  const startFrom = startFromHubspot ? "hubspot" : start ? "closedwon" : null;
  const resolved = resolveContractEnd({
    contractEndDate: hs?.contract_end ?? null,
    closedwonAt: input.closedwonAt,
    conversationsField: input.contractEndField ?? null,
  });
  const platformEnd = toYmd(human?.contract_end_date);
  let end = toYmd(resolved.date);
  let endFrom: ConsumptionInfo["contract_end_from"] = end ? (resolved.from === "conversations" ? "conversations" : "hubspot") : null;
  if (!end && platformEnd) {
    end = platformEnd;
    endFrom = "platform";
  }
  const disagree = !!(end && platformEnd && endFrom !== "platform" && Math.abs(daysBetween(end, platformEnd)) > 30);

  const total = human?.credits.total ?? null;
  const used = human?.credits.used ?? null;
  const out: ConsumptionInfo = {
    contract_start: start,
    contract_start_from: startFrom,
    contract_end: end,
    contract_end_from: endFrom,
    dates_disagree: disagree,
    elapsed_pct: null,
    used_pct: null,
    pace: null,
    velocity_28d: null,
    projected_pct: null,
    credits_total: total,
    credits_used: used,
    credits_remaining: human?.credits.remaining ?? null,
    subscription_method: human?.subscription_method ?? null,
    note: null,
  };
  if (!human) return out;
  if (!total || total <= 0) {
    // Facturé à l'usage (license_used, post_billing) : la plateforme donne
    // l'utilisé mais pas d'acheté, donc ni pourcentage ni rythme.
    out.note = used ? "The platform gives no purchased total for this account, only what was used: no percentage nor pace." : "No credits purchased on the platform account.";
    return out;
  }
  out.used_pct = used !== null ? Math.round((used / total) * 1000) / 10 : null;
  if (start && end && end > start) {
    const length = daysBetween(start, end);
    const elapsed = clamp(daysBetween(start, input.today), 0, length);
    out.elapsed_pct = Math.round((elapsed / length) * 1000) / 10;
    if (out.used_pct !== null && out.elapsed_pct > 0) out.pace = Math.round((out.used_pct / out.elapsed_pct) * 100) / 100;
    const remainingDays = Math.max(0, daysBetween(input.today, end));
    if (pastHuman && pastHuman.credits.total === total && pastHuman.credits.used !== null && used !== null) {
      out.velocity_28d = Math.max(0, used - pastHuman.credits.used);
      out.projected_pct = Math.round(((used + (out.velocity_28d / 28) * remainingDays) / total) * 1000) / 10;
    } else if (out.used_pct !== null && out.elapsed_pct > 0) {
      out.projected_pct = Math.round((out.used_pct / out.elapsed_pct) * 1000) / 10;
      if (pastHuman && pastHuman.credits.total !== total) out.note = "New credit pack in the last 28 days: projection from the contract average.";
    }
  } else if (!start) {
    out.note = "No contract start date in HubSpot nor signature date.";
  } else {
    out.note = "No contract end date (HubSpot, conversations or platform): pace not computed.";
  }
  return out;
}

// ── Thèmes ───────────────────────────────────────────────────────────────────

function component(c: Omit<ScoreComponent, "status" | "score"> & { score?: number | null; status?: ScoreComponent["status"] }): ScoreComponent {
  return { ...c, score: c.score ?? null, status: c.status ?? (c.score === null || c.score === undefined ? "skipped" : "scored") };
}

function needsData(theme: AdoptionTheme, key: string, label: string, weight: number, target: string, what: string): ScoreComponent {
  return component({
    key,
    theme,
    label,
    value: null,
    value_text: "Not available yet",
    target_text: target,
    weight,
    window_text: "",
    status: "needs_data",
    reason: `Needs platform data: ${what} (requested from the platform team).`,
  });
}

function activationTheme(input: AdoptionInput, usage: ClientAdoption["usage"], pt: CoachingType): ThemeScore {
  const comps: ScoreComponent[] = [];
  const signedDays = input.closedwonAt ? daysBetween(toYmd(input.closedwonAt) ?? input.today, input.today) : null;
  const cm = usage[pt]?.cohort_mature;
  const all = usage[pt]?.all;
  let src: { u: UsageCounts; window: string; fetched: string | null } | null = null;
  if (cm?.usage && cm.usage.enrolled >= MIN_SAMPLE) {
    src = { u: cm.usage, window: `${windowLabel(cm.window, input.today)} (each had 30 days to start)`, fetched: cm.fetched_at };
  } else if (all?.usage && all.usage.enrolled >= MIN_SAMPLE) {
    src = {
      u: all.usage,
      window: cm?.usage ? `All time (only ${cm.usage.enrolled} users enrolled between 120 and 31 days ago)` : "All time (recent cohort not collected yet)",
      fetched: all.fetched_at,
    };
  }
  const tooEarly = signedDays !== null && signedDays < 31;
  const startedTarget = "80% or more = 100, 0% = 0";
  const delayTarget = "14 days or less = 100, 45 days or more = 0";
  if (tooEarly) {
    const reason = `Signed ${signedDays} days ago: users have not had 30 days to start yet.`;
    comps.push(component({ key: "started", theme: "activation", label: "Users who started", value: null, value_text: "Too early", target_text: startedTarget, weight: 60, window_text: "", reason }));
    comps.push(component({ key: "time_to_first", theme: "activation", label: "Time to first session", value: null, value_text: "Too early", target_text: delayTarget, weight: 20, window_text: "", reason }));
  } else if (!src) {
    const reason = all?.usage ? `Fewer than ${MIN_SAMPLE} enrolled users (${all.usage.enrolled}): not enough to score.` : "No platform usage data for this account yet.";
    comps.push(component({ key: "started", theme: "activation", label: "Users who started", value: null, value_text: all?.usage ? `${all.usage.enrolled} enrolled` : "No data", target_text: startedTarget, weight: 60, window_text: "", reason }));
    comps.push(component({ key: "time_to_first", theme: "activation", label: "Time to first session", value: null, value_text: "No data", target_text: delayTarget, weight: 20, window_text: "", reason }));
  } else {
    const rate = (src.u.started / src.u.enrolled) * 100;
    comps.push(
      component({
        key: "started",
        theme: "activation",
        label: "Users who started",
        value: Math.round(rate * 10) / 10,
        value_text: `${fmtP(rate)} (${fmtN(src.u.started)} of ${fmtN(src.u.enrolled)} users)`,
        target_text: startedTarget,
        score: Math.round(clamp((rate / SCORE_RULES.started.full) * 100)),
        weight: SCORE_RULES.started.weight,
        window_text: src.window,
        fetched_at: src.fetched,
      }),
    );
    const d = src.u.avg_days_to_first;
    comps.push(
      d === null
        ? component({ key: "time_to_first", theme: "activation", label: "Time to first session", value: null, value_text: "Not available", target_text: delayTarget, weight: 20, window_text: src.window, reason: "The platform gave no usable delay (missing or negative after imports)." })
        : component({
            key: "time_to_first",
            theme: "activation",
            label: "Time to first session",
            value: d,
            value_text: `${Math.round(d)} days on average`,
            target_text: delayTarget,
            score: linear(d, SCORE_RULES.first_session.zero, SCORE_RULES.first_session.full),
            weight: SCORE_RULES.first_session.weight,
            window_text: src.window,
            fetched_at: src.fetched,
          }),
    );
  }

  // Inscrits vs prévus : seulement en onboarding (ensuite, l'inscription n'est
  // plus le sujet). Prévus = somme des "Planned participants" des programmes
  // non arrêtés.
  if (input.phase === "onboarding") {
    const planned = input.clientPrograms
      .filter((p) => p.fields.status?.value !== "turned_off")
      .map((p) => Number(p.fields.nb_coachees?.value))
      .filter((n) => Number.isFinite(n) && n > 0)
      .reduce((a, b) => a + b, 0);
    const enrolled = all?.usage?.enrolled ?? null;
    const target = "80% of planned participants or more = 100";
    if (!planned) {
      comps.push(component({ key: "enrollment", theme: "activation", label: "Enrolled vs planned", value: null, value_text: "No planned number", target_text: target, weight: 20, window_text: "Current", reason: "No 'Planned participants' on the programs (Knowledge, Program scope)." }));
    } else if (enrolled === null) {
      comps.push(component({ key: "enrollment", theme: "activation", label: "Enrolled vs planned", value: null, value_text: "No data", target_text: target, weight: 20, window_text: "Current", reason: "No platform usage data yet." }));
    } else {
      const rate = (enrolled / planned) * 100;
      comps.push(
        component({
          key: "enrollment",
          theme: "activation",
          label: "Enrolled vs planned",
          value: Math.round(rate),
          value_text: `${fmtN(enrolled)} enrolled of ${fmtN(planned)} planned (${fmtP(rate)})`,
          target_text: target,
          score: Math.round(clamp((rate / 80) * 100)),
          weight: 20,
          window_text: "Current",
          fetched_at: all?.fetched_at ?? null,
        }),
      );
    }
  }

  return themeResult("activation", comps, comps.find((c) => c.reason)?.reason ?? "No data");
}

function retentionTheme(input: AdoptionInput, usage: ClientAdoption["usage"], pt: CoachingType, cons: ConsumptionInfo | null): ThemeScore {
  const comps: ScoreComponent[] = [];
  const all = usage[pt]?.all;
  const u = all?.usage ?? null;

  // 1. Actifs sur 30 jours (champ à livrer).
  if (u?.active_30d === null || u?.active_30d === undefined) {
    comps.push(needsData("retention", "active_30d", "Active in the last 30 days", 30, "50% of enrolled users or more = 100", "users active in the last 30 days"));
  } else if (u.enrolled < MIN_SAMPLE) {
    comps.push(component({ key: "active_30d", theme: "retention", label: "Active in the last 30 days", value: null, value_text: `${u.active_30d} of ${u.enrolled}`, target_text: "50% of enrolled users or more = 100", weight: 30, window_text: "Last 30 days", reason: `Fewer than ${MIN_SAMPLE} enrolled users.` }));
  } else {
    const rate = (u.active_30d / u.enrolled) * 100;
    comps.push(
      component({
        key: "active_30d",
        theme: "retention",
        label: "Active in the last 30 days",
        value: Math.round(rate * 10) / 10,
        value_text: `${fmtP(rate)} (${fmtN(u.active_30d)} of ${fmtN(u.enrolled)} users)`,
        target_text: "50% of enrolled users or more = 100",
        score: Math.round(clamp((rate / 50) * 100)),
        weight: 30,
        window_text: "Last 30 days, counted today",
        fetched_at: all?.fetched_at ?? null,
      }),
    );
  }

  // 2. Rythme de consommation (crédits, compte humain).
  const paceTarget = "0.9 or more = 100 (on pace), 0.5 or less = 0";
  if (pt === "ai") {
    comps.push(component({ key: "pace", theme: "retention", label: "Consumption pace", value: null, value_text: "Not applicable", target_text: paceTarget, weight: 25, window_text: "Contract to date", reason: "AI accounts have no credits on the platform." }));
  } else if (!cons || cons.credits_total === null || cons.credits_total <= 0) {
    comps.push(component({ key: "pace", theme: "retention", label: "Consumption pace", value: null, value_text: "No credits", target_text: paceTarget, weight: 25, window_text: "Contract to date", status: "needs_data", reason: cons?.note ?? "No credit data on the platform account." }));
  } else if (cons.pace === null || cons.elapsed_pct === null) {
    comps.push(component({ key: "pace", theme: "retention", label: "Consumption pace", value: null, value_text: cons.used_pct !== null ? `${fmtP(cons.used_pct)} of credits used` : "Unknown", target_text: paceTarget, weight: 25, window_text: "Contract to date", reason: cons.note ?? "Contract dates missing." }));
  } else if (cons.elapsed_pct < 25) {
    comps.push(component({ key: "pace", theme: "retention", label: "Consumption pace", value: cons.pace, value_text: `${fmtP(cons.used_pct ?? 0)} used, ${fmtP(cons.elapsed_pct)} of the contract elapsed`, target_text: paceTarget, weight: 25, window_text: `Contract from ${fmtYmd(cons.contract_start, input.today)}`, reason: `Scored once 25% of the contract has elapsed (now ${fmtP(cons.elapsed_pct)}).` }));
  } else {
    comps.push(
      component({
        key: "pace",
        theme: "retention",
        label: "Consumption pace",
        value: cons.pace,
        value_text: `${cons.pace.toFixed(2)} (${fmtP(cons.used_pct ?? 0)} of credits used, ${fmtP(cons.elapsed_pct)} of the contract elapsed)`,
        target_text: paceTarget,
        score: linear(cons.pace, 0.5, 0.9),
        weight: 25,
        window_text: `Contract ${fmtYmd(cons.contract_start, input.today)} to ${fmtYmd(cons.contract_end, input.today)}`,
        fetched_at: all?.fetched_at ?? null,
        reason: "Assumes the platform credits are those of the current contract (to be confirmed by the platform team).",
      }),
    );
  }

  // 3. Complétion (champ à livrer).
  const compTarget = "60% of allocated sessions or more = 100";
  if (u?.sessions.completed === null || u?.sessions.completed === undefined || !u.sessions.allocated) {
    comps.push(needsData("retention", "completion", "Completion", 10, compTarget, "sessions completed vs allocated"));
  } else {
    const rate = (u.sessions.completed / u.sessions.allocated) * 100;
    comps.push(
      component({
        key: "completion",
        theme: "retention",
        label: "Completion",
        value: Math.round(rate * 10) / 10,
        value_text: `${fmtP(rate)} (${fmtN(u.sessions.completed)} of ${fmtN(u.sessions.allocated)} sessions)`,
        target_text: compTarget,
        score: Math.round(clamp((rate / 60) * 100)),
        weight: 10,
        window_text: "All time",
        fetched_at: all?.fetched_at ?? null,
      }),
    );
  }

  // 4. Sessions par user démarré vs sessions prévues (disponible tout de
  // suite : proxy de la complétion tant que la plateforme ne la livre pas).
  // Cible : 80 % des sessions prévues par coaché (programmes humains non
  // arrêtés), à défaut 6 sessions (humain) ou 5 (AI).
  {
    const planned = input.clientPrograms
      .filter((p) => p.fields.status?.value !== "turned_off")
      .map((p) => Number(p.fields.sessions_per_coachee?.value))
      .filter((n) => Number.isFinite(n) && n > 0);
    const plannedAvg = pt === "human" && planned.length ? planned.reduce((a, b) => a + b, 0) / planned.length : null;
    const target = (plannedAvg ?? SCORE_RULES.sessions.assumed[pt]) * SCORE_RULES.sessions.share;
    const targetText = plannedAvg
      ? `80% of the ${Math.round(plannedAvg * 10) / 10} planned sessions (${Math.round(target * 10) / 10}) or more = 100`
      : `${Math.round(target * 10) / 10} sessions or more = 100 (no planned number on the programs: ${SCORE_RULES.sessions.assumed[pt]} sessions assumed)`;
    const avg = u?.avg_sessions_per_started ?? null;
    if (!u || avg === null) {
      comps.push(component({ key: "depth", theme: "retention", label: "Sessions per started user", value: null, value_text: "No data", target_text: targetText, weight: 20, window_text: "All time", reason: "No platform usage data yet." }));
    } else if (u.started < MIN_SAMPLE) {
      comps.push(component({ key: "depth", theme: "retention", label: "Sessions per started user", value: avg, value_text: `${avg.toFixed(1)} sessions`, target_text: targetText, weight: 20, window_text: "All time", reason: `Fewer than ${MIN_SAMPLE} users started.` }));
    } else {
      comps.push(
        component({
          key: "depth",
          theme: "retention",
          label: "Sessions per started user",
          value: avg,
          value_text: `${avg.toFixed(1)} sessions on average (${fmtN(u.started)} users who started)`,
          target_text: targetText,
          score: Math.round(clamp((avg / target) * 100)),
          weight: SCORE_RULES.sessions.weight,
          window_text: "All time",
          fetched_at: all?.fetched_at ?? null,
        }),
      );
    }
  }

  // 5. Arrêt après une seule session.
  const stopTarget = "5% or less = 100, 30% or more = 0";
  if (!u || u.single_session === null) {
    comps.push(component({ key: "stopped_after_one", theme: "retention", label: "Stopped after 1 session", value: null, value_text: "No data", target_text: stopTarget, weight: 15, window_text: "All time", reason: "No platform usage data yet." }));
  } else if (u.started < MIN_SAMPLE) {
    comps.push(component({ key: "stopped_after_one", theme: "retention", label: "Stopped after 1 session", value: null, value_text: `${u.single_session} of ${u.started} started`, target_text: stopTarget, weight: 15, window_text: "All time", reason: `Fewer than ${MIN_SAMPLE} users started.` }));
  } else {
    const rate = (u.single_session / u.started) * 100;
    comps.push(
      component({
        key: "stopped_after_one",
        theme: "retention",
        label: "Stopped after 1 session",
        value: Math.round(rate * 10) / 10,
        value_text: `${fmtP(rate)} (${fmtN(u.single_session)} of ${fmtN(u.started)} who started)`,
        target_text: stopTarget,
        score: linear(rate, SCORE_RULES.stopped.zero, SCORE_RULES.stopped.full),
        weight: SCORE_RULES.stopped.weight,
        window_text: "All time",
        fetched_at: all?.fetched_at ?? null,
      }),
    );
  }

  return themeResult("retention", comps, "No retention measure available yet.");
}

function pickRating(ratings: ClientAdoption["ratings"], pt: CoachingType): { stat: RatingStat; label: string; window: RatingsWindow; fallback: string | null } | null {
  const d90 = ratings.d90;
  const all = ratings.all;
  const order: Array<{ w: RatingsWindow | undefined; key: "session" | "platform" | "ai"; label: string; fallback: string | null }> =
    pt === "human"
      ? [
          { w: d90, key: "session", label: "Session rating", fallback: null },
          { w: d90, key: "platform", label: "Platform rating", fallback: `Fewer than ${MIN_SAMPLE} session ratings in 90 days: platform rating used.` },
          { w: all, key: "session", label: "Session rating", fallback: `Fewer than ${MIN_SAMPLE} ratings in 90 days: all-time session rating used.` },
        ]
      : [
          { w: d90, key: "ai", label: "AI rating", fallback: null },
          { w: all, key: "ai", label: "AI rating", fallback: `Fewer than ${MIN_SAMPLE} AI ratings in 90 days: all-time AI rating used.` },
          { w: d90, key: "platform", label: "Platform rating", fallback: `Fewer than ${MIN_SAMPLE} AI ratings: platform rating used.` },
        ];
  for (const o of order) {
    const s = o.w?.ratings?.[o.key];
    if (o.w && s && s.avg !== null && s.count >= MIN_SAMPLE) return { stat: s, label: o.label, window: o.w, fallback: o.fallback };
  }
  return null;
}

function satisfactionTheme(input: AdoptionInput, ratings: ClientAdoption["ratings"], pt: CoachingType): ThemeScore {
  // Échelle décidée par Arthur le 2026-12-11 : 5,0 = 100, 4,5 = 80, 4,0 = 60,
  // 3,5 = 40, 2,5 ou moins = 0 (40 points par point de note). Avant, tout
  // compte au-dessus de 4,5 était à 100.
  const target = "5.0 = 100, 4.5 = 80, 4.0 = 60, 3.5 = 40, 2.5 or less = 0";
  const pick = pickRating(ratings, pt);
  if (!pick) {
    const any = ratings.all?.ratings;
    const reason = !any
      ? "No ratings collected yet (weekly collection)."
      : `Fewer than ${MIN_SAMPLE} ratings (${pt === "human" ? any.session.count : any.ai.count} all time): not enough to score.`;
    const c = component({ key: "rating", theme: "satisfaction", label: pt === "human" ? "Session rating" : "AI rating", value: null, value_text: any ? statText(pt === "human" ? any.session : any.ai) : "No data", target_text: target, weight: 100, window_text: "", reason });
    return { theme: "satisfaction", score: null, components: [c], coverage: 0, skipped: reason };
  }
  const x = pick.stat.avg as number;
  const c = component({
    key: "rating",
    theme: "satisfaction",
    label: pick.label,
    value: x,
    value_text: statText(pick.stat),
    target_text: target,
    score: linear(x, 2.5, 5.0),
    weight: 100,
    window_text: windowLabel(pick.window.window, input.today),
    fetched_at: pick.window.fetched_at,
    reason: pick.fallback,
  });
  return themeResult("satisfaction", [c], "No ratings yet.");
}

// ── Critères d'alerte ────────────────────────────────────────────────────────

const users = (n: number) => `${fmtN(n)} user${n === 1 ? "" : "s"}`;
const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

/** Statut et niveau d'une mesure où plus bas = pire (activation, rythme, note). */
function lowLevel(value: number, rule: { high: number; warn: number }): Pick<Criterion, "status" | "severity"> {
  if (value < rule.high) return { status: "triggered", severity: "high" };
  if (value < rule.warn) return { status: "triggered", severity: "warn" };
  return { status: "ok", severity: "warn" };
}

type ActivationBase = { enrolled: number; started: number; who: string; days: number | null; recent: boolean };

/**
 * Population de l'alerte d'activation : les inscrits d'il y a 31 à 120 jours
 * (chacun a eu 30 jours pour démarrer), ou, s'ils sont trop peu, tous les
 * inscrits d'il y a plus de 30 jours (total moins la fenêtre 30 jours).
 */
function activationBase(usage: ClientAdoption["usage"], pt: CoachingType, today: string): ActivationBase | { reason: string } {
  const rule = ALERT_RULES.activation;
  const cm = usage[pt]?.cohort_mature;
  const all = usage[pt]?.all?.usage;
  const d30 = usage[pt]?.d30?.usage;
  if (cm?.usage && cm.usage.enrolled >= rule.min_cohort) {
    return {
      enrolled: cm.usage.enrolled,
      started: cm.usage.started,
      who: `users enrolled ${fmtYmd(cm.window.start, today)} to ${fmtYmd(cm.window.end, today)}`,
      days: cm.usage.avg_days_to_first,
      recent: true,
    };
  }
  if (!all || !d30) return { reason: "Not collected yet" };
  const enrolled = Math.max(0, all.enrolled - d30.enrolled);
  if (enrolled < rule.min_enrolled) return { reason: `Only ${users(enrolled)} enrolled more than 30 days ago` };
  return { enrolled, started: Math.min(enrolled, Math.max(0, all.started - d30.started)), who: "users enrolled more than 30 days ago", days: null, recent: false };
}

function criteria(
  input: AdoptionInput,
  usage: ClientAdoption["usage"],
  ratings: ClientAdoption["ratings"],
  pt: CoachingType,
  cons: ConsumptionInfo | null,
  pastPrimary: UsageCounts | null,
): Criterion[] {
  const out: Criterion[] = [];
  const all = usage[pt]?.all?.usage ?? null;
  // Texte de la condition (outil agent, bulle) déduit des deux seuils.
  const push = (c: Omit<Criterion, "condition">) => {
    const parts = [c.high_text ? `To handle: ${c.high_text}` : null, c.warn_text ? `To watch: ${c.warn_text}` : null].filter(Boolean);
    out.push({ ...c, condition: parts.join(". ") });
  };

  // Activation, puis Slow start seulement si l'activation n'alerte pas déjà.
  {
    const r = ALERT_RULES.activation;
    const base = activationBase(usage, pt, input.today);
    const texts = { check: "Activation", label: "Low activation", high_text: `Below ${r.high}% started`, warn_text: `${r.high} to ${r.warn}% started` };
    const slow = { kind: "slow_start", theme: "activation" as const, check: "Slow start", label: "Slow start", severity: "warn" as const, high_text: null, warn_text: `Over ${ALERT_RULES.slow_start.warn} days before the first session` };
    if ("reason" in base) {
      push({ kind: "low_activation", theme: "activation", ...texts, status: "skipped", severity: "warn", today: base.reason });
      push({ ...slow, status: "skipped", today: base.reason });
    } else {
      const rate = (base.started / base.enrolled) * 100;
      const left = base.enrolled - base.started;
      const level = lowLevel(rate, r);
      push({
        kind: "low_activation",
        theme: "activation",
        ...texts,
        ...level,
        today: `${fmtP(rate)} started (${fmtN(base.started)} of ${fmtN(base.enrolled)})`,
        detail: `${fmtN(base.started)} of the ${fmtN(base.enrolled)} ${base.who} started (${fmtP(rate)}).`,
        advice: `Follow up with the ${users(left)} who ${plural(left, "has", "have")} not started.`,
        window_text: base.who,
      });
      const d = base.days;
      const late = d !== null && d > ALERT_RULES.slow_start.warn;
      push({
        ...slow,
        status: !base.recent || d === null ? "skipped" : late && level.status === "triggered" ? "skipped" : late ? "triggered" : "ok",
        today: !base.recent ? "Too few recent users" : d === null ? "No usable delay" : `${Math.round(d)} days to the first session${late && level.status === "triggered" ? ", covered by Activation" : ""}`,
        detail: d === null ? null : `${Math.round(d)} days on average between enrollment and the first session, for ${base.who}.`,
        advice: "Shorten the path to the first session with the client: kickoff, reminders, coach matching.",
        window_text: base.who,
      });
    }
  }

  // Consommation du contrat.
  {
    const r = ALERT_RULES.consumption;
    const texts = { kind: "under_consumption", theme: "retention" as const, check: "Under-consumption", high_text: `Pace below ${r.high}`, warn_text: `Pace ${r.high} to ${r.warn}` };
    if (!cons || cons.pace === null || cons.elapsed_pct === null) {
      const why = pt === "ai" ? "No credits on AI accounts" : !cons?.credits_total ? "No purchased total" : !cons.contract_end ? "No contract end date" : "No contract dates";
      push({ ...texts, label: "Credits behind the contract", status: "skipped", severity: "warn", today: why });
    } else if (cons.elapsed_pct < r.min_elapsed) {
      push({ ...texts, label: "Credits behind the contract", status: "skipped", severity: "warn", today: `Checked after ${r.min_elapsed}% of the contract (now ${fmtP(cons.elapsed_pct)})` });
    } else {
      const level = lowLevel(cons.pace, r);
      const left = Math.max(0, cons.credits_remaining ?? (cons.credits_total ?? 0) - (cons.credits_used ?? 0));
      push({
        ...texts,
        ...level,
        label: level.severity === "high" ? "Credits far behind the contract" : "Credits behind the contract",
        today: `Pace ${cons.pace.toFixed(2)}`,
        detail: `${fmtN(cons.credits_used ?? 0)} of ${fmtN(cons.credits_total ?? 0)} credits used, ${fmtP(cons.elapsed_pct)} of the contract elapsed.`,
        advice: `Agree with the client on the ${fmtN(left)} credit${left === 1 ? "" : "s"} left.`,
      });
    }
  }

  // Fin de contrat.
  {
    const r = ALERT_RULES.renewal;
    const texts = { kind: "renewal_soon", theme: "contract" as const, check: "Contract end", high_text: `${r.high} days or less`, warn_text: `${r.high + 1} to ${r.warn} days` };
    if (!cons?.contract_end) {
      push({ ...texts, label: "Contract end", status: "skipped", severity: "warn", today: "No contract end date" });
    } else {
      const left = daysBetween(input.today, cons.contract_end);
      const date = fmtYmd(cons.contract_end, input.today);
      if (left < 0) {
        push({ ...texts, label: "Contract ended", status: "skipped", severity: "warn", today: `Ended ${date}`, detail: `The contract ended ${date}.` });
      } else {
        push({
          ...texts,
          label: left === 0 ? "Contract ends today" : `Contract ends in ${left} day${left === 1 ? "" : "s"}`,
          status: left <= r.warn ? "triggered" : "ok",
          severity: left <= r.high ? "high" : "warn",
          today: left === 0 ? "Today" : `In ${left} day${left === 1 ? "" : "s"}`,
          detail: `${date}.`,
          advice: "Confirm the renewal or the end date.",
        });
      }
    }
  }

  // Satisfaction (90 derniers jours).
  {
    const key = pt === "human" ? "session" : "ai";
    const r = ALERT_RULES.rating[pt];
    const min = ALERT_RULES.rating.min_ratings;
    const name = pt === "human" ? "session rating" : "AI rating";
    const d90 = ratings.d90?.ratings?.[key] ?? null;
    const prev = ratings.d90_prev?.ratings?.[key] ?? null;
    const n = (k: number) => `${fmtN(k)} rating${k === 1 ? "" : "s"}`;
    const texts = { kind: "low_rating", theme: "satisfaction" as const, check: pt === "human" ? "Session rating" : "AI rating", label: `Low ${name}`, high_text: `Below ${r.high}`, warn_text: `Below ${r.warn}` };
    if (!d90 || d90.avg === null || d90.count < min) {
      push({ ...texts, status: "skipped", severity: "warn", today: !ratings.d90 ? "Not collected yet" : d90?.count ? `Only ${n(d90.count)} in 90 days` : "No rating in 90 days" });
    } else {
      push({
        ...texts,
        ...lowLevel(d90.avg, r),
        today: `${d90.avg.toFixed(2)} / 5 (${n(d90.count)} in 90 days)`,
        detail: `${d90.avg.toFixed(2)} / 5 over the last 90 days (${n(d90.count)}).`,
        advice: "Ask the client what should improve, then share it with the coaches.",
        window_text: ratings.d90 ? windowLabel(ratings.d90.window, input.today) : null,
      });
    }
    const dr = ALERT_RULES.rating_drop;
    const dropTexts = { kind: "rating_drop", theme: "satisfaction" as const, check: "Rating drop", label: "Rating drop", severity: "warn" as const, high_text: null, warn_text: `Down ${dr.warn} or more in 90 days` };
    if (d90?.avg == null || prev?.avg == null || d90.count < dr.min_ratings || prev.count < dr.min_ratings) {
      const short = d90 && d90.count < dr.min_ratings ? `Only ${n(d90.count)} in 90 days` : prev ? `Only ${n(prev.count)} in the previous 90 days` : "Not collected yet";
      push({ ...dropTexts, status: "skipped", today: short });
    } else {
      push({
        ...dropTexts,
        status: Math.round((prev.avg - d90.avg) * 100) / 100 >= dr.warn ? "triggered" : "ok",
        today: `${d90.avg.toFixed(2)} now, ${prev.avg.toFixed(2)} before`,
        detail: `${d90.avg.toFixed(2)} over the last 90 days, ${prev.avg.toFixed(2)} the 90 days before.`,
        advice: "Find out with the client what changed.",
      });
    }
  }

  // Crédits presque épuisés : signal d'expansion, hors priorité et Watch points.
  {
    const r = ALERT_RULES.credits;
    const texts = { kind: "upsell_signal", theme: "potential" as const, check: "Credits almost used up", severity: "info" as const, high_text: null, warn_text: `${r.used}% used, or ${r.projected}% projected at the end` };
    if (cons?.used_pct === null || cons?.used_pct === undefined) {
      push({ ...texts, label: "Credits almost used up", status: "skipped", today: pt === "ai" ? "No credits on AI accounts" : "No purchased total" });
    } else {
      const over = cons.projected_pct !== null && cons.projected_pct > r.projected && (cons.elapsed_pct ?? 0) >= ALERT_RULES.consumption.min_elapsed;
      const ending = cons.elapsed_pct !== null && cons.elapsed_pct >= r.skip_elapsed;
      push({
        ...texts,
        label: cons.used_pct >= 100 ? "All credits used" : cons.used_pct >= r.used ? "Credits almost used up" : "Credits will run out early",
        status: !ending && (cons.used_pct >= r.used || over) ? "triggered" : "ok",
        today: `${fmtP(cons.used_pct)} used${ending ? ", contract almost over" : ""}`,
        detail: `${fmtN(cons.credits_used ?? 0)} of ${fmtN(cons.credits_total ?? 0)} credits used${cons.elapsed_pct !== null ? `, ${fmtP(cons.elapsed_pct)} of the contract elapsed` : ""}.`,
        advice: "Discuss a top-up or an extension with the client.",
      });
    }
  }

  // Tendance des pauses : lisible après 4 semaines de snapshots.
  {
    const r = ALERT_RULES.paused;
    const now = all?.status.paused ?? null;
    const before = pastPrimary?.status.paused ?? null;
    const texts = { kind: "paused_rising", theme: "retention" as const, check: "Paused users", label: "Paused users rising", severity: "warn" as const, high_text: null, warn_text: `Up ${r.warn_share * 100}% in 28 days, ${r.warn_users} users or more` };
    if (pt === "ai") {
      // Pas de statut de pause en AI : rien à vérifier.
    } else if (now === null || before === null) {
      push({ ...texts, status: "skipped", today: before === null ? "Needs 4 weeks of history" : "No data" });
    } else {
      const up = now - before;
      push({ ...texts, status: up >= r.warn_users && up >= before * r.warn_share ? "triggered" : "ok", today: `${fmtN(now)} today, ${fmtN(before)} 28 days ago`, detail: `${users(now)} paused today, ${fmtN(before)} 28 days ago.`, advice: "Ask the client why these users paused." });
    }
  }

  // Champs demandés à la plateforme : la vérification apparaît seule le jour où
  // la donnée arrive (plus de ligne "Needs platform data", décision du 2026-12-21).
  if (all && all.active_30d !== null && all.active_30d !== undefined) {
    const rate = all.enrolled ? (all.active_30d / all.enrolled) * 100 : 0;
    push({ kind: "low_recent_activity", theme: "retention", check: "Recent activity", label: "Low recent activity", severity: "high", high_text: "Below 25% active in 30 days", warn_text: null, status: all.enrolled < MIN_SAMPLE ? "skipped" : rate < 25 ? "triggered" : "ok", today: `${fmtP(rate)} active in 30 days`, detail: `${fmtN(all.active_30d)} of ${users(all.enrolled)} active in the last 30 days (${fmtP(rate)}).`, advice: "Plan a relaunch with the client." });
  }
  if (all?.last_session_at) {
    const days = daysBetween(toYmd(all.last_session_at) ?? input.today, input.today);
    push({ kind: "no_session_21d", theme: "retention", check: "Last session", label: "No session for 21 days", severity: "high", high_text: "More than 21 days ago", warn_text: null, status: days > 21 ? "triggered" : "ok", today: `${days} days ago`, detail: `Last session ${days} days ago.`, advice: "Plan a relaunch with the client." });
  }
  if (all?.credit_expiry_date) {
    const left = daysBetween(input.today, toYmd(all.credit_expiry_date) ?? input.today);
    const remainingPct = cons?.credits_total ? ((cons.credits_remaining ?? 0) / cons.credits_total) * 100 : null;
    push({ kind: "credits_expiring", theme: "contract", check: "Credit expiry", label: "Credits expiring unused", severity: "warn", high_text: null, warn_text: "60 days or less, with more than 20% left", status: remainingPct !== null && left >= 0 && left <= 60 && remainingPct > 20 ? "triggered" : "ok", today: fmtYmd(all.credit_expiry_date, input.today), detail: `Credits expire ${fmtYmd(all.credit_expiry_date, input.today)}${remainingPct !== null ? `, ${fmtP(remainingPct)} left` : ""}.`, advice: "Agree with the client on how to use them." });
  }

  // Compte plateforme expiré.
  const expired = input.companies.filter((c) => c.missing_runs >= 2);
  push({
    kind: "expired_on_platform",
    theme: "data",
    check: "Platform account",
    label: "No longer on the platform",
    status: expired.length ? "triggered" : "ok",
    severity: "high",
    high_text: "Missing 2 nights in a row",
    warn_text: null,
    today: expired.length ? "Missing" : "Active",
    detail: expired.length ? `${expired.map((c) => c.name).join(", ")} is no longer returned by the platform.` : null,
    advice: "Check with the platform team whether the account was closed.",
  });
  return out;
}

// ── Potentiel ────────────────────────────────────────────────────────────────

const PR = POTENTIAL_RULES;
const POTENTIAL_TOTAL = Object.values(PR.max).reduce((a, b) => a + b, 0);

type UsagePart = { key: string; label: string; ratio: number; detail: string; note?: string | null };
type Measure = UsagePart | { reason: string };
type PotentialInput = Pick<ClientAdoption, "consumption" | "usage" | "ratings" | "hubspot" | "primary_type" | "themes">;
const isMeasured = (m: Measure): m is UsagePart => "ratio" in m;

// Crédits utilisés face à l'acheté. Avec des dates de contrat, la projection à la
// fin compte aussi (25 % utilisés au quart du contrat, c'est au rythme).
function creditsMeasure(cons: ConsumptionInfo | null, pt: CoachingType): Measure {
  const R = PR.consumption;
  const total = cons?.credits_total ?? 0;
  if (!cons || cons.used_pct === null) {
    return { reason: pt === "ai" ? "no credits on AI accounts" : cons?.credits_used ? "billed on use, no purchased total" : "no credits purchased on the platform" };
  }
  if (total < R.min_credits) return { reason: `only ${fmtN(total)} credit${total === 1 ? "" : "s"} purchased` };
  const early = cons.elapsed_pct !== null && cons.elapsed_pct < R.min_elapsed;
  if (early && cons.used_pct < R.early_used) return { reason: `contract just started (${fmtP(cons.elapsed_pct ?? 0)} elapsed)` };
  const projected = early ? null : cons.projected_pct;
  const best = Math.max(cons.used_pct, projected ?? 0);
  return {
    key: "consumption",
    label: "Credits used vs purchased",
    ratio: clamp(best / R.full, 0, 1),
    detail: `${fmtP(cons.used_pct)} of ${fmtN(total)} credits used${projected !== null && projected > cons.used_pct ? `, ${fmtP(projected)} projected at the end of the contract` : ""}`,
  };
}

// À défaut de crédits mesurables : le compte ajoute-t-il des gens ? Un compte
// qui démarre (moins de 10 inscrits avant) n'est pas mesuré : tous ses inscrits
// sont nouveaux.
function newUsersMeasure(usage: ClientAdoption["usage"], pt: CoachingType, creditsReason: string): Measure {
  const all = usage[pt]?.all?.usage?.enrolled ?? null;
  const recent = usage[pt]?.d90?.usage?.enrolled ?? null;
  if (all === null || recent === null) return { reason: `${creditsReason}; new users not collected yet` };
  const before = Math.max(0, all - recent);
  if (before < PR.new_users.min_base) return { reason: `${creditsReason}; only ${users(before)} enrolled more than 90 days ago` };
  const growth = (recent / before) * 100;
  return {
    key: "new_users",
    label: "New users in 90 days",
    ratio: clamp(growth / PR.new_users.full, 0, 1),
    detail: recent ? `${fmtN(recent)} enrolled in 90 days, on top of ${fmtN(before)} (+${fmtP(growth)})` : "Nobody enrolled in 90 days",
    note: `Counted instead of credits: ${creditsReason}.`,
  };
}

// % des inscrits qui ont démarré, sans ceux des 30 derniers jours (pas eu le
// temps). Tous récents : l'onboarding terminé dit déjà s'ils s'y mettent.
function startedMeasure(usage: ClientAdoption["usage"], pt: CoachingType): Measure {
  const R = PR.started;
  const all = usage[pt]?.all?.usage ?? null;
  if (!all) return { reason: "no platform usage data yet" };
  const d30 = usage[pt]?.d30?.usage ?? null;
  const enrolled = Math.max(0, all.enrolled - (d30?.enrolled ?? 0));
  if (enrolled >= R.min_enrolled) {
    const started = clamp(all.started - (d30?.started ?? 0), 0, enrolled);
    const rate = (started / enrolled) * 100;
    return { key: "started", label: "Users who started", ratio: clamp(rate / R.full, 0, 1), detail: `${fmtP(rate)} started (${fmtN(started)} of ${fmtN(enrolled)}${d30?.enrolled ? " enrolled more than 30 days ago" : ""})` };
  }
  const done = all.onboarding.completed;
  if (all.enrolled >= R.min_enrolled && done !== null) {
    const rate = clamp((done / all.enrolled) * 100);
    return { key: "onboarded", label: "Onboarding finished", ratio: clamp(rate / R.full, 0, 1), detail: `${fmtP(rate)} finished onboarding (${fmtN(done)} of ${fmtN(all.enrolled)})`, note: "Counted instead of started users: most enrolled less than 30 days ago." };
  }
  return { reason: `only ${users(all.enrolled)} enrolled` };
}

// Sessions par user démarré, même mesure et même cible que Retention (§3) ; à
// défaut, la part de ceux qui s'arrêtent après une session.
function depthMeasure(themes: ClientAdoption["themes"]): Measure {
  const find = (key: string) => themes.retention.components.find((c) => c.key === key && c.status === "scored" && c.score !== null);
  const depth = find("depth");
  if (depth) return { key: "depth", label: "Sessions per user who started", ratio: (depth.score ?? 0) / 100, detail: depth.value_text, note: `Target: ${depth.target_text}.` };
  const stopped = find("stopped_after_one");
  if (stopped) return { key: "stopped_after_one", label: "Stopped after 1 session", ratio: (stopped.score ?? 0) / 100, detail: stopped.value_text, note: "Counted instead of sessions per user." };
  return { reason: `fewer than ${MIN_SAMPLE} users started` };
}

// Les 30 points de l'usage : chaque mesure, sinon son repli ; les points d'une
// mesure introuvable vont aux autres, le bloc pèse toujours 30.
function usageSignals(a: PotentialInput): PotentialSignal[] {
  const pt = a.primary_type;
  const credits = creditsMeasure(a.consumption, pt);
  const slots: Array<{ key: string; label: string; weight: number; m: Measure }> = [
    { key: "consumption", label: "Credits used vs purchased", weight: PR.usage.consumption, m: isMeasured(credits) ? credits : newUsersMeasure(a.usage, pt, credits.reason) },
    { key: "started", label: "Users who started", weight: PR.usage.started, m: startedMeasure(a.usage, pt) },
    { key: "depth", label: "Sessions per user who started", weight: PR.usage.depth, m: depthMeasure(a.themes) },
  ];
  const total = slots.reduce((s, x) => s + (isMeasured(x.m) ? x.weight : 0), 0);
  return slots.map(({ key, label, weight, m }): PotentialSignal => {
    if (!isMeasured(m)) {
      return { key, label, block: "usage", points: null, max: total ? 0 : weight, status: "skipped", detail: `Not measured: ${m.reason}.${total ? " Its points go to the other usage measures." : ""}` };
    }
    // 12 / 12 / 6 : entier quelle que soit la mesure absente.
    const max = Math.round((PR.max.usage * weight) / total);
    return { key: m.key, label: m.label, block: "usage", points: Math.round(max * m.ratio), max, status: "scored", detail: `${m.detail}.`, short: m.detail, note: m.note ?? null };
  });
}

const shortDate = (iso: string | null | undefined) => {
  const d = iso ? new Date(iso) : null;
  return d && Number.isFinite(d.getTime()) ? d.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "Europe/Paris" }) : null;
};
const sourceText = (s: { kind: string; date: string | null } | null | undefined) => (s ? [s.kind, shortDate(s.date)].filter(Boolean).join(", ") : null);

// Les 50 points de la relation : la lecture approfondie des échanges, sinon la
// lecture provisoire (ton + ancienne expansion), dite comme telle.
function relationshipSignal(relation: PotentialRelation | null | undefined): PotentialSignal {
  const max = PR.max.relationship;
  const base = { key: "relationship", label: "Client relationship", block: "relationship" as const, max };
  const R = PR.relationship;
  const read = relation?.read ?? null;
  if (read) {
    const parts: PotentialPart[] = read.criteria.map((c) => {
      const m = R.criteria[c.key];
      return { key: c.key, label: RELATIONSHIP_LABEL[c.key], points: c.level === null ? null : Math.round((m * c.level) / 4), max: m, detail: c.reason, quote: c.quote, source: sourceText(c.source) };
    });
    const measured = parts.filter((p) => p.points !== null);
    const over = measured.reduce((s, p) => s + p.max, 0);
    // Critère sans preuve : la note se fait sur les autres, ramenée sur 50.
    let points = over ? (measured.reduce((s, p) => s + (p.points ?? 0), 0) / over) * max : 0;
    if (read.blocker) {
      const minus = R.blocker[read.blocker.level];
      points -= minus;
      parts.push({ key: "blocker", label: read.blocker.level === "hard" ? "Blocker" : "Slowed down by", points: -minus, max: 0, detail: read.blocker.reason, quote: read.blocker.quote, source: sourceText(read.blocker.source) });
    }
    const n = read.meetings.length;
    const e = read.emails.length;
    return {
      ...base,
      points: Math.round(clamp(points, 0, max)),
      status: "scored",
      detail: read.summary,
      short: read.summary,
      note: `Read on ${shortDate(read.read_at)}: ${n} meeting${n === 1 ? "" : "s"} and ${e} email${e === 1 ? "" : "s"} of the last 6 months.`,
      parts,
    };
  }
  const tone = relation?.tone ?? null;
  const x = tone?.expansion;
  if (!tone || !x || typeof tone.score !== "number") {
    const detail = relation?.tone_failed ? "The AI could not read the exchanges at the last refresh." : tone ? "Not read yet: read at the next refresh of the client file." : "No meeting or email from the client to read.";
    return { ...base, points: null, status: "skipped", detail };
  }
  const exp = x.level === "explicit" ? R.quick.explicit : x.level === "hint" ? R.quick.hint : 0;
  const label = `${tone.label.charAt(0).toUpperCase()}${tone.label.slice(1)} tone (${tone.score}/100)`;
  const heard = x.level === "none" ? "no expansion raised" : `${x.level === "explicit" ? "asked for" : "interest in"}: ${x.summary ?? "an expansion"}`;
  return {
    ...base,
    points: Math.round((tone.score / 100) * R.quick.tone + exp),
    status: "scored",
    detail: `${label}, ${heard}.`,
    short: `${label}, ${heard}`,
    note: "Quick read, provisional: the in-depth read runs at the next refresh of the client file.",
  };
}

/** Lecture des échanges au dernier refresh de la fiche, pour le Potentiel. */
export function relationOf(health: Pick<Health, "tone" | "breakdown" | "relationship_read"> | null | undefined): PotentialRelation {
  return { read: health?.relationship_read ?? null, tone: health?.tone ?? null, tone_failed: !!health?.breakdown?.some((d) => d.signal === "tone" && !!d.skipped) };
}

/**
 * Score 0-100 de la marge de développement, hors health (demande de Juliette) :
 * relation 50, usage 30, notes 10, effectif 10 (Arthur, 2026-12-28). Points
 * gagnés / points des blocs mesurables : un bloc sans donnée ne compte ni pour
 * ni contre, mais sans la relation il n'y a pas de score. Calculé à chaque
 * recalcul de l'usage et au refresh de la fiche, à partir de ce qui est stocké :
 * aucun appel.
 */
export function potentialOf(a: PotentialInput, relation: PotentialRelation | null | undefined): Potential {
  const pt = a.primary_type;
  const signals: PotentialSignal[] = [relationshipSignal(relation), ...usageSignals(a)];

  // Même note que le pilier Satisfaction (90 jours, sinon l'historique, 10 avis).
  const rule = PR.rating[pt];
  const pick = pickRating(a.ratings, pt);
  const avg = pick?.stat.avg ?? null;
  const sat = { key: "satisfaction", label: "Session ratings", block: "satisfaction" as const, max: PR.max.satisfaction };
  if (!pick || avg === null) {
    signals.push({ ...sat, points: null, status: "skipped", detail: a.ratings.all ? `Fewer than ${MIN_SAMPLE} ratings.` : "No ratings collected yet." });
  } else {
    signals.push({ ...sat, points: avg >= rule.full ? PR.rating.points.full : avg >= rule.good ? PR.rating.points.good : 0, status: "scored", detail: `${pick.label} ${statText(pick.stat)}`, short: statText(pick.stat) });
  }

  // Inscrits vs effectif : beaucoup de place = beaucoup de potentiel. Le plus
  // grand des deux types, jamais leur somme (une même personne a souvent les deux).
  const enrolledTotal =
    a.usage.human?.all?.usage || a.usage.ai?.all?.usage ? Math.max(a.usage.human?.all?.usage?.enrolled ?? 0, a.usage.ai?.all?.usage?.enrolled ?? 0) : null;
  const employees = a.hubspot?.employees ?? null;
  const hc = { key: "headcount", label: "Enrolled vs company headcount", block: "headcount" as const, max: PR.max.headcount };
  if (!employees || employees < PR.headcount.min_employees || enrolledTotal === null) {
    signals.push({ ...hc, points: null, status: "skipped", detail: !employees ? "No employee count on the HubSpot company." : employees < PR.headcount.min_employees ? "Company too small to measure room to grow." : "No platform usage data." });
  } else {
    const share = (enrolledTotal / employees) * 100;
    const points = PR.headcount.tiers.find((t) => share < t.under)?.points ?? 0;
    const pctText = `${share < 1 ? share.toFixed(1) : Math.round(share)}%`;
    signals.push({ ...hc, points, status: "scored", detail: `${fmtN(enrolledTotal)} enrolled of ${fmtN(employees)} employees (${pctText})`, short: `${fmtN(enrolledTotal)} of ${fmtN(employees)} employees enrolled (${pctText})` });
  }

  const scored = signals.filter((s) => s.status === "scored");
  const max = scored.reduce((s, x) => s + x.max, 0);
  const none = (reason: string): Potential => ({ score: null, level: null, signals, reason, measured_points: max, total_points: POTENTIAL_TOTAL });
  if (!scored.some((s) => s.block === "relationship")) return none("No exchange with the client has been read, and that is half of the score.");
  if (scored.length < 2) return none("Only the relationship can be measured: no usage, rating or headcount.");
  const score = Math.round((scored.reduce((s, x) => s + (x.points ?? 0), 0) / max) * 100);
  return { score, level: potentialLevel(score), signals, measured_points: max, total_points: POTENTIAL_TOTAL };
}

// ── Point d'entrée ───────────────────────────────────────────────────────────

export function computeAdoption(input: AdoptionInput): ClientAdoption {
  const { latest } = input;
  const companyRows = latest.filter((r) => r.program_id === 0);

  // Types présents : vus dans l'appel nocturne, ou dans un snapshot non vide.
  const seen = (t: CoachingType) =>
    input.companies.some((c) => (t === "human" ? c.has_human : c.has_ai)) ||
    kpiRows(companyRows, t, "all").some((r) => usageFromRaw((r.payload ?? { company_id: r.company_id }) as RawKpiRow).enrolled > 0);
  const types = { human: seen("human"), ai: seen("ai") };
  const pt: CoachingType = types.human || !types.ai ? "human" : "ai";

  const usage: ClientAdoption["usage"] = {};
  for (const t of ["human", "ai"] as CoachingType[]) {
    if (!types[t] && t !== pt) continue;
    const byWindow: Partial<Record<WindowKey, UsageWindow>> = {};
    for (const w of USAGE_WINDOWS) {
      const rows = kpiRows(companyRows, t, w);
      if (!rows.length) continue;
      byWindow[w] = { window: boundsOf(rows, w), usage: usageOf(rows), fetched_at: oldest(rows) };
    }
    usage[t] = byWindow;
  }

  const ratings: ClientAdoption["ratings"] = {};
  for (const w of RATING_WINDOWS) {
    const rows = companyRows.filter((r) => r.source === "ratings" && r.window_key === w);
    if (!rows.length) continue;
    ratings[w] = { window: boundsOf(rows, w), ratings: ratingsOf(rows), fetched_at: oldest(rows) };
  }

  const pastHuman = usageOf(input.past.filter((r) => r.coaching_type === "human"));
  const pastPrimary = usageOf(input.past.filter((r) => r.coaching_type === pt));
  const cons = consumption(input, usage.human?.all?.usage ?? null, pastHuman);

  const themes: Record<AdoptionTheme, ThemeScore> = {
    activation: activationTheme(input, usage, pt),
    retention: retentionTheme(input, usage, pt, cons),
    satisfaction: satisfactionTheme(input, ratings, pt),
  };
  const a = themes.activation.score;
  const r = themes.retention.score;
  const usageScore =
    a !== null && r !== null
      ? Math.round(a * USAGE_THEME_WEIGHTS.activation + r * USAGE_THEME_WEIGHTS.retention)
      : a ?? r ?? null;

  // Programmes plateforme et leur lien vers un ClientProgram.
  const clientProgramNames = new Map(input.clientPrograms.map((p) => [p.id, p.name]));
  const links = new Map(input.programLinks.map((l) => [l.program_id, l]));
  const programs: AdoptionProgram[] = input.programs
    .map((p): AdoptionProgram => {
      const t = programType(p);
      const rows = latest.filter((x) => x.source === "kpi" && x.program_id === p.program_id && x.window_key === "all");
      const link = links.get(p.program_id);
      // NO_PROGRAM_LINK : délié à la main, le rapprochement par nom n'y revient pas.
      const none = link?.client_program_id === NO_PROGRAM_LINK;
      const linked = link && !none ? link.client_program_id : null;
      return {
        program_id: p.program_id,
        company_id: p.company_id,
        name: p.program_name,
        coaching_type: t,
        launched: !!p.launched,
        is_archived: !!p.is_archived,
        start_date: p.start_date,
        client_program_id: linked,
        client_program_name: linked ? clientProgramNames.get(linked) ?? null : null,
        orphan_link: !!linked && !clientProgramNames.has(linked),
        link_method: none ? "none" : !linked ? null : link?.method === "auto" ? "auto" : "manual",
        usage: rows.length ? usageOf(rows) : null,
        fetched_at: newest(rows),
      };
    })
    .sort((x, y) => Number(y.launched && !y.is_archived) - Number(x.launched && !x.is_archived) || (y.start_date ?? "").localeCompare(x.start_date ?? ""));

  const nightlyRows = companyRows.filter((r) => r.source === "kpi" && r.window_key === "all");
  // Relus le lundi seulement : ratings et cohorte mûre (les fenêtres 30 j, 90 j
  // et contrat peuvent aussi l'être la nuit, elles ne disent rien du lundi).
  const weeklyRows = companyRows.filter((r) => r.source === "ratings" || r.window_key === "cohort_mature");
  const nightlyAt = newest(nightlyRows);
  const weeklyAt = newest(weeklyRows);
  const age = (iso: string | null) => (iso ? daysBetween(toYmd(iso) ?? input.today, input.today) : null);
  const nightlyAge = age(nightlyAt);
  const weeklyAge = age(weeklyAt);
  const stale =
    nightlyAge === null
      ? "No platform data collected yet."
      : nightlyAge > 3
        ? `Usage data is ${nightlyAge} days old (nightly collection failing?).`
        : weeklyAge !== null && weeklyAge > 10
          ? `Weekly data (scores, ratings, programs) is ${weeklyAge} days old.`
          : null;

  const dataGaps: string[] = [];
  if (!nightlyRows.length) dataGaps.push("No nightly usage snapshot for the linked platform accounts yet.");
  if (!weeklyRows.length) dataGaps.push("Scores, ratings and programs not collected yet (every Monday, or Refresh usage).");
  for (const t of ["human", "ai"] as CoachingType[]) {
    const expected = input.companies.filter((c) => (t === "human" ? c.has_human : c.has_ai)).length;
    const got = kpiRows(companyRows, t, "all").length;
    if (expected > 1 && got > 0 && got < expected) dataGaps.push(`${t === "human" ? "Human" : "AI"} usage covers ${got} of ${expected} linked platform accounts.`);
  }

  const anomalies = [
    ...new Set([...(usage.human?.all?.usage?.anomalies ?? []), ...(usage.ai?.all?.usage?.anomalies ?? [])]),
  ];
  if (cons?.dates_disagree) anomalies.push(`Contract end dates disagree: ${fmtYmd(cons.contract_end, input.today)} in HubSpot vs ${fmtYmd(usage.human?.all?.usage?.contract_end_date ?? null, input.today)} on the platform.`);

  return {
    version: 1,
    computed_at: new Date().toISOString(),
    today: input.today,
    companies: input.companies.map((c) => ({ company_id: c.company_id, name: c.name, missing_runs: c.missing_runs })),
    types,
    primary_type: pt,
    usage,
    ratings,
    consumption: cons,
    themes,
    usage_score: usageScore,
    satisfaction_score: themes.satisfaction.score,
    scores_at: new Date().toISOString(),
    criteria: criteria(input, usage, ratings, pt, cons, pastPrimary),
    potential: potentialOf({ consumption: cons, usage, ratings, hubspot: input.hubspot, primary_type: pt, themes }, input.relation),
    programs,
    hubspot: input.hubspot,
    freshness: { nightly_at: nightlyAt, weekly_at: weeklyAt, stale },
    data_gaps: dataGaps,
    anomalies,
  };
}

/**
 * Chiffres du jour, scores du dernier calcul complet (lundi, refresh manuel ou
 * liaison d'un compte) : ce sont eux qui entrent dans le health, qui ne bouge
 * donc pas d'une nuit à l'autre (décision d'Arthur du 2026-12-21). Client pas
 * encore noté : sans score jusqu'au lundi, son health reste la relation seule.
 */
export function keepScores(today: ClientAdoption, previous: ClientAdoption | null | undefined): ClientAdoption {
  if (!previous) {
    const wait = (t: ThemeScore): ThemeScore => ({ ...t, score: null, skipped: "Scored next Monday, once ratings and programs are collected (or with Refresh usage)." });
    const { activation, retention, satisfaction } = today.themes;
    return { ...today, themes: { activation: wait(activation), retention: wait(retention), satisfaction: wait(satisfaction) }, usage_score: null, satisfaction_score: null, scores_at: null };
  }
  return {
    ...today,
    themes: previous.themes,
    usage_score: previous.usage_score,
    satisfaction_score: previous.satisfaction_score,
    scores_at: previous.scores_at === undefined ? previous.computed_at : previous.scores_at,
  };
}
