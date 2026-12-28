/**
 * Contenu par défaut de People : questions de chaque type d'entretien,
 * échelles, textes des messages Slack. Tout est modifiable dans l'admin
 * (/people/admin) ; ces valeurs servent tant que rien n'a été modifié.
 * Textes en anglais (le produit est en anglais), sans tiret long.
 */

import type { MessageKey, ReviewKind, ReviewQuestion } from "./types";

export const KIND_LABELS: Record<ReviewKind, string> = {
  kickoff: "Kick-off",
  quarterly: "Check-in",
  year_end: "Year-end review",
};

export const KIND_DESCRIPTIONS: Record<ReviewKind, string> = {
  kickoff: "Start of the year: set 3 to 5 objectives and the development plan.",
  quarterly: "Quarterly check-in: a status per objective, the criteria rated from 1 to 5 stars, three open questions.",
  year_end: "End of the year: each objective rated from 1 to 5 stars, the same criteria as the check-ins, overall assessment, career wishes.",
};

/** Ce que fait le bloc objectifs, toujours en tête du formulaire. */
export const OBJECTIVES_BLOCK: Record<ReviewKind, string> = {
  kickoff: "Each side proposes its own objectives (3 to 5, each with how it will be measured). After the 1:1, the manager writes the agreed list.",
  quarterly: "Each side gives a status per objective (On track, At risk, Off track, Done) and a comment.",
  year_end: "Each side rates each objective from 1 to 5 stars and adds a comment.",
};

export const PROGRESS_SCALE = ["On track", "At risk", "Off track", "Done"] as const;
/** Note d'un objectif au bilan : de 1 à 5 étoiles, stockée en texte ("1" à "5") dans le statut. */
export const STAR_SCALE = ["1", "2", "3", "4", "5"] as const;
export const PERFORMANCE_SCALE = [
  "Below expectations",
  "Partially meets expectations",
  "Meets expectations",
  "Exceeds expectations",
] as const;

/** Échelle du bloc objectifs selon le type (le kick-off définit, il ne note pas). */
export function objectiveScale(kind: ReviewKind): readonly string[] {
  return kind === "year_end" ? STAR_SCALE : kind === "quarterly" ? PROGRESS_SCALE : [];
}

/** Statut en étoiles ("1" à "5", note du bilan) plutôt qu'un libellé de check-in. */
export function isStarStatus(status: string | null | undefined): boolean {
  return !!status && /^[1-5]$/.test(status);
}

/** Statut d'objectif en texte court : "4/5" pour une note du bilan, le libellé sinon. */
export function objectiveStatusText(status: string): string {
  return isStarStatus(status) ? `${status}/5` : status;
}

export type Tone = "ok" | "warn" | "err" | "done" | "brand" | "neutral";

export const STATUS_TONE: Record<string, Tone> = {
  "On track": "ok",
  "At risk": "warn",
  "Off track": "err",
  Done: "done",
  "1": "err",
  "2": "err",
  "3": "warn",
  "4": "ok",
  "5": "ok",
  // Anciennes valeurs du bilan (avant la note en étoiles du 2026-12-28), gardées pour l'affichage.
  Achieved: "ok",
  "Partially achieved": "warn",
  "Not achieved": "err",
};

const q = (id: string, label: string, type: ReviewQuestion["type"], audience: ReviewQuestion["audience"], required: boolean, help?: string): ReviewQuestion => ({
  id,
  label,
  type,
  audience,
  required,
  ...(help ? { help } : {}),
});

/**
 * Critères notés de 1 à 5 étoiles par les deux côtés, chacun avec un
 * commentaire facultatif (repris du prototype de Gaspard). Mêmes ids au
 * check-in et au bilan, pour suivre un critère sur l'année. "Atteinte des
 * objectifs" n'est pas repris : le bloc objectifs note déjà chaque objectif.
 */
const CRITERIA: ReviewQuestion[] = [
  q("quality", "Quality of work", "score", "both", true),
  q("collaboration", "Collaboration and team spirit", "score", "both", true),
  q("autonomy", "Autonomy and initiative", "score", "both", true),
  q("communication", "Communication", "score", "both", true),
  q("wellbeing", "Well-being and workload", "score", "both", true, "1 = overloaded or unwell, 5 = good balance"),
  q("motivation", "Motivation and engagement", "score", "both", true),
  q("growth", "Skills development", "score", "both", true),
];

export const DEFAULT_TEMPLATES: Record<ReviewKind, ReviewQuestion[]> = {
  kickoff: [
    q("k1", "What do you want to learn or develop this year?", "text", "employee", true),
    q("k2", "What support do you need from your manager or from Coachello?", "text", "employee", false),
    q("k3", "Where would you like to be in one to two years?", "text", "employee", false),
    q("k4", "Your expectations for this year: priorities, scope, ways of working", "text", "manager", true),
    q("k5", "Development plan: trainings, projects or responsibilities planned this year", "text", "manager", false),
  ],
  quarterly: [
    ...CRITERIA,
    q("q6", "Biggest achievement this quarter", "text", "both", false),
    q("q7", "Main difficulty this quarter", "text", "both", false),
    q("q8", "Support or training needed", "text", "both", false),
    q("q5", "Priorities for next quarter", "text", "manager", false),
  ],
  year_end: [
    ...CRITERIA,
    q("y1", "Your main achievements this year", "text", "employee", true),
    q("y2", "What could have gone better? What did you learn?", "text", "employee", false),
    q("y3", "Overall self-assessment", "performance", "employee", true),
    q("y4", "Career wishes and training needs for next year", "text", "employee", false),
    q("y5", "Feedback for your manager and for Coachello", "text", "employee", false),
    q("y6", "Strengths", "text", "manager", true),
    q("y7", "Areas to improve", "text", "manager", true),
    q("y8", "Overall performance", "performance", "manager", true),
    q("y9", "Development priorities for next year", "text", "manager", false),
  ],
};

export const MESSAGE_KEYS: MessageKey[] = [
  "invite_employee",
  "invite_manager",
  "reminder_employee",
  "reminder_manager",
  "ready",
  "completed",
];

export const MESSAGE_LABELS: Record<MessageKey, string> = {
  invite_employee: "Invite · employee",
  invite_manager: "Invite · manager",
  reminder_employee: "Reminder · employee",
  reminder_manager: "Reminder · manager",
  ready: "Both submitted",
  completed: "Completed",
};

/** Quand chaque message part (aide affichée dans l'admin). */
export const MESSAGE_WHEN: Record<MessageKey, string> = {
  invite_employee: "To each participant when the campaign opens.",
  invite_manager: "Once per manager when the campaign opens, with the list of their reports.",
  reminder_employee: "To a participant who has not submitted, on the reminder days.",
  reminder_manager: "Once per manager on the reminder days, followed by the list of what is missing.",
  ready: "To both people when both assessments are submitted, followed by the next step.",
  completed: "To the employee when the manager completes the review after the 1:1.",
};

export const DEFAULT_MESSAGES: Record<MessageKey, string> = {
  invite_employee:
    "Hi {first_name}, your *{campaign}* is open. Fill in your self-assessment before *{due_date}*. {manager_name} fills in their side at the same time: you'll see each other's answers once both are submitted.",
  invite_manager:
    "Hi {first_name}, the *{campaign}* is open for your team: {team}. Fill in your assessment for each person before *{due_date}*, then hold your 1:1s by *{meeting_by}*.",
  reminder_employee: "Reminder: your self-assessment for the *{campaign}* is {due_status}.",
  reminder_manager: "Reminder for the *{campaign}*:",
  ready: "Both assessments are in for the *{campaign}*.",
  completed: "{manager_name} completed your *{campaign}*. Read the summary and acknowledge it.",
};

export const MESSAGE_VARIABLES: Record<MessageKey, string[]> = {
  invite_employee: ["first_name", "campaign", "due_date", "manager_name"],
  invite_manager: ["first_name", "campaign", "team", "due_date", "meeting_by"],
  reminder_employee: ["first_name", "campaign", "due_status"],
  reminder_manager: ["first_name", "campaign"],
  ready: ["first_name", "campaign"],
  completed: ["first_name", "campaign", "manager_name"],
};

export const DEFAULT_REMINDER_DAYS = [-3, 0, 3];

export function campaignName(kind: ReviewKind, year: number, quarter: number | null): string {
  if (kind === "quarterly") return `Q${quarter ?? 1} ${year} check-in`;
  if (kind === "kickoff") return `${year} kick-off`;
  return `${year} year-end review`;
}

/** Libellé du bouton des messages Slack et de l'accueil. */
export function openLabel(kind: ReviewKind): string {
  return kind === "quarterly" ? "Open my check-in" : kind === "kickoff" ? "Open my kick-off" : "Open my review";
}

/** Nettoie une liste de questions venue de l'admin (types, ids, libellés). */
export function sanitizeQuestions(input: unknown): ReviewQuestion[] | null {
  if (!Array.isArray(input)) return null;
  const out: ReviewQuestion[] = [];
  const seen = new Set<string>();
  for (const raw of input) {
    if (!raw || typeof raw !== "object") return null;
    const r = raw as Record<string, unknown>;
    const id = typeof r.id === "string" && /^[a-z0-9_-]{1,40}$/i.test(r.id) ? r.id : null;
    const label = typeof r.label === "string" ? r.label.trim().slice(0, 300) : "";
    const type = r.type === "text" || r.type === "score" || r.type === "performance" ? r.type : null;
    const audience = r.audience === "employee" || r.audience === "manager" || r.audience === "both" ? r.audience : null;
    if (!id || !label || !type || !audience || seen.has(id)) return null;
    seen.add(id);
    const help = typeof r.help === "string" && r.help.trim() ? r.help.trim().slice(0, 300) : undefined;
    out.push({ id, label, type, audience, required: r.required === true, ...(help ? { help } : {}) });
  }
  return out;
}
