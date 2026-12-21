// Fenêtres de dates des métriques plateforme (plan csm-metrics-adoption §4).
// Pur, sans I/O : importable côté navigateur (libellés des périodes).
//
// Conventions :
//   - jours entiers, heure de Paris, dates envoyées en YYYY-MM-DD ;
//   - une fenêtre se termine à J-1 (dernier jour complet) : un chiffre ne
//     bouge pas dans la journée et se recalcule à l'identique ;
//   - chaque valeur stockée garde window_start / window_end.

export const PARIS_TZ = "Europe/Paris";

export type WindowKey = "all" | "d30" | "d90" | "d90_prev" | "contract" | "cohort_mature";

// Périodes proposées dans l'UI (sélecteur de période) et à l'outil agent.
export type PeriodKey = "d30" | "d90" | "contract" | "all";
export const PERIODS: ReadonlyArray<{ key: PeriodKey; label: string }> = [
  { key: "d30", label: "Last 30 days" },
  { key: "d90", label: "Last 90 days" },
  { key: "contract", label: "Contract to date" },
  { key: "all", label: "All time" },
];
// All time par défaut (Arthur, 2026-12-21) : les autres périodes comptent les
// users INSCRITS pendant la période, pas l'activité récente.
export const DEFAULT_PERIOD: PeriodKey = "all";

export function isPeriodKey(v: unknown): v is PeriodKey {
  return v === "d30" || v === "d90" || v === "contract" || v === "all";
}

export type WindowBounds = { key: WindowKey; start: string | null; end: string | null };

/** Date du jour à Paris, YYYY-MM-DD. */
export function parisToday(now: Date = new Date()): string {
  return now.toLocaleDateString("sv-SE", { timeZone: PARIS_TZ });
}

/** Ajoute n jours à une date YYYY-MM-DD (calcul en UTC, sans dérive d'heure d'été). */
export function addDays(ymd: string, n: number): string {
  const [y, m, d] = ymd.split("-").map(Number);
  const t = Date.UTC(y, m - 1, d) + n * 86_400_000;
  return new Date(t).toISOString().slice(0, 10);
}

/** Jours entre deux dates YYYY-MM-DD (b - a). */
export function daysBetween(a: string, b: string): number {
  const [ya, ma, da] = a.split("-").map(Number);
  const [yb, mb, db] = b.split("-").map(Number);
  return Math.round((Date.UTC(yb, mb - 1, db) - Date.UTC(ya, ma - 1, da)) / 86_400_000);
}

/** Normalise une date ISO ou YYYY-MM-DD en YYYY-MM-DD (null si illisible). */
export function toYmd(v: string | null | undefined): string | null {
  if (!v) return null;
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(v.trim());
  if (m) return m[1];
  const t = new Date(v);
  return Number.isFinite(t.getTime()) ? parisToday(t) : null;
}

/**
 * Bornes d'une fenêtre. null = fenêtre impossible (contrat sans date de début,
 * ou contrat qui démarre aujourd'hui ou plus tard).
 *   all            sans date
 *   d30            J-30 → J-1
 *   d90            J-90 → J-1
 *   d90_prev       J-180 → J-91 (tendance de la satisfaction)
 *   contract       début du contrat en cours → J-1
 *   cohort_mature  inscrits entre J-120 et J-31 (chacun a eu 30 jours pour démarrer)
 */
export function windowBounds(key: WindowKey, today: string, contractStart?: string | null): WindowBounds | null {
  const yesterday = addDays(today, -1);
  switch (key) {
    case "all":
      return { key, start: null, end: null };
    case "d30":
      return { key, start: addDays(today, -30), end: yesterday };
    case "d90":
      return { key, start: addDays(today, -90), end: yesterday };
    case "d90_prev":
      return { key, start: addDays(today, -180), end: addDays(today, -91) };
    case "cohort_mature":
      return { key, start: addDays(today, -120), end: addDays(today, -31) };
    case "contract": {
      const start = toYmd(contractStart);
      if (!start || start > yesterday) return null;
      return { key, start, end: yesterday };
    }
  }
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "Dec 8" (ou "Dec 8, 2025" si l'année diffère de l'année courante). */
export function fmtYmd(ymd: string | null | undefined, today?: string): string {
  if (!ymd) return "";
  const [y, m, d] = ymd.slice(0, 10).split("-").map(Number);
  if (!y || !m || !d) return ymd;
  const sameYear = (today ?? parisToday()).slice(0, 4) === String(y);
  return `${MONTHS[m - 1]} ${d}${sameYear ? "" : `, ${y}`}`;
}

/** Libellé produit d'une fenêtre, avec ses dates : "Last 90 days (Sep 12 to Dec 10)". */
export function windowLabel(w: WindowBounds | null | undefined, today?: string): string {
  if (!w) return "Not available";
  const range = w.start && w.end ? ` (${fmtYmd(w.start, today)} to ${fmtYmd(w.end, today)})` : "";
  switch (w.key) {
    case "all":
      return "All time";
    case "d30":
      return `Last 30 days${range}`;
    case "d90":
      return `Last 90 days${range}`;
    case "d90_prev":
      return `Previous 90 days${range}`;
    case "contract":
      return `Contract to date${range}`;
    case "cohort_mature":
      return `Users enrolled${range.replace(" (", " ").replace(")", "")}`;
  }
}
