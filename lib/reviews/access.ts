/**
 * Règles d'accès de People : le seul endroit où elles vivent. Les pages, les
 * routes et l'admin passent toutes par ici, et le contenu non autorisé est
 * retiré côté serveur (jamais un simple masquage à l'écran).
 *
 * - Salarié : ses reviews ; le côté manager une fois les deux côtés envoyés.
 * - Manager (celui de la review, ou le manager actuel pour l'historique) : les
 *   reviews de ses reports ; le côté salarié une fois les deux côtés envoyés.
 * - Liste RH : tout ce qui est envoyé, jamais les brouillons, et l'admin de
 *   People (campagnes, personnes, questions, messages). Ses propres reviews
 *   suivent la règle salarié.
 * - Admin CoachelloHQ (users.is_admin) : AUCUN droit particulier dans People
 *   (demande d'Arthur du 2026-12-22). C'est un salarié comme les autres.
 *
 * Personne n'écrit dans le texte d'un autre : chacun remplit son côté (y
 * compris ses objectifs proposés au kick-off), on compare au 1:1, puis le
 * manager écrit le compte-rendu et la liste d'objectifs convenue, que le
 * salarié accuse en ajoutant son commentaire.
 */

import { bothSubmitted, sideStarted } from "./status";
import type { Answers, Member, Review, ReviewRole, Settings, Side } from "./types";

export interface Viewer {
  id: string;
  name: string;
  isHr: boolean;
  reportIds: string[];
}

/** users.is_admin n'est volontairement pas lu : il ne donne aucun droit dans People. */
export function buildViewer(user: { id: string; name: string | null; email: string }, settings: Settings, members: Member[]): Viewer {
  return {
    id: user.id,
    name: (user.name ?? user.email).trim(),
    isHr: settings.hrUserIds.includes(user.id),
    reportIds: members.filter((m) => m.managerId === user.id).map((m) => m.userId),
  };
}

/** Admin People (campagnes, personnes, questions, messages, avancement) : la liste RH seulement. */
export function canAdmin(v: Viewer): boolean {
  return v.isHr;
}

/**
 * La liste RH n'est modifiable que par ses membres. Vide, personne n'y a accès
 * dans l'app : la première liste se règle une fois en base (README, section People).
 */
export function canEditHrList(v: Viewer): boolean {
  return v.isHr;
}

export function currentManagerOf(members: Member[], userId: string): string | null {
  return members.find((m) => m.userId === userId)?.managerId ?? null;
}

export function roleFor(v: Viewer, r: Pick<Review, "employeeId" | "managerId">, currentManagerId: string | null): ReviewRole {
  if (r.employeeId === v.id) return "employee";
  if (r.managerId === v.id || currentManagerId === v.id) return "manager";
  if (v.isHr) return "hr";
  return "none";
}

/** Le côté `side` est-il lisible ? Brouillon = auteur seul ; l'autre côté = après envoi des deux. */
export function canReadSide(role: ReviewRole, viewerId: string, r: Review, side: Side): boolean {
  const submitted = side === "self" ? !!r.selfSubmittedAt : !!r.managerSubmittedAt;
  switch (role) {
    case "employee":
      return side === "self" || bothSubmitted(r);
    case "manager":
      return side === "manager" ? r.managerId === viewerId || submitted : bothSubmitted(r);
    case "hr":
      return submitted;
    default:
      return false;
  }
}

/** Côté que ce viewer remplit dans cette review (null : il ne remplit rien). */
export function sideOf(role: ReviewRole, viewerId: string, r: Review): Side | null {
  if (role === "employee") return "self";
  if (role === "manager" && r.managerId === viewerId) return "manager";
  return null;
}

export interface ReviewView extends Omit<Review, "selfAnswers" | "managerAnswers" | "summary" | "employeeComment"> {
  selfAnswers: Answers | null;
  managerAnswers: Answers | null;
  summary: string | null;
  employeeComment: string | null;
  selfStarted: boolean;
  managerStarted: boolean;
}

/** Copie de la review sans ce que ce viewer n'a pas le droit de lire. */
export function redactReview(r: Review, role: ReviewRole, viewerId: string): ReviewView {
  const content = role === "employee" || role === "manager" || role === "hr";
  return {
    ...r,
    selfAnswers: canReadSide(role, viewerId, r, "self") ? r.selfAnswers : null,
    managerAnswers: canReadSide(role, viewerId, r, "manager") ? r.managerAnswers : null,
    summary: content && r.completedAt ? r.summary : null,
    employeeComment: content ? r.employeeComment : null,
    selfStarted: sideStarted(r.selfAnswers),
    managerStarted: sideStarted(r.managerAnswers),
  };
}

/** Page de progression d'une personne : elle-même, son manager actuel, la liste RH. */
export function canReadPerson(v: Viewer, employeeId: string, currentManagerId: string | null): boolean {
  return v.id === employeeId || currentManagerId === v.id || v.isHr;
}

/**
 * Objectifs officiels de l'année : le manager actuel seulement. Il écrit la
 * liste convenue après le 1:1 du kick-off, puis l'ajuste en cours d'année
 * (ajout, abandon avec une raison). Le salarié ne les modifie ni ne les
 * supprime jamais : il propose les siens dans son côté du kick-off et donne
 * son statut à chaque check-in. La liste RH les lit.
 */
export function canEditObjectives(v: Viewer, currentManagerId: string | null): boolean {
  return !!currentManagerId && currentManagerId === v.id;
}
