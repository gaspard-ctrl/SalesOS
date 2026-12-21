// Programmes de la PLATEFORME d'un compte (décision d'Arthur du 2026-12-21) :
//
//   - liste /clients (dépliant) et onglet Usage : programmes plateforme seulement ;
//   - Knowledge > Program scope : les deux réunis, ceux des échanges
//     (clients.programs, lib/clients/programs.ts) et ceux de la plateforme.
//
// Ce fichier fait le pont : quels programmes montrer, à quel programme des
// échanges chacun correspond, et sa santé. Pur, sans I/O, importable côté
// navigateur : tout se calcule à la lecture, sans appel IA ni écriture, donc un
// programme renommé ou ajouté se rapproche tout seul.

import type { AdoptionProgram } from "./adoption-types";
import { programStatusOf, programTypeOf, type ClientProgram, type HealthLabel } from "./types";
import { SCORE_RULES, clamp, linear } from "./usage-rules";
import type { CoachingType, UsageCounts } from "@/lib/platform/normalize";
import { daysBetween, fmtYmd } from "@/lib/platform/windows";

// ── Quels programmes ─────────────────────────────────────────────────────────

/** Lancé, pas archivé, avec des inscrits : un programme vide ("default" surtout) n'est jamais montré. */
export const isActiveProgram = (p: AdoptionProgram) => p.launched && !p.is_archived && (p.usage?.enrolled ?? 0) > 0;

const isDefaultName = (name: string | null) => !name?.trim() || /^default$/i.test(name.trim());

/**
 * Nom affiché. "default" (nom posé par la plateforme) ne dit rien : on prend
 * celui du programme des échanges qui lui correspond.
 */
export function platformProgramName(p: AdoptionProgram, only = false): string {
  if (!isDefaultName(p.name)) return (p.name as string).trim().replace(/\s+/g, " ");
  return p.client_program_name ?? (only ? "Main program" : "Default program");
}

// ── Rapprochement avec les programmes des échanges ───────────────────────────

// Mots présents partout : ils ne distinguent pas un programme d'un autre.
const STOP = new Set(
  "coaching coach coache program programme parcours the de du des la le les l d et and of for a au aux to with pour x coachello new deal in on by en fr ai ia default".split(" "),
);
const SAME: Record<string, string> = { classique: "classic", executif: "executive", exec: "executive", developpement: "development", manageur: "manager", strategique: "strategic" };

function words(name: string): string[] {
  return name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map((w) => (w.length > 3 && w.endsWith("s") ? w.slice(0, -1) : w))
    .map((w) => SAME[w] ?? w);
}

function keywords(name: string, company: ReadonlySet<string>): Set<string> {
  return new Set(words(name).filter((w) => !STOP.has(w) && !company.has(w) && !/^20\d\d$/.test(w)));
}

/**
 * Ressemblance de 0 à 1 entre un nom de la plateforme et un nom des échanges.
 * Tous les mots du nom plateforme présents = bon signe, sauf noyés dans un nom
 * beaucoup plus long ("Classic" dans "on demand, Flash / Classic, by country").
 */
function nameMatch(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  const shared = [...a].filter((w) => b.has(w)).length;
  const overlap = shared / (a.size + b.size - shared);
  if (shared === a.size && overlap >= 0.25) return 0.6 + 0.4 * overlap;
  return overlap >= 0.5 ? overlap : 0;
}

// Un programme AI de la plateforme n'est jamais un programme de coaching humain
// des échanges, et inversement. Hybride ou type inconnu : compatible.
function sameType(p: AdoptionProgram, c: ClientProgram): boolean {
  const t = programTypeOf(c.fields);
  return !t || t === "hybride" || (p.coaching_type === "ai") === (t === "ia");
}

// Écart minimum entre les deux meilleurs candidats : en dessous, on ne tranche pas.
const TIE = 0.05;

/**
 * Relie chaque programme plateforme actif à celui des échanges qui lui
 * correspond. Un lien déjà posé (main, lot du lundi) ou retiré à la main est
 * gardé. Sinon, dans l'ordre : le nom (ou un alias, l'IA y range les noms
 * d'éditions et de groupes), puis l'évidence (un seul programme de chaque
 * côté). Doute = pas de lien : le programme reste affiché, à relier à la main
 * dans l'onglet Usage ou dans Knowledge.
 */
export function resolveProgramLinks(platform: AdoptionProgram[], clientPrograms: ClientProgram[] | null | undefined, companyName: string): AdoptionProgram[] {
  const scope = clientPrograms ?? [];
  if (scope.length === 0) return platform;
  const company = new Set(words(companyName).filter((w) => w.length > 2));
  const names = scope.map((c) => ({ c, variants: [c.name, ...c.aliases].map((n) => ({ raw: words(n).join(" "), keys: keywords(n, company) })) }));
  const open = platform.filter((p) => isActiveProgram(p) && p.link_method !== "none" && (!p.client_program_id || p.orphan_link));
  const found = new Map<number, ClientProgram>();

  for (const p of open) {
    if (isDefaultName(p.name)) continue;
    const raw = words(p.name as string).join(" ");
    const keys = keywords(p.name as string, company);
    const ranked = names
      .filter(({ c }) => sameType(p, c))
      .map(({ c, variants }) => ({ c, score: Math.max(...variants.map((v) => (v.raw === raw ? 1.1 : nameMatch(keys, v.keys)))) }))
      .sort((x, y) => y.score - x.score);
    if (ranked[0]?.score > 0 && ranked[0].score - (ranked[1]?.score ?? 0) >= TIE) found.set(p.program_id, ranked[0].c);
  }

  const active = platform.filter(isActiveProgram);
  const taken = new Set([...active.filter((p) => !p.orphan_link).map((p) => p.client_program_id), ...[...found.values()].map((c) => c.id)]);
  const running = (c: ClientProgram) => ["live", "poc"].includes(programStatusOf(c) ?? "");
  // Par élimination : le seul programme de la plateforme, ou "default" quand il
  // est le seul à ne pas avoir trouvé le sien.
  const rest = open.filter((p) => !found.has(p.program_id));
  if (rest.length === 1 && (active.length === 1 || isDefaultName(rest[0].name))) {
    const left = scope.filter((c) => sameType(rest[0], c) && !taken.has(c.id));
    const pick = scope.length === 1 ? left : left.filter(running);
    if (pick.length === 1) found.set(rest[0].program_id, pick[0]);
  }

  if (found.size === 0) return platform;
  return platform.map((p) => {
    const c = found.get(p.program_id);
    return c ? { ...p, client_program_id: c.id, client_program_name: c.name, orphan_link: false, link_method: "name" as const } : p;
  });
}

// ── Santé d'un programme ─────────────────────────────────────────────────────

// Health d'un programme = 50 % échanges (la relation du compte, la même pour
// tous ses programmes) + 50 % usage du programme. Pas de satisfaction : la
// plateforme ne la donne que pour tout le compte (health-score.md §3 bis).
export const PROGRAM_HEALTH_WEIGHTS = { relationship: 0.5, usage: 0.5 } as const;
// Sous 5 inscrits, un user de plus ou de moins change tout : pas de note.
export const PROGRAM_MIN_ENROLLED = 5;
// Délai, sessions et arrêts se mesurent sur ceux qui ont démarré : sous 10, trois
// users très actifs feraient passer pour sain un programme que personne n'ouvre.
export const PROGRAM_MIN_STARTED = 10;
// Le temps laissé aux inscrits pour démarrer, comme pour le compte.
export const PROGRAM_MIN_DAYS = 30;

/**
 * Users arrêtés après une seule session. null en AI : la plateforme ne le mesure
 * pas (0, ou le chiffre du coaching humain recopié, vérifié le 2026-12-21 sur 72
 * entreprises), donc ni affiché ni noté pour un programme AI.
 */
export const stoppedAfterOne = (type: CoachingType, u: UsageCounts): number | null => (type === "human" ? u.single_session : null);

export type ProgramScore = {
  health: number | null;
  usage: number | null;
  activation: number | null;
  retention: number | null;
  relationship: number | null;
  // Pourquoi le programme n'a pas de note.
  reason: string | null;
  // Mesures comptées, avec leur note.
  measures: Array<{ label: string; value: string; score: number }>;
};

export function healthLabel(score: number): HealthLabel {
  return score >= 70 ? "green" : score >= 40 ? "yellow" : "red";
}

function mean(parts: Array<{ score: number; weight: number }>): number | null {
  const w = parts.reduce((s, p) => s + p.weight, 0);
  return w ? Math.round(parts.reduce((s, p) => s + p.score * p.weight, 0) / w) : null;
}

export function scoreProgram(input: {
  usage: UsageCounts | null;
  type: CoachingType;
  start_date: string | null;
  today: string;
  relationship: number | null;
  // Sessions prévues par coaché, si le programme des échanges le dit.
  planned_sessions?: number | null;
}): ProgramScore {
  const { usage: u, today, relationship } = input;
  const none = (reason: string): ProgramScore => ({ health: null, usage: null, activation: null, retention: null, relationship, reason, measures: [] });
  if (!u || u.enrolled === 0) return none("Nobody enrolled");
  if (u.enrolled < PROGRAM_MIN_ENROLLED) return none(`Fewer than ${PROGRAM_MIN_ENROLLED} users`);
  const start = input.start_date?.slice(0, 10) ?? null;
  if (start && daysBetween(start, today) < PROGRAM_MIN_DAYS) return none(`Too early, launched ${fmtYmd(start, today)}`);

  const R = SCORE_RULES;
  const measures: Array<{ theme: "activation" | "retention"; label: string; value: string; score: number; weight: number }> = [];
  const rate = (u.started / u.enrolled) * 100;
  measures.push({ theme: "activation", label: "Users who started", value: `${Math.round(rate)}% (${u.started} of ${u.enrolled})`, score: Math.round(clamp((rate / R.started.full) * 100)), weight: R.started.weight });
  if (u.started >= PROGRAM_MIN_STARTED) {
    if (u.avg_days_to_first !== null) {
      measures.push({ theme: "activation", label: "Time to first session", value: `${Math.round(u.avg_days_to_first)} days`, score: linear(u.avg_days_to_first, R.first_session.zero, R.first_session.full), weight: R.first_session.weight });
    }
    if (u.avg_sessions_per_started !== null) {
      const planned = input.type === "human" && input.planned_sessions && input.planned_sessions > 0 ? input.planned_sessions : R.sessions.assumed[input.type];
      measures.push({ theme: "retention", label: "Sessions per started user", value: u.avg_sessions_per_started.toFixed(1), score: Math.round(clamp((u.avg_sessions_per_started / (planned * R.sessions.share)) * 100)), weight: R.sessions.weight });
    }
    const single = stoppedAfterOne(input.type, u);
    if (single !== null) {
      const stopped = (single / u.started) * 100;
      measures.push({ theme: "retention", label: "Stopped after 1 session", value: `${Math.round(stopped)}% (${single} of ${u.started})`, score: linear(stopped, R.stopped.zero, R.stopped.full), weight: R.stopped.weight });
    }
  }
  const activation = mean(measures.filter((m) => m.theme === "activation"));
  const retention = mean(measures.filter((m) => m.theme === "retention"));
  const usage = activation !== null && retention !== null ? Math.round((activation + retention) / 2) : activation ?? retention;
  const health =
    usage === null ? null : relationship === null ? usage : Math.round(relationship * PROGRAM_HEALTH_WEIGHTS.relationship + usage * PROGRAM_HEALTH_WEIGHTS.usage);
  return { health, usage, activation, retention, relationship, reason: null, measures: measures.map(({ label, value, score }) => ({ label, value, score })) };
}

/** Sessions prévues par coaché du programme des échanges relié. */
export function plannedSessions(p: AdoptionProgram, clientPrograms: ClientProgram[] | null | undefined): number | null {
  const n = Number((clientPrograms ?? []).find((c) => c.id === p.client_program_id)?.fields.sessions_per_coachee?.value);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/**
 * Next actions propres à un programme de la plateforme. Une action est rangée
 * par l'IA sur un programme des échanges : si celui-ci couvre plusieurs
 * programmes de la plateforme, elle n'est gardée que là où son titre nomme le
 * programme. Sinon la même action se répéterait sur chaque ligne ; elle reste
 * visible sur le compte.
 */
export function programActions<T extends { title: string; program_id?: string | null }>(p: AdoptionProgram, siblings: AdoptionProgram[], actions: T[], companyName: string): T[] {
  if (!p.client_program_id) return [];
  const mine = actions.filter((a) => a.program_id === p.client_program_id);
  if (siblings.filter((x) => x.client_program_id === p.client_program_id).length <= 1) return mine;
  const keys = [...keywords(p.name ?? "", new Set(words(companyName)))];
  return keys.length === 0 ? [] : mine.filter((a) => {
    const title = new Set(words(a.title));
    return keys.every((k) => title.has(k));
  });
}

export type ScoredProgram = { p: AdoptionProgram; name: string; score: ProgramScore };

/** Programmes actifs du compte, reliés et notés, le plus d'inscrits d'abord. */
export function accountPrograms(input: {
  programs: AdoptionProgram[];
  clientPrograms: ClientProgram[] | null | undefined;
  companyName: string;
  relationship: number | null;
  today: string;
}): ScoredProgram[] {
  const active = resolveProgramLinks(input.programs, input.clientPrograms, input.companyName).filter(isActiveProgram);
  return active
    .map((p) => ({
      p,
      name: platformProgramName(p, active.length === 1),
      score: scoreProgram({ usage: p.usage, type: p.coaching_type, start_date: p.start_date, today: input.today, relationship: input.relationship, planned_sessions: plannedSessions(p, input.clientPrograms) }),
    }))
    .sort((a, b) => (b.p.usage?.enrolled ?? 0) - (a.p.usage?.enrolled ?? 0) || a.name.localeCompare(b.name));
}
