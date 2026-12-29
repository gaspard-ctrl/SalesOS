// Types de l'usage plateforme d'un client (clients.adoption) et constantes du
// score, partagés par le calcul (lib/clients/adoption.ts), la composition du
// health (health-compose.ts), l'UI (onglet Usage, carte santé) et l'outil
// agent get_client_adoption. Sans I/O : importable côté navigateur.
//
// Modèle validé par Arthur le 2026-12-11 :
//   Health = 40 % Relationship + 40 % Usage + 20 % Satisfaction
//   Usage  = moyenne de Activation et Retention (détail dans l'onglet Usage)
//   Impact retiré tant que la plateforme ne l'expose pas.
// Un pilier sans donnée ne coûte rien : son poids est redistribué sur les
// autres, et la raison est affichée.

import type { CoachingType, RatingsSummary, UsageCounts } from "@/lib/platform/normalize";
import type { WindowBounds, WindowKey } from "@/lib/platform/windows";
import type { HealthTone, RelationshipCriterionKey, RelationshipRead } from "./types";

export const HEALTH_WEIGHTS = { relationship: 0.4, usage: 0.4, satisfaction: 0.2 } as const;
export type HealthPillarKey = keyof typeof HEALTH_WEIGHTS;

// Usage = moyenne simple des deux thèmes (50 / 50).
export const USAGE_THEME_WEIGHTS = { activation: 0.5, retention: 0.5 } as const;

export type AdoptionTheme = "activation" | "retention" | "satisfaction";
export type ComponentStatus = "scored" | "skipped" | "needs_data";

// Réglage admin platform_adoption (lib/hubspot/cutover.ts) :
//   off    : rien n'est collecté ni affiché ;
//   shadow : collecte et calcul, visible des admins, le Health reste la
//            relation seule (comparaison "avec l'usage" affichée) ;
//   on     : nouveau Health pour tout le monde.
export type AdoptionMode = "off" | "shadow" | "on";

/** Une composante notée d'un thème : la mesure, sa cible, sa note 0-100. */
export type ScoreComponent = {
  key: string;
  theme: AdoptionTheme;
  label: string;
  // Mesure brute (72.5 pour 72,5 %, 18 pour 18 jours, 4.6 pour une note).
  value: number | null;
  // Mesure lisible : "72% (36 of 50 users)".
  value_text: string;
  // Règle de notation : "80% or more = 100, 0% = 0".
  target_text: string;
  score: number | null;
  // Poids nominal dans son thème (redistribué si une composante manque).
  weight: number;
  // Fenêtre de la mesure : "Users enrolled Aug 13 to Nov 10".
  window_text: string;
  status: ComponentStatus;
  // Raison d'un skipped / needs_data.
  reason?: string | null;
  fetched_at?: string | null;
};

export type ThemeScore = {
  theme: AdoptionTheme;
  score: number | null;
  components: ScoreComponent[];
  // Part du poids du thème couverte par des mesures disponibles (0-1). Sous
  // 30 %, le thème n'est pas noté.
  coverage?: number;
  skipped?: string | null;
};

export type CriterionStatus = "triggered" | "ok" | "skipped" | "needs_data";
export type AlertSeverity = "high" | "warn" | "info";
export type CriterionTheme = AdoptionTheme | "contract" | "potential" | "data";

// Seuils d'alerte, recalés par Arthur le 2026-12-21 sur les vrais comptes. Deux
// niveaux : high = à traiter (rouge), warn = à surveiller (orange). Une seule
// source pour le calcul (criteria dans adoption.ts), les textes de l'écran et
// les couleurs des KPI. Doc : __documentation/health-score.md §7.
export const ALERT_RULES = {
  // % des inscrits qui ont démarré. Mesuré sur les inscrits d'il y a 31 à 120
  // jours s'ils sont au moins min_cohort, sinon sur tous les inscrits d'il y a
  // plus de 30 jours, dès min_enrolled.
  activation: { high: 40, warn: 60, min_cohort: 10, min_enrolled: 5 },
  // Jours avant la 1re session, seulement si l'activation n'alerte pas déjà.
  slow_start: { warn: 45 },
  // Rythme : crédits utilisés / contrat écoulé, après min_elapsed % du contrat.
  consumption: { high: 0.5, warn: 0.8, min_elapsed: 25 },
  rating: { human: { high: 4.3, warn: 4.6 }, ai: { high: 3.8, warn: 4.2 }, min_ratings: 5 },
  rating_drop: { warn: 0.3, min_ratings: 10 },
  // Jours avant la fin du contrat.
  renewal: { high: 30, warn: 90 },
  // Crédits presque épuisés (information, hors priorité) : muet quand le contrat
  // est écoulé à skip_elapsed %, c'est alors le renouvellement qui compte.
  credits: { used: 90, projected: 110, skip_elapsed: 85 },
  paused: { warn_users: 5, warn_share: 0.2 },
} as const;

/** Un critère d'alerte : tous listés dans "See all checks", déclenchés ou non (remarque de Juliette). */
export type Criterion = {
  kind: string;
  theme: CriterionTheme;
  // Nom de la vérification dans "See all checks" ("Activation").
  check?: string;
  // Titre de l'alerte quand elle est déclenchée ("Low activation").
  label: string;
  condition: string;
  status: CriterionStatus;
  // Niveau de l'alerte : high = To handle, warn = To watch, info = signal.
  severity: AlertSeverity;
  detail?: string | null;
  // Mesure courte ("59% started (16 of 27)") et seuil de chaque niveau.
  today?: string | null;
  high_text?: string | null;
  warn_text?: string | null;
  // Quoi faire, si l'alerte est déclenchée.
  advice?: string | null;
  window_text?: string | null;
};

// Niveaux affichés sur une alerte et dans "See all checks".
export const SEVERITY_LABEL: Record<AlertSeverity, string> = { high: "To handle", warn: "To watch", info: "Good to know" };
const SEVERITY_RANK: Record<AlertSeverity, number> = { high: 0, warn: 1, info: 2 };
export function bySeverity(a: { severity: AlertSeverity }, b: { severity: AlertSeverity }): number {
  return SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity];
}

// Score Potentiel. Répartition décidée par Arthur le 2026-12-28 : relation 50,
// usage 30, notes des sessions 10, effectif 10. Une seule source pour le calcul
// (potentialOf dans adoption.ts) et les textes. Doc : health-score.md §6.
// Sans lecture des échanges avec le client, pas de score : la taille et les
// notes seules donnaient 100 à un compte dont on ne savait rien (2026-12-22).
export const POTENTIAL_RULES = {
  max: { relationship: 50, usage: 30, satisfaction: 10, headcount: 10 },
  // Critères de la lecture approfondie (relationship-read.ts), niveau 0 à 4 :
  // points = max x niveau / 4. Un frein dit par le client retire des points.
  relationship: {
    criteria: { expansion: 18, openings: 12, value: 8, momentum: 7, means: 5 },
    blocker: { soft: 5, hard: 15 },
    // Lecture provisoire (ton + ancienne expansion) tant que la fiche n'a pas
    // été relue : ton sur 20, expansion demandée 30, évoquée 15.
    quick: { tone: 20, explicit: 30, hint: 15 },
  },
  // Trois mesures. Chacune a un repli ; si le repli manque aussi, ses points
  // passent aux autres mesures de l'usage.
  usage: { consumption: 12, started: 12, depth: 6 },
  // Tous les points à `full` % des crédits utilisés, ou projetés en fin de
  // contrat. Trop peu de crédits, ou contrat à peine entamé : repli.
  consumption: { full: 90, min_credits: 10, min_elapsed: 25, early_used: 50 },
  // Repli de la consommation : nouveaux inscrits sur 90 jours, en % des
  // inscrits d'avant (tous les points à `full` %).
  new_users: { full: 20, min_base: 10 },
  // Users démarrés, sur les inscrits d'il y a plus de 30 jours. Repli :
  // onboarding terminé.
  started: { full: 80, min_enrolled: 5 },
  // Inscrits en % de l'effectif HubSpot (le plus grand des types, jamais la somme).
  headcount: { min_employees: 50, tiers: [{ under: 2, points: 10 }, { under: 10, points: 6 }, { under: 30, points: 3 }] },
  // Note pour tous les points et pour une partie. Les notes AI sont plus
  // basses que celles des sessions humaines.
  rating: { human: { full: 4.8, good: 4.5 }, ai: { full: 4.5, good: 4.2 }, points: { full: 10, good: 6 } },
} as const;

export const RELATIONSHIP_LABEL: Record<RelationshipCriterionKey, string> = {
  expansion: "Wants more than today",
  openings: "Openings outside the current scope",
  value: "Convinced of the value",
  momentum: "Drives the relationship",
  means: "Budget and decision maker",
};

// Lecture des échanges pour le Potentiel, faite au dernier refresh de la fiche.
export type PotentialRelation = {
  read?: RelationshipRead | null;
  tone: HealthTone | null;
  // Le juge a échoué au dernier refresh : pas de lecture provisoire possible.
  tone_failed?: boolean;
};

/** Détail d'un signal : un critère de la relation, avec sa preuve. */
export type PotentialPart = {
  key: string;
  label: string;
  points: number | null;
  max: number;
  detail: string;
  quote?: string | null;
  // "meeting, 8 Dec"
  source?: string | null;
};

export type PotentialSignal = {
  key: string;
  label: string;
  points: number | null;
  max: number;
  status: ComponentStatus;
  detail: string;
  // Fait court de la carte Potential de Key insights (signal mesuré seulement).
  short?: string | null;
  // Précision affichée après le détail (pourquoi les crédits ne comptent pas).
  note?: string | null;
  parts?: PotentialPart[];
  // Bloc de la répartition 50 / 30 / 10 / 10. Absent : calcul d'avant le 2026-12-28.
  block?: keyof typeof POTENTIAL_RULES.max;
};
export type PotentialLevel = "high" | "medium" | "low";
export type Potential = {
  score: number | null;
  level: PotentialLevel | null;
  signals: PotentialSignal[];
  reason?: string | null;
  // Points des signaux mesurés sur le total (100) : dit sur quoi repose le
  // score. Absents : calcul d'avant le 2026-12-22.
  measured_points?: number;
  total_points?: number;
};

export type UsageWindow = { window: WindowBounds; usage: UsageCounts | null; fetched_at: string | null };
export type RatingsWindow = { window: WindowBounds; ratings: RatingsSummary | null; fetched_at: string | null };

export type AdoptionProgram = {
  program_id: number;
  company_id: number;
  name: string | null;
  coaching_type: CoachingType;
  launched: boolean;
  is_archived: boolean;
  start_date: string | null;
  client_program_id: string | null;
  client_program_name: string | null;
  // Lien vers un ClientProgram supprimé ou fusionné : jamais perdu en silence.
  orphan_link: boolean;
  // D'où vient le lien : fixé à la main, posé par le lot du lundi (auto), retrouvé
  // à la lecture par le nom (name, cf. platform-programs.ts), ou délié à la main
  // (none). Absent : calcul d'avant ce champ.
  link_method?: "manual" | "auto" | "name" | "none" | null;
  usage: UsageCounts | null;
  fetched_at: string | null;
};

// platform_program_links.client_program_id d'un programme délié à la main.
export const NO_PROGRAM_LINK = "none";

export type ConsumptionInfo = {
  contract_start: string | null;
  contract_start_from: "hubspot" | "closedwon" | null;
  contract_end: string | null;
  contract_end_from: "hubspot" | "conversations" | "platform" | null;
  // Écart de plus de 30 jours entre la fin HubSpot et la fin plateforme.
  dates_disagree: boolean;
  elapsed_pct: number | null;
  used_pct: number | null;
  // (crédits utilisés / total) / (contrat écoulé) : 1 = au rythme.
  pace: number | null;
  // Crédits consommés sur les 28 derniers jours (diff des snapshots).
  velocity_28d: number | null;
  // % des crédits consommés à la fin du contrat au rythme actuel.
  projected_pct: number | null;
  credits_total: number | null;
  credits_used: number | null;
  credits_remaining: number | null;
  subscription_method: string | null;
  note?: string | null;
};

export type AdoptionHubspot = {
  contract_start: string | null;
  contract_end: string | null;
  employees: number | null;
  fetched_at: string;
  error?: string | null;
};

export type ClientAdoption = {
  version: 1;
  computed_at: string;
  today: string;
  companies: Array<{ company_id: number; name: string; missing_runs: number }>;
  types: { human: boolean; ai: boolean };
  // Type sur lequel se calcule le score : human si le compte a du coaching
  // humain, AI sinon.
  primary_type: CoachingType;
  usage: Partial<Record<CoachingType, Partial<Record<WindowKey, UsageWindow>>>>;
  ratings: Partial<Record<WindowKey, RatingsWindow>>;
  consumption: ConsumptionInfo | null;
  themes: Record<AdoptionTheme, ThemeScore>;
  usage_score: number | null;
  satisfaction_score: number | null;
  // Date de calcul des scores (themes, usage_score, satisfaction_score) : une
  // fois par semaine, alors que computed_at suit les chiffres de chaque nuit.
  // null = compte relié, pas encore noté. Absent : calcul d'avant ce champ.
  scores_at?: string | null;
  criteria: Criterion[];
  potential: Potential;
  programs: AdoptionProgram[];
  hubspot: AdoptionHubspot | null;
  freshness: { nightly_at: string | null; weekly_at: string | null; stale: string | null };
  data_gaps: string[];
  anomalies: string[];
};

/** Alerte ouverte (table client_alerts), état vivant : snooze, première détection. */
export type ClientAlertRow = {
  id: string;
  client_id: string;
  program_key: string;
  kind: string;
  theme: string;
  severity: AlertSeverity;
  first_seen_at: string;
  last_seen_at: string;
  resolved_at: string | null;
  snoozed_until: string | null;
  snoozed_by: string | null;
  payload: Criterion | null;
};

export const SNOOZE_OPTIONS = [
  { days: 2, label: "2 days" },
  { days: 7, label: "1 week" },
  { days: 14, label: "2 weeks" },
] as const;

/** Une alerte est "New" pendant 7 jours après sa première détection. */
export function isNewAlert(a: Pick<ClientAlertRow, "first_seen_at">, now = Date.now()): boolean {
  return now - new Date(a.first_seen_at).getTime() < 7 * 86_400_000;
}

export function isSnoozed(a: Pick<ClientAlertRow, "snoozed_until">, now = Date.now()): boolean {
  return !!a.snoozed_until && new Date(a.snoozed_until).getTime() > now;
}

export const THEME_LABEL: Record<AdoptionTheme, string> = {
  activation: "Activation",
  retention: "Retention",
  satisfaction: "Satisfaction",
};

export const THEME_QUESTION: Record<AdoptionTheme, string> = {
  activation: "Do enrolled users start?",
  retention: "Do they keep going?",
  satisfaction: "Are they happy with it?",
};

export function potentialLevel(score: number | null): PotentialLevel | null {
  if (score === null) return null;
  if (score >= 60) return "high";
  if (score >= 30) return "medium";
  return "low";
}

/** Moyenne pondérée des composantes notées (null si aucune). */
export function weightedScore(components: Array<Pick<ScoreComponent, "score" | "weight" | "status">>): number | null {
  let s = 0;
  let w = 0;
  for (const c of components) {
    if (c.status !== "scored" || c.score === null || !(c.weight > 0)) continue;
    s += c.score * c.weight;
    w += c.weight;
  }
  return w > 0 ? Math.round(s / w) : null;
}
