"use client";

import { COLORS } from "@/app/clients/_components/theme";
import { ALERT_RULES, type AdoptionProgram, type AlertSeverity, type ClientAdoption } from "@/lib/clients/adoption-types";
import type { CoachingType, RatingStat, UsageCounts } from "@/lib/platform/normalize";
import { daysBetween, type PeriodKey } from "@/lib/platform/windows";

// Briques communes de l'onglet Usage (vue d'ensemble et All KPIs) : formats,
// titres de bloc, couleurs calées sur les seuils d'alerte (ALERT_RULES).

const nf = new Intl.NumberFormat("en-US");
export const fmtN = (n: number | null | undefined) => (n === null || n === undefined ? "-" : nf.format(Math.round(n)));
export const fmtP = (n: number | null | undefined) => (n === null || n === undefined ? "-" : `${Math.round(n)}%`);
export const rate = (part: number | null | undefined, whole: number | null | undefined) => (part === null || part === undefined || !whole ? null : (part / whole) * 100);
export const ratings = (n: number) => `${fmtN(n)} rating${n === 1 ? "" : "s"}`;
export const fmtDateTime = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Paris" }) : "never";

export const LEVEL_COLOR: Record<AlertSeverity, string> = { high: COLORS.err, warn: COLORS.warn, info: COLORS.info };

/**
 * Démarrages pas jugés (chiffre neutre), comme l'alerte Activation : type de
 * coaching secondaire du compte (l'AI d'un compte humain est un plus), période
 * de 30 jours, ou moins de 5 inscrits depuis plus de 30 jours.
 */
export function notJudged(a: ClientAdoption, type: CoachingType, period: PeriodKey): boolean {
  if (type !== a.primary_type || period === "d30") return true;
  const all = a.usage[type]?.all?.usage?.enrolled ?? 0;
  return all - (a.usage[type]?.d30?.usage?.enrolled ?? 0) < ALERT_RULES.activation.min_enrolled;
}

/** Même règle pour un programme : lancé il y a moins de 30 jours, ou de l'autre type. */
export const programNotJudged = (p: AdoptionProgram, a: ClientAdoption) => p.coaching_type !== a.primary_type || (!!p.start_date && daysBetween(p.start_date.slice(0, 10), a.today) < 30);

/** Couleur d'un % de démarrés : celle de l'alerte Activation, neutre au-dessus ou s'il n'est pas jugé. */
export function startColor(u: Pick<UsageCounts, "enrolled" | "started"> | null | undefined, neutral = false): string {
  const r = !neutral && u && u.enrolled >= ALERT_RULES.activation.min_enrolled ? rate(u.started, u.enrolled) : null;
  if (r === null) return COLORS.ink0;
  return r < ALERT_RULES.activation.high ? COLORS.err : r < ALERT_RULES.activation.warn ? COLORS.warn : COLORS.ink0;
}

export function ratingColor(a: ClientAdoption, s: RatingStat | null | undefined, type: CoachingType): string {
  if (type !== a.primary_type || !s || s.avg === null || s.count < ALERT_RULES.rating.min_ratings) return COLORS.ink0;
  const r = ALERT_RULES.rating[type];
  return s.avg < r.high ? COLORS.err : s.avg < r.warn ? COLORS.warn : COLORS.ink0;
}

/** Couleur de la consommation : celle de l'alerte si elle est déclenchée. */
export function consumptionColor(a: ClientAdoption): string {
  const c = a.criteria.find((x) => x.kind === "under_consumption");
  return c?.status === "triggered" ? LEVEL_COLOR[c.severity] : COLORS.ink0;
}

/** Démarrés qui ont eu une 2e session. */
export const cameBack = (u: UsageCounts) => Math.max(0, u.started - (u.single_session ?? 0));

/** Onboarding suivi par la plateforme ? Pas en AI pur : 0 alors que des users ont démarré. */
export function onboardingOf(u: UsageCounts | null | undefined): { started: number; completed: number } | null {
  if (!u || u.onboarding.started === null || u.onboarding.completed === null) return null;
  if (u.started > 0 && u.onboarding.started === 0) return null;
  return { started: u.onboarding.started, completed: u.onboarding.completed };
}

/** L'autre type de coaching, s'il est vraiment utilisé (5 users démarrés au moins). */
export function otherType(a: ClientAdoption): CoachingType | null {
  const other: CoachingType = a.primary_type === "human" ? "ai" : "human";
  return (a.usage[other]?.all?.usage?.started ?? 0) >= 5 ? other : null;
}

// Statut Completed de la plateforme : calcul pur partagé avec l'outil agent.
export { completedOf } from "@/lib/platform/normalize";

// Du plus clair au plus foncé : une étape de plus dans le parcours.
export const STEP_COLORS = ["#cfc8bd", "#b8a698", "#9a7f70", "#7a6256", "#5b4a42", "#3e322d"] as const;

export function Head({ title, note, right, style }: { title: React.ReactNode; note?: React.ReactNode; right?: React.ReactNode; style?: React.CSSProperties }) {
  return (
    <div style={{ display: "flex", alignItems: "baseline", gap: 10, flexWrap: "wrap", marginBottom: 12, ...style }}>
      <h3 style={{ margin: 0, fontSize: 15, fontWeight: 700, color: COLORS.ink0, letterSpacing: "-0.01em" }}>{title}</h3>
      <span style={{ flex: 1, minWidth: 0, fontSize: 12.5, color: COLORS.ink2 }}>{note}</span>
      {right}
    </div>
  );
}

export function Kpi({ label, value, sub, color = COLORS.ink0, size = 25 }: { label: React.ReactNode; value: React.ReactNode; sub?: React.ReactNode; color?: string; size?: number }) {
  return (
    <div style={{ minWidth: 0 }}>
      <div style={{ fontSize: 12.5, color: COLORS.ink2 }}>{label}</div>
      <div style={{ fontSize: size, lineHeight: 1.25, fontWeight: 700, letterSpacing: "-0.025em", color, fontVariantNumeric: "tabular-nums" }}>{value}</div>
      {sub && <div style={{ fontSize: 12.5, color: COLORS.ink2 }}>{sub}</div>}
    </div>
  );
}

/** Ligne libellé / détail / valeur (Satisfaction, Potential). */
export function Line({ label, detail, value, color }: { label: React.ReactNode; detail: React.ReactNode; value: React.ReactNode; color?: string }) {
  return (
    <div style={{ display: "grid", gridTemplateColumns: "150px minmax(0, 1fr) auto", gap: 12, borderTop: `1px solid ${COLORS.line}`, padding: "9px 0", fontSize: 13 }}>
      <span style={{ color: COLORS.ink0 }}>{label}</span>
      <span style={{ color: COLORS.ink1 }}>{detail}</span>
      <span style={{ textAlign: "right", fontWeight: 600, color: color ?? COLORS.ink0, fontVariantNumeric: "tabular-nums" }}>{value}</span>
    </div>
  );
}

// Tableaux de l'onglet : première colonne à gauche, chiffres à droite.
export const TH: React.CSSProperties = { padding: "4px 12px 9px", fontSize: 12, fontWeight: 500, color: COLORS.ink2, textAlign: "right", whiteSpace: "nowrap" };
export const TD: React.CSSProperties = { padding: "10px 12px", borderTop: `1px solid ${COLORS.line}`, fontSize: 13, color: COLORS.ink0, textAlign: "right", whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" };
export const FIRST: React.CSSProperties = { textAlign: "left", paddingLeft: 0, whiteSpace: "normal" };
export const LAST: React.CSSProperties = { paddingRight: 0 };
