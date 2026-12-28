/**
 * Accès Supabase de People (code : lib/reviews). Seul module qui lit ou écrit les tables review_*
 * et reviews. Table absente = ReviewsSetupError qui nomme la migration.
 */

import { db } from "@/lib/db";
import { isMissingTable } from "@/lib/platform/store";
import { normalizeAnswers } from "./status";
import { DEFAULT_REMINDER_DAYS, DEFAULT_TEMPLATES, MESSAGE_KEYS, sanitizeQuestions } from "./templates";
import {
  REVIEW_KINDS,
  ReviewsSetupError,
  type Campaign,
  type CampaignStatus,
  type Member,
  type MessageKey,
  type Objective,
  type Review,
  type ReviewKind,
  type ReviewQuestion,
  type Settings,
  type SettingsChange,
  type SlackMode,
} from "./types";

export const MIGRATION_HINT = "The People tables are missing: apply supabase/migrations/reviews.sql in Supabase.";

type Row = Record<string, unknown>;
type DbError = { message: string } | null;

function fail(ctx: string, error: DbError): never {
  if (isMissingTable(error?.message)) throw new ReviewsSetupError(MIGRATION_HINT);
  throw new Error(`${ctx}: ${error?.message ?? "unknown error"}`);
}

const s = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
const day = (v: unknown): string => (typeof v === "string" ? v.slice(0, 10) : "");
const nowIso = () => new Date().toISOString();


// ---------- Réglages

function defaultSettings(): Settings {
  return { hrUserIds: [], slackMode: "test", messages: {}, reminderDays: [...DEFAULT_REMINDER_DAYS], history: [], updatedAt: null };
}

function toSettings(r: Row): Settings {
  const messages: Partial<Record<MessageKey, string>> = {};
  const raw = (r.messages ?? {}) as Record<string, unknown>;
  for (const k of MESSAGE_KEYS) if (typeof raw[k] === "string" && (raw[k] as string).trim()) messages[k] = raw[k] as string;
  const mode = r.slack_mode === "off" || r.slack_mode === "on" ? (r.slack_mode as SlackMode) : "test";
  return {
    hrUserIds: Array.isArray(r.hr_user_ids) ? (r.hr_user_ids as string[]) : [],
    slackMode: mode,
    messages,
    reminderDays: Array.isArray(r.reminder_days) ? (r.reminder_days as number[]).map(Number).sort((a, b) => a - b) : [...DEFAULT_REMINDER_DAYS],
    history: Array.isArray(r.history) ? (r.history as SettingsChange[]) : [],
    updatedAt: s(r.updated_at),
  };
}

export async function loadSettings(): Promise<Settings> {
  const { data, error } = await db.from("review_settings").select("*").eq("id", true).maybeSingle();
  if (error) fail("review_settings", error);
  return data ? toSettings(data) : defaultSettings();
}

export async function saveSettings(
  patch: Partial<Pick<Settings, "hrUserIds" | "slackMode" | "messages" | "reminderDays">>,
  by: { id: string; name: string | null },
  change: string | null,
): Promise<Settings> {
  const current = await loadSettings();
  const next = { ...current, ...patch };
  const history = change ? [{ at: nowIso(), byName: by.name, text: change }, ...current.history].slice(0, 50) : current.history;
  const { data, error } = await db
    .from("review_settings")
    .upsert({
      id: true,
      hr_user_ids: next.hrUserIds,
      slack_mode: next.slackMode,
      messages: next.messages,
      reminder_days: next.reminderDays,
      history,
      updated_at: nowIso(),
      updated_by: by.id,
    })
    .select("*")
    .single();
  if (error || !data) fail("review_settings", error);
  return toSettings(data);
}

// ---------- Modèles de questions

export async function loadTemplates(): Promise<{ templates: Record<ReviewKind, ReviewQuestion[]>; customized: ReviewKind[] }> {
  const { data, error } = await db.from("review_templates").select("kind, questions");
  if (error) fail("review_templates", error);
  const templates = { ...DEFAULT_TEMPLATES };
  const customized: ReviewKind[] = [];
  for (const r of data ?? []) {
    const kind = r.kind as ReviewKind;
    const qs = sanitizeQuestions(r.questions);
    if (REVIEW_KINDS.includes(kind) && qs) {
      templates[kind] = qs;
      customized.push(kind);
    }
  }
  return { templates, customized };
}

export async function saveTemplate(kind: ReviewKind, questions: ReviewQuestion[], byId: string): Promise<void> {
  const { error } = await db.from("review_templates").upsert({ kind, questions, updated_at: nowIso(), updated_by: byId });
  if (error) fail("review_templates", error);
}

export async function resetTemplate(kind: ReviewKind): Promise<void> {
  const { error } = await db.from("review_templates").delete().eq("kind", kind);
  if (error) fail("review_templates", error);
}

// ---------- Membres (comptes CoachelloHQ + réglages Reviews)

export async function loadMembers(): Promise<Member[]> {
  const [usersRes, membersRes] = await Promise.all([
    db.from("users").select("id, name, email, slack_user_id"),
    db.from("review_members").select("user_id, manager_id, active, job_title"),
  ]);
  if (usersRes.error) throw new Error(`users: ${usersRes.error.message}`);
  if (membersRes.error) fail("review_members", membersRes.error);
  const rows = new Map((membersRes.data ?? []).map((m) => [m.user_id as string, m]));
  return (usersRes.data ?? [])
    .map((u): Member => {
      const m = rows.get(u.id as string);
      return {
        userId: u.id as string,
        name: (s(u.name) ?? s(u.email) ?? "Unknown").trim(),
        email: (u.email as string) ?? "",
        slackUserId: s(u.slack_user_id),
        configured: !!m,
        managerId: m ? s(m.manager_id) : null,
        active: m ? m.active === true : false,
        jobTitle: m ? s(m.job_title) : null,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

export async function upsertMember(
  userId: string,
  patch: { managerId?: string | null; active?: boolean; jobTitle?: string | null },
): Promise<void> {
  const { data: current, error: readError } = await db.from("review_members").select("*").eq("user_id", userId).maybeSingle();
  if (readError) fail("review_members", readError);
  // Première configuration : donner un manager inscrit la personne aux campagnes.
  const active = patch.active ?? (current ? current.active === true : !!patch.managerId);
  const { error } = await db.from("review_members").upsert({
    user_id: userId,
    manager_id: patch.managerId !== undefined ? patch.managerId : (current?.manager_id ?? null),
    active,
    job_title: patch.jobTitle !== undefined ? patch.jobTitle : (current?.job_title ?? null),
    updated_at: nowIso(),
  });
  if (error) fail("review_members", error);
}

// ---------- Campagnes

function toCampaign(r: Row): Campaign {
  return {
    id: r.id as string,
    kind: r.kind as ReviewKind,
    year: Number(r.year),
    quarter: r.quarter == null ? null : Number(r.quarter),
    name: r.name as string,
    intro: s(r.intro),
    status: r.status as CampaignStatus,
    opensOn: day(r.opens_on),
    dueOn: day(r.due_on),
    meetingBy: day(r.meeting_by),
    reminderDays: Array.isArray(r.reminder_days) ? (r.reminder_days as number[]).map(Number).sort((a, b) => a - b) : [...DEFAULT_REMINDER_DAYS],
    participantIds: Array.isArray(r.participant_ids) ? (r.participant_ids as string[]) : [],
    questions: r.questions ? sanitizeQuestions(r.questions) : null,
    createdBy: s(r.created_by),
    createdAt: r.created_at as string,
    openedAt: s(r.opened_at),
    closedAt: s(r.closed_at),
  };
}

const CAMPAIGN_COLUMNS: Record<string, string> = {
  kind: "kind",
  year: "year",
  quarter: "quarter",
  name: "name",
  intro: "intro",
  status: "status",
  opensOn: "opens_on",
  dueOn: "due_on",
  meetingBy: "meeting_by",
  reminderDays: "reminder_days",
  participantIds: "participant_ids",
  questions: "questions",
  createdBy: "created_by",
  openedAt: "opened_at",
  closedAt: "closed_at",
};

function campaignRow(patch: Partial<Campaign>): Row {
  const row: Row = {};
  for (const [k, col] of Object.entries(CAMPAIGN_COLUMNS)) {
    if (k in patch) row[col] = (patch as Row)[k];
  }
  return row;
}

export async function listCampaigns(): Promise<Campaign[]> {
  const { data, error } = await db.from("review_campaigns").select("*").order("opens_on", { ascending: false });
  if (error) fail("review_campaigns", error);
  return (data ?? []).map(toCampaign);
}

export async function getCampaign(id: string): Promise<Campaign | null> {
  const { data, error } = await db.from("review_campaigns").select("*").eq("id", id).maybeSingle();
  if (error) fail("review_campaigns", error);
  return data ? toCampaign(data) : null;
}

export async function insertCampaign(c: Omit<Campaign, "id" | "createdAt" | "openedAt" | "closedAt">): Promise<Campaign> {
  const { data, error } = await db.from("review_campaigns").insert(campaignRow(c)).select("*").single();
  if (error || !data) fail("review_campaigns", error);
  return toCampaign(data);
}

export async function updateCampaign(id: string, patch: Partial<Campaign>): Promise<void> {
  const { error } = await db.from("review_campaigns").update({ ...campaignRow(patch), updated_at: nowIso() }).eq("id", id);
  if (error) fail("review_campaigns", error);
}

export async function deleteCampaign(id: string): Promise<void> {
  const { error } = await db.from("review_campaigns").delete().eq("id", id);
  if (error) fail("review_campaigns", error);
}

// ---------- Reviews

function toReview(r: Row): Review {
  return {
    id: r.id as string,
    campaignId: r.campaign_id as string,
    employeeId: r.employee_id as string,
    managerId: s(r.manager_id),
    selfAnswers: normalizeAnswers(r.self_answers),
    selfSubmittedAt: s(r.self_submitted_at),
    managerAnswers: normalizeAnswers(r.manager_answers),
    managerSubmittedAt: s(r.manager_submitted_at),
    meetingOn: r.meeting_on ? day(r.meeting_on) : null,
    summary: s(r.summary),
    completedAt: s(r.completed_at),
    employeeComment: s(r.employee_comment),
    acknowledgedAt: s(r.acknowledged_at),
    cancelledAt: s(r.cancelled_at),
    createdAt: r.created_at as string,
    updatedAt: r.updated_at as string,
  };
}

const REVIEW_COLUMNS: Record<string, string> = {
  managerId: "manager_id",
  selfAnswers: "self_answers",
  selfSubmittedAt: "self_submitted_at",
  managerAnswers: "manager_answers",
  managerSubmittedAt: "manager_submitted_at",
  meetingOn: "meeting_on",
  summary: "summary",
  completedAt: "completed_at",
  employeeComment: "employee_comment",
  acknowledgedAt: "acknowledged_at",
  cancelledAt: "cancelled_at",
};

export async function listReviews(filter: { campaignIds?: string[]; employeeIds?: string[]; managerId?: string; ids?: string[] } = {}): Promise<Review[]> {
  let q = db.from("reviews").select("*");
  if (filter.campaignIds) q = q.in("campaign_id", filter.campaignIds.length ? filter.campaignIds : ["00000000-0000-0000-0000-000000000000"]);
  if (filter.employeeIds) q = q.in("employee_id", filter.employeeIds.length ? filter.employeeIds : ["00000000-0000-0000-0000-000000000000"]);
  if (filter.ids) q = q.in("id", filter.ids.length ? filter.ids : ["00000000-0000-0000-0000-000000000000"]);
  if (filter.managerId) q = q.eq("manager_id", filter.managerId);
  const { data, error } = await q;
  if (error) fail("reviews", error);
  return (data ?? []).map(toReview);
}

export async function getReview(id: string): Promise<Review | null> {
  const { data, error } = await db.from("reviews").select("*").eq("id", id).maybeSingle();
  if (error) fail("reviews", error);
  return data ? toReview(data) : null;
}

/** Crée les reviews manquantes d'une campagne (une par salarié, idempotent). */
export async function insertReviews(rows: { campaignId: string; employeeId: string; managerId: string | null }[]): Promise<Review[]> {
  if (!rows.length) return [];
  const { data, error } = await db
    .from("reviews")
    .upsert(
      rows.map((r) => ({ campaign_id: r.campaignId, employee_id: r.employeeId, manager_id: r.managerId })),
      { onConflict: "campaign_id,employee_id", ignoreDuplicates: true },
    )
    .select("*");
  if (error) fail("reviews", error);
  return (data ?? []).map(toReview);
}

export async function updateReview(id: string, patch: Partial<Review>): Promise<Review> {
  const row: Row = { updated_at: nowIso() };
  for (const [k, col] of Object.entries(REVIEW_COLUMNS)) if (k in patch) row[col] = (patch as Row)[k];
  const { data, error } = await db.from("reviews").update(row).eq("id", id).select("*").single();
  if (error || !data) fail("reviews", error);
  return toReview(data);
}

// ---------- Objectifs

function toObjective(r: Row): Objective {
  return {
    id: r.id as string,
    employeeId: r.employee_id as string,
    year: Number(r.year),
    title: (r.title as string) ?? "",
    measure: s(r.measure),
    position: Number(r.position ?? 0),
    droppedAt: s(r.dropped_at),
    droppedReason: s(r.dropped_reason),
    createdAt: r.created_at as string,
    updatedAt: r.updated_at as string,
  };
}

export async function listObjectives(filter: { employeeIds?: string[]; year?: number; ids?: string[] }): Promise<Objective[]> {
  let q = db.from("review_objectives").select("*");
  if (filter.employeeIds) q = q.in("employee_id", filter.employeeIds.length ? filter.employeeIds : ["00000000-0000-0000-0000-000000000000"]);
  if (filter.ids) q = q.in("id", filter.ids.length ? filter.ids : ["00000000-0000-0000-0000-000000000000"]);
  if (filter.year != null) q = q.eq("year", filter.year);
  const { data, error } = await q.order("position", { ascending: true }).order("created_at", { ascending: true });
  if (error) fail("review_objectives", error);
  return (data ?? []).map(toObjective);
}

export async function insertObjective(o: { employeeId: string; year: number; title: string; measure: string | null; position: number; byId: string }): Promise<Objective> {
  const { data, error } = await db
    .from("review_objectives")
    .insert({ employee_id: o.employeeId, year: o.year, title: o.title, measure: o.measure, position: o.position, created_by: o.byId, updated_by: o.byId })
    .select("*")
    .single();
  if (error || !data) fail("review_objectives", error);
  return toObjective(data);
}

export async function updateObjective(
  id: string,
  patch: { title?: string; measure?: string | null; droppedAt?: string | null; droppedReason?: string | null; position?: number },
  byId: string,
): Promise<Objective> {
  const row: Row = { updated_at: nowIso(), updated_by: byId };
  if (patch.position !== undefined) row.position = patch.position;
  if (patch.title !== undefined) row.title = patch.title;
  if (patch.measure !== undefined) row.measure = patch.measure;
  if (patch.droppedAt !== undefined) row.dropped_at = patch.droppedAt;
  if (patch.droppedReason !== undefined) row.dropped_reason = patch.droppedReason;
  const { data, error } = await db.from("review_objectives").update(row).eq("id", id).select("*").single();
  if (error || !data) fail("review_objectives", error);
  return toObjective(data);
}

export async function deleteObjective(id: string): Promise<void> {
  const { error } = await db.from("review_objectives").delete().eq("id", id);
  if (error) fail("review_objectives", error);
}

// ---------- Journal des messages Slack

export interface NotificationRow {
  key: string;
  kind: string;
  campaignId: string | null;
  reviewId: string | null;
  recipientId: string | null;
  error: string | null;
  attempts: number;
  createdAt: string;
  sentAt: string | null;
}

export async function listNotifications(campaignId: string): Promise<NotificationRow[]> {
  const { data, error } = await db
    .from("review_notifications")
    .select("key, kind, campaign_id, review_id, recipient_id, error, attempts, created_at, sent_at")
    .eq("campaign_id", campaignId)
    .order("created_at", { ascending: false });
  if (error) fail("review_notifications", error);
  return (data ?? []).map((r) => ({
    key: r.key as string,
    kind: r.kind as string,
    campaignId: s(r.campaign_id),
    reviewId: s(r.review_id),
    recipientId: s(r.recipient_id),
    error: s(r.error),
    attempts: Number(r.attempts ?? 0),
    createdAt: r.created_at as string,
    sentAt: s(r.sent_at),
  }));
}

/**
 * Réserve une clé d'envoi. true = à envoyer (nouvelle clé, ou envoi raté à
 * retenter, 3 essais au plus). L'UPDATE conditionnel évite deux envois
 * simultanés de la même clé.
 */
export async function claimNotification(
  key: string,
  meta: { kind: string; campaignId: string | null; reviewId: string | null; recipientId: string | null },
): Promise<{ claimed: boolean; attempts: number }> {
  const { data, error } = await db
    .from("review_notifications")
    .upsert(
      { key, kind: meta.kind, campaign_id: meta.campaignId, review_id: meta.reviewId, recipient_id: meta.recipientId },
      { onConflict: "key", ignoreDuplicates: true },
    )
    .select("key");
  if (error) fail("review_notifications", error);
  if (data?.length) return { claimed: true, attempts: 0 };
  const { data: row } = await db.from("review_notifications").select("sent_at, error, attempts").eq("key", key).maybeSingle();
  if (!row || row.sent_at || !row.error || Number(row.attempts) >= 3) return { claimed: false, attempts: Number(row?.attempts ?? 0) };
  const attempts = Number(row.attempts);
  const { data: retried } = await db
    .from("review_notifications")
    .update({ error: null })
    .eq("key", key)
    .eq("attempts", attempts)
    .is("sent_at", null)
    .select("key");
  return { claimed: !!retried?.length, attempts };
}

export async function finishNotification(key: string, attempts: number, result: { ok: true; ts: string | null } | { ok: false; error: string }): Promise<void> {
  const row = result.ok
    ? { sent_at: nowIso(), slack_ts: result.ts, error: null, attempts: attempts + 1 }
    : { error: result.error.slice(0, 500), attempts: attempts + 1 };
  await db.from("review_notifications").update(row).eq("key", key);
}
