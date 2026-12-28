/**
 * Statut d'une review et validation des réponses. Fonctions pures, partagées
 * par les pages, les routes et le passage quotidien (rappels).
 */

import { objectiveScale, PERFORMANCE_SCALE } from "./templates";
import type { Answers, Campaign, Objective, Review, ReviewQuestion, ReviewStatus, Side } from "./types";
import type { Tone } from "./templates";

export function bothSubmitted(r: Pick<Review, "selfSubmittedAt" | "managerSubmittedAt">): boolean {
  return !!(r.selfSubmittedAt && r.managerSubmittedAt);
}

export function reviewStatus(r: Review): ReviewStatus {
  if (r.cancelledAt) return "cancelled";
  if (r.completedAt) return r.acknowledgedAt ? "acknowledged" : "completed";
  if (bothSubmitted(r)) return "ready";
  if (r.selfSubmittedAt) return "waiting_manager";
  if (r.managerSubmittedAt) return "waiting_employee";
  return "todo";
}

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/**
 * Réponses lues en base (JSONB) : garde toutes les parties connues. Ne rien
 * oublier ici : le 2026-12-28, les objectifs proposés au kick-off étaient bien
 * enregistrés mais jetés à la relecture ("No objective proposed").
 */
export function normalizeAnswers(v: unknown): Answers {
  if (!isRecord(v)) return { objectives: {}, values: {} };
  const out: Answers = {
    objectives: isRecord(v.objectives) ? (v.objectives as Answers["objectives"]) : {},
    values: isRecord(v.values) ? (v.values as Answers["values"]) : {},
  };
  if (Array.isArray(v.proposals)) {
    out.proposals = v.proposals
      .filter(isRecord)
      .map((p) => ({ title: typeof p.title === "string" ? p.title : "", ...(typeof p.measure === "string" && p.measure ? { measure: p.measure } : {}) }));
  }
  if (isRecord(v.comments)) {
    out.comments = Object.fromEntries(Object.entries(v.comments).filter((e): e is [string, string] => typeof e[1] === "string"));
  }
  return out;
}

/** Un côté a-t-il commencé à répondre (brouillon non vide) ? */
export function sideStarted(a: Answers | null | undefined): boolean {
  if (!a) return false;
  if (Object.values(a.objectives ?? {}).some((o) => !!(o.status || o.comment?.trim()))) return true;
  if ((a.proposals ?? []).some((p) => p.title?.trim() || p.measure?.trim())) return true;
  if (Object.values(a.comments ?? {}).some((c) => !!c?.trim())) return true;
  return Object.values(a.values ?? {}).some((v) => v !== "" && v != null);
}

/**
 * Libellé du statut selon qui regarde : "Waiting for you" pour celui dont on
 * attend la réponse, le prénom de l'autre sinon.
 */
export function statusLabel(
  status: ReviewStatus,
  perspective: "employee" | "manager" | "neutral",
  names: { employee: string; manager: string },
): { label: string; tone: Tone } {
  switch (status) {
    case "todo":
      return { label: "To do", tone: "neutral" };
    case "waiting_manager":
      return {
        label: perspective === "manager" ? "Waiting for you" : perspective === "employee" ? `Waiting for ${names.manager}` : "Waiting for manager",
        tone: "warn",
      };
    case "waiting_employee":
      return {
        label: perspective === "employee" ? "Waiting for you" : perspective === "manager" ? `Waiting for ${names.employee}` : "Waiting for employee",
        tone: "warn",
      };
    case "ready":
      return { label: "Ready for 1:1", tone: "brand" };
    case "completed":
      return perspective === "employee" ? { label: "To acknowledge", tone: "brand" } : { label: "Completed", tone: "ok" };
    case "acknowledged":
      return { label: "Completed", tone: "ok" };
    default:
      return { label: "Cancelled", tone: "neutral" };
  }
}

/** Objectifs encore suivis au moment où la campagne s'ouvre (un abandon plus tard ne les retire pas). */
export function objectivesForCampaign(objectives: Objective[], campaign: Pick<Campaign, "year" | "opensOn" | "kind">): Objective[] {
  return objectives
    .filter((o) => o.year === campaign.year && (!o.droppedAt || o.droppedAt.slice(0, 10) > campaign.opensOn))
    .sort((a, b) => a.position - b.position);
}

export function questionsForSide(questions: ReviewQuestion[], side: Side): ReviewQuestion[] {
  const who = side === "self" ? "employee" : "manager";
  return questions.filter((q) => q.audience === who || q.audience === "both");
}

/**
 * Ce qui manque pour envoyer un côté : "objectives" (kick-off sans objectif
 * proposé de ce côté), "objective:<id>" (statut manquant), "<questionId>"
 * (question obligatoire vide).
 */
export function missingAnswers(campaign: Campaign, review: Review, side: Side, objectives: Objective[]): string[] {
  const a = side === "self" ? review.selfAnswers : review.managerAnswers;
  const missing: string[] = [];
  if (campaign.kind === "kickoff") {
    // Chacun propose ses objectifs de son côté ; la liste convenue s'écrit après le 1:1.
    if (!(a.proposals ?? []).some((p) => p.title?.trim())) missing.push("objectives");
  } else if (objectiveScale(campaign.kind).length) {
    for (const o of objectivesForCampaign(objectives, campaign)) {
      if (!a.objectives?.[o.id]?.status) missing.push(`objective:${o.id}`);
    }
  }
  for (const q of questionsForSide(campaign.questions ?? [], side)) {
    if (!q.required) continue;
    const v = a.values?.[q.id];
    if (v == null || String(v).trim() === "") missing.push(q.id);
  }
  return missing;
}

export const MAX_PROPOSALS = 8;

/** Nettoie une liste d'objectifs (propositions d'un côté, ou liste convenue du manager). */
export function sanitizeObjectiveList(input: unknown, keepEmptyTitles: boolean): { id?: string; title: string; measure?: string }[] {
  if (!Array.isArray(input)) return [];
  const out: { id?: string; title: string; measure?: string }[] = [];
  for (const raw of input.slice(0, MAX_PROPOSALS)) {
    if (!raw || typeof raw !== "object") continue;
    const r = raw as Record<string, unknown>;
    const title = typeof r.title === "string" ? r.title.slice(0, 300) : "";
    const measure = typeof r.measure === "string" && r.measure.trim() ? r.measure.slice(0, 300) : undefined;
    if (!title.trim() && !(keepEmptyTitles && measure)) continue;
    out.push({ ...(typeof r.id === "string" && r.id ? { id: r.id } : {}), title, ...(measure ? { measure } : {}) });
  }
  return out;
}

/**
 * Nettoie des réponses envoyées par le client : seules les questions et
 * objectifs connus passent ; les propositions d'objectifs seulement au kick-off.
 */
export function sanitizeAnswers(
  input: unknown,
  questions: ReviewQuestion[],
  objectiveIds: string[],
  kindScale: readonly string[],
  allowProposals = false,
): Answers {
  const out: Answers = { objectives: {}, values: {} };
  if (!input || typeof input !== "object") return out;
  const raw = input as { objectives?: unknown; values?: unknown; proposals?: unknown; comments?: unknown };
  if (allowProposals) out.proposals = sanitizeObjectiveList(raw.proposals, true).map(({ title, measure }) => ({ title, ...(measure ? { measure } : {}) }));
  if (raw.objectives && typeof raw.objectives === "object") {
    for (const id of objectiveIds) {
      const o = (raw.objectives as Record<string, unknown>)[id];
      if (!o || typeof o !== "object") continue;
      const st = (o as Record<string, unknown>).status;
      const cm = (o as Record<string, unknown>).comment;
      const status = typeof st === "string" && kindScale.includes(st) ? st : undefined;
      const comment = typeof cm === "string" ? cm.slice(0, 4000) : undefined;
      if (status || comment) out.objectives![id] = { ...(status ? { status } : {}), ...(comment ? { comment } : {}) };
    }
  }
  if (raw.values && typeof raw.values === "object") {
    for (const q of questions) {
      const v = (raw.values as Record<string, unknown>)[q.id];
      if (v == null) continue;
      if (q.type === "text" && typeof v === "string") out.values![q.id] = v.slice(0, 8000);
      else if (q.type === "score" && typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= 5) out.values![q.id] = v;
      else if (q.type === "performance" && typeof v === "string" && (PERFORMANCE_SCALE as readonly string[]).includes(v)) out.values![q.id] = v;
    }
  }
  // Commentaire facultatif sous une question notée en étoiles.
  if (raw.comments && typeof raw.comments === "object") {
    const comments: Record<string, string> = {};
    for (const q of questions) {
      const c = (raw.comments as Record<string, unknown>)[q.id];
      if (q.type === "score" && typeof c === "string" && c.trim()) comments[q.id] = c.slice(0, 4000);
    }
    if (Object.keys(comments).length) out.comments = comments;
  }
  return out;
}
