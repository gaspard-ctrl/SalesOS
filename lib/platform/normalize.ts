// Lecture des réponses brutes de l'API plateforme (kpi-metrics, ratings,
// programs) en structures stables, et addition de plusieurs entreprises
// plateforme reliées à un même client. Pur, sans I/O (importable partout).
//
// Règles (plan §3 et §5.2) :
//   - les taux sont toujours recalculés à partir des comptes, jamais moyennés ;
//   - une moyenne (délai avant 1re session, sessions par user, note) est
//     pondérée par la population qui la porte ;
//   - une valeur impossible n'est jamais corrigée en silence : elle part dans
//     `anomalies` (délai négatif = non affiché, onboarding completed > started) ;
//   - ratings : nommage inversé côté API, renommé dès la lecture
//     (_internal = coachs Coachello, _external = coachs internes du client).

export type CoachingType = "human" | "ai";

export type RawKpiRow = Record<string, unknown> & { company_id: number; company_name?: string | null };
export type RawRatings = Record<string, unknown>;
export type RawProgram = {
  program_id: number;
  program_name: string | null;
  coaching_type: string | null;
  launched: boolean | null;
  start_date: string | null;
  end_date: string | null;
  is_archived: boolean | null;
};

export type UsageCounts = {
  // Inscrits actuels (mode human : en groupe de coaching humain ; une cohorte
  // terminée sort du dénominateur).
  enrolled: number;
  // Au moins une session (ou un scénario en AI).
  started: number;
  // 1re session dans les 30 jours après l'inscription (PAS une activité récente).
  engaged_30d: number | null;
  // Arrêtés après une seule session.
  single_session: number | null;
  // Délai moyen avant la 1re session, en jours. null si négatif (imports).
  avg_days_to_first: number | null;
  avg_sessions_per_started: number | null;
  // Statuts : comptés sur une population plus large que enrolled (réponse du
  // dev) : jamais de ratio statuts / enrolled, valeurs absolues seulement.
  status: { not_started: number | null; ongoing: number | null; completed: number | null; paused: number | null };
  onboarding: { started: number | null; completed: number | null };
  // Users suivis par des coachs du client vs par des coachs Coachello.
  coaches: { client: number | null; coachello: number | null };
  // Human seulement (null en AI). En licence : total à 0, pas de taux.
  credits: { total: number | null; used: number | null; remaining: number | null };
  subscription_method: string | null;
  // Champs acceptés le 2026-11-25, pas encore livrés : null tant que la
  // plateforme ne les renvoie pas (chaque bloc "Needs platform data" s'allume
  // seul à leur arrivée).
  active_30d: number | null;
  active_60d: number | null;
  last_session_at: string | null;
  sessions: { allocated: number | null; completed: number | null; completed_ytd: number | null; upcoming: number | null; no_show: number | null };
  booked_users: number | null;
  contract_end_date: string | null;
  credit_expiry_date: string | null;
  anomalies: string[];
  // Nombre d'entreprises plateforme additionnées.
  companies: number;
};

export type RatingStat = { avg: number | null; count: number };
export type RatingsSummary = {
  platform: RatingStat;
  session: RatingStat;
  ai: RatingStat;
  // Sessions avec un coach Coachello (`_internal` côté API).
  coachello_coaches: RatingStat;
  // Sessions avec un coach interne du client (`_external` côté API).
  client_coaches: RatingStat;
};

function num(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function str(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

function sumNullable(values: Array<number | null>): number | null {
  const present = values.filter((v): v is number => v !== null);
  return present.length ? present.reduce((a, b) => a + b, 0) : null;
}

function round(n: number, digits = 2): number {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}

/**
 * Coachés au statut "Completed" de la plateforme : parcours de coaching
 * terminé (demande d'Arthur du 2026-12-22). Humain seulement (statuts à 0 en
 * AI). Les statuts portent sur leur propre population (somme des quatre
 * statuts, à 1 près des inscrits en All time) : le taux se calcule sur cette
 * somme, jamais sur les inscrits. Sur une période (d30, d90, contract) ils ne
 * suivent PAS la cohorte d'inscription (ex. 44 completed pour 8 inscrits) :
 * à n'utiliser qu'avec l'usage All time. null si la plateforme ne donne aucun
 * statut.
 */
export function completedOf(u: UsageCounts | null | undefined): { completed: number; ongoing: number; paused: number; of: number } | null {
  const s = u?.status;
  const completed = s?.completed;
  if (!s || completed === null || completed === undefined) return null;
  const of = (s.not_started ?? 0) + (s.ongoing ?? 0) + completed + (s.paused ?? 0);
  if (of === 0) return null;
  return { completed, ongoing: s.ongoing ?? 0, paused: s.paused ?? 0, of };
}

export function usageFromRaw(raw: RawKpiRow): UsageCounts {
  const anomalies: string[] = [];
  const delay = num(raw.avg_days_to_first_session);
  if (delay !== null && delay < 0) anomalies.push("Negative time to first session (imports or re-enrollments), not shown");
  const onbStarted = num(raw.onboarding_started);
  const onbCompleted = num(raw.onboarding_completed);
  if (onbStarted !== null && onbCompleted !== null && onbCompleted > onbStarted) anomalies.push("Onboarding completed is above onboarding started");
  const total = num(raw.credits_total);
  const used = num(raw.credits_used);
  if (total && used !== null && used > total) anomalies.push("Over-consumed: more credits used than purchased");
  return {
    enrolled: num(raw.total_users) ?? 0,
    started: num(raw.users_with_atleast_a_session) ?? 0,
    engaged_30d: num(raw.engaged_30d_count),
    single_session: num(raw.single_session_no_followup),
    avg_days_to_first: delay !== null && delay >= 0 ? delay : null,
    avg_sessions_per_started: num(raw.avg_sessions_per_started_user),
    status: {
      not_started: num(raw.not_started_count),
      ongoing: num(raw.ongoing_count),
      completed: num(raw.completed_count),
      paused: num(raw.paused_count),
    },
    onboarding: { started: onbStarted, completed: onbCompleted },
    coaches: { client: num(raw.clients_internal_coaches), coachello: num(raw.clients_coachello_coaches) },
    credits: { total, used, remaining: num(raw.credits_remaining) },
    subscription_method: str(raw.subscription_method),
    active_30d: num(raw.active_30d_count),
    active_60d: num(raw.active_60d_count),
    last_session_at: str(raw.last_session_at),
    sessions: {
      allocated: num(raw.sessions_allocated),
      completed: num(raw.sessions_completed),
      completed_ytd: num(raw.sessions_completed_ytd),
      upcoming: num(raw.sessions_upcoming),
      no_show: num(raw.sessions_no_show),
    },
    booked_users: num(raw.users_with_booked_session),
    contract_end_date: str(raw.contract_end_date),
    credit_expiry_date: str(raw.latest_credit_expiry_date),
    anomalies,
    companies: 1,
  };
}

/** Moyenne pondérée sur les lignes qui ont une valeur (poids > 0). */
function weighted(rows: UsageCounts[], value: (u: UsageCounts) => number | null, weight: (u: UsageCounts) => number): number | null {
  let s = 0;
  let w = 0;
  for (const r of rows) {
    const v = value(r);
    const k = weight(r);
    if (v === null || !(k > 0)) continue;
    s += v * k;
    w += k;
  }
  return w > 0 ? round(s / w) : null;
}

function maxStr(values: Array<string | null>): string | null {
  const present = values.filter((v): v is string => !!v).sort();
  return present.length ? present[present.length - 1] : null;
}

function minStr(values: Array<string | null>): string | null {
  const present = values.filter((v): v is string => !!v).sort();
  return present.length ? present[0] : null;
}

/** Additionne plusieurs entreprises (Enedis + Enedis-Pilot). null si la liste est vide. */
export function sumUsage(rows: UsageCounts[]): UsageCounts | null {
  if (rows.length === 0) return null;
  if (rows.length === 1) return rows[0];
  const methods = [...new Set(rows.map((r) => r.subscription_method).filter(Boolean))];
  return {
    enrolled: rows.reduce((a, r) => a + r.enrolled, 0),
    started: rows.reduce((a, r) => a + r.started, 0),
    engaged_30d: sumNullable(rows.map((r) => r.engaged_30d)),
    single_session: sumNullable(rows.map((r) => r.single_session)),
    avg_days_to_first: weighted(rows, (r) => r.avg_days_to_first, (r) => r.started),
    avg_sessions_per_started: weighted(rows, (r) => r.avg_sessions_per_started, (r) => r.started),
    status: {
      not_started: sumNullable(rows.map((r) => r.status.not_started)),
      ongoing: sumNullable(rows.map((r) => r.status.ongoing)),
      completed: sumNullable(rows.map((r) => r.status.completed)),
      paused: sumNullable(rows.map((r) => r.status.paused)),
    },
    onboarding: {
      started: sumNullable(rows.map((r) => r.onboarding.started)),
      completed: sumNullable(rows.map((r) => r.onboarding.completed)),
    },
    coaches: {
      client: sumNullable(rows.map((r) => r.coaches.client)),
      coachello: sumNullable(rows.map((r) => r.coaches.coachello)),
    },
    credits: {
      total: sumNullable(rows.map((r) => r.credits.total)),
      used: sumNullable(rows.map((r) => r.credits.used)),
      remaining: sumNullable(rows.map((r) => r.credits.remaining)),
    },
    subscription_method: methods.length === 1 ? (methods[0] as string) : methods.length > 1 ? "mixed" : null,
    active_30d: sumNullable(rows.map((r) => r.active_30d)),
    active_60d: sumNullable(rows.map((r) => r.active_60d)),
    last_session_at: maxStr(rows.map((r) => r.last_session_at)),
    sessions: {
      allocated: sumNullable(rows.map((r) => r.sessions.allocated)),
      completed: sumNullable(rows.map((r) => r.sessions.completed)),
      completed_ytd: sumNullable(rows.map((r) => r.sessions.completed_ytd)),
      upcoming: sumNullable(rows.map((r) => r.sessions.upcoming)),
      no_show: sumNullable(rows.map((r) => r.sessions.no_show)),
    },
    booked_users: sumNullable(rows.map((r) => r.booked_users)),
    contract_end_date: maxStr(rows.map((r) => r.contract_end_date)),
    credit_expiry_date: minStr(rows.map((r) => r.credit_expiry_date)),
    anomalies: [...new Set(rows.flatMap((r) => r.anomalies))],
    companies: rows.reduce((a, r) => a + r.companies, 0),
  };
}

function stat(avg: unknown, count: unknown): RatingStat {
  const c = num(count) ?? 0;
  const a = num(avg);
  return { avg: c > 0 && a !== null ? round(a) : null, count: c };
}

export function ratingsFromRaw(raw: RawRatings): RatingsSummary {
  return {
    platform: stat(raw.avg_platform_rating, raw.platform_rating_count),
    session: stat(raw.avg_session_rating, raw.session_rating_count),
    ai: stat(raw.avg_ai_rating, raw.ai_rating_count),
    coachello_coaches: stat(raw.avg_session_rating_internal, raw.session_rating_count_internal),
    client_coaches: stat(raw.avg_session_rating_external, raw.session_rating_count_external),
  };
}

function sumStat(stats: RatingStat[]): RatingStat {
  let s = 0;
  let c = 0;
  for (const x of stats) {
    if (x.avg === null || x.count <= 0) continue;
    s += x.avg * x.count;
    c += x.count;
  }
  return { avg: c > 0 ? round(s / c) : null, count: c };
}

export function sumRatings(list: RatingsSummary[]): RatingsSummary | null {
  if (list.length === 0) return null;
  if (list.length === 1) return list[0];
  return {
    platform: sumStat(list.map((r) => r.platform)),
    session: sumStat(list.map((r) => r.session)),
    ai: sumStat(list.map((r) => r.ai)),
    coachello_coaches: sumStat(list.map((r) => r.coachello_coaches)),
    client_coaches: sumStat(list.map((r) => r.client_coaches)),
  };
}

/** `coaching_type` d'un programme : null sur les anciens programmes, lu comme human (plan §3.2). */
export function programType(p: Pick<RawProgram, "coaching_type">): CoachingType {
  return p.coaching_type === "ai" ? "ai" : "human";
}

/** Taux en % arrondi à l'unité, null si le dénominateur est nul. */
export function pct(part: number | null | undefined, whole: number | null | undefined): number | null {
  if (part === null || part === undefined || !whole) return null;
  return Math.round((part / whole) * 1000) / 10;
}
