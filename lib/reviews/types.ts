/**
 * Types de People (/people, code lib/reviews) : entretiens kick-off, check-ins trimestriels,
 * bilan annuel. Voir supabase/migrations/reviews.sql pour le schéma.
 */

export type ReviewKind = "kickoff" | "quarterly" | "year_end";
export const REVIEW_KINDS: ReviewKind[] = ["kickoff", "quarterly", "year_end"];

/**
 * text = réponse libre ; score = note de 1 à 5 étoiles, avec un commentaire
 * facultatif (critères repris du prototype de Gaspard) ; performance = échelle à 4 niveaux.
 */
export type QuestionType = "text" | "score" | "performance";
export type Audience = "employee" | "manager" | "both";

export interface ReviewQuestion {
  id: string;
  label: string;
  help?: string;
  type: QuestionType;
  audience: Audience;
  required: boolean;
}

/**
 * Avis d'un côté sur un objectif. `status` dépend du type d'entretien :
 * check-in = On track / At risk / Off track / Done ; bilan = note de "1" à "5" étoiles.
 */
export interface ObjectiveAnswer {
  status?: string;
  comment?: string;
}

/** Objectif proposé par un des deux côtés au kick-off (avant la liste convenue). */
export interface ProposedObjective {
  title: string;
  measure?: string;
}

/**
 * Réponses d'un côté : statut par objectif (check-in, bilan), objectifs
 * proposés (kick-off), valeur par question, commentaire des questions notées
 * en étoiles. Chacun n'écrit que les siennes.
 */
export interface Answers {
  objectives?: Record<string, ObjectiveAnswer>;
  proposals?: ProposedObjective[];
  values?: Record<string, string | number>;
  comments?: Record<string, string>;
}

export type CampaignStatus = "draft" | "scheduled" | "open" | "closed";

export interface Campaign {
  id: string;
  kind: ReviewKind;
  year: number;
  quarter: number | null;
  name: string;
  intro: string | null;
  status: CampaignStatus;
  opensOn: string;
  dueOn: string;
  meetingBy: string;
  reminderDays: number[];
  participantIds: string[];
  /** Copie figée du modèle, posée à l'ouverture. null tant que la campagne n'est pas ouverte. */
  questions: ReviewQuestion[] | null;
  createdBy: string | null;
  createdAt: string;
  openedAt: string | null;
  closedAt: string | null;
}

export interface Review {
  id: string;
  campaignId: string;
  employeeId: string;
  managerId: string | null;
  selfAnswers: Answers;
  selfSubmittedAt: string | null;
  managerAnswers: Answers;
  managerSubmittedAt: string | null;
  meetingOn: string | null;
  summary: string | null;
  completedAt: string | null;
  employeeComment: string | null;
  acknowledgedAt: string | null;
  cancelledAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Objective {
  id: string;
  employeeId: string;
  year: number;
  title: string;
  measure: string | null;
  position: number;
  droppedAt: string | null;
  droppedReason: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Compte CoachelloHQ vu par People (users + review_members). */
export interface Member {
  userId: string;
  name: string;
  email: string;
  slackUserId: string | null;
  /** Ligne review_members présente (sinon : valeurs par défaut, pas encore réglé). */
  configured: boolean;
  managerId: string | null;
  active: boolean;
  jobTitle: string | null;
}

export type SlackMode = "off" | "test" | "on";

export type MessageKey =
  | "invite_employee"
  | "invite_manager"
  | "reminder_employee"
  | "reminder_manager"
  | "ready"
  | "completed";

export interface SettingsChange {
  at: string;
  byName: string | null;
  text: string;
}

export interface Settings {
  hrUserIds: string[];
  slackMode: SlackMode;
  messages: Partial<Record<MessageKey, string>>;
  reminderDays: number[];
  history: SettingsChange[];
  updatedAt: string | null;
}

export type Side = "self" | "manager";

export type ReviewStatus =
  | "todo"
  | "waiting_manager"
  | "waiting_employee"
  | "ready"
  | "completed"
  | "acknowledged"
  | "cancelled";

/**
 * Ce que la personne qui regarde est pour cette review :
 * employee / manager = un des deux côtés ; hr = liste RH (lit tout ce qui est
 * envoyé) ; none = rien (un admin CoachelloHQ hors liste RH compris).
 */
export type ReviewRole = "employee" | "manager" | "hr" | "none";

export class ReviewsSetupError extends Error {}
