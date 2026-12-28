/**
 * Campagnes de People : création, ouverture (questions figées, une review par
 * participant avec son manager du moment, invitations Slack), participants,
 * clôture, rappels manuels.
 */

import { isIsoDay } from "./dates";
import { sendInvites, sendReminders, type NotifyCtx, type SendSummary } from "./notify";
import {
  deleteCampaign as deleteCampaignRow,
  getCampaign,
  getReview,
  insertCampaign,
  insertReviews,
  listReviews,
  loadTemplates,
  updateCampaign,
  updateReview,
} from "./store";
import { REVIEW_KINDS, type Campaign, type Member, type ReviewKind } from "./types";

export class CampaignError extends Error {}

export interface CampaignInput {
  kind: ReviewKind;
  year: number;
  quarter: number | null;
  name: string;
  intro: string | null;
  opensOn: string;
  dueOn: string;
  meetingBy: string;
  participantIds: string[];
  reminderDays: number[];
}

/** Lit et valide le corps d'une création de campagne (erreur en anglais, affichée telle quelle). */
export function parseCampaignInput(body: unknown, members: Member[]): CampaignInput | string {
  if (!body || typeof body !== "object") return "Invalid request.";
  const b = body as Record<string, unknown>;
  const kind = REVIEW_KINDS.includes(b.kind as ReviewKind) ? (b.kind as ReviewKind) : null;
  if (!kind) return "Pick a type of review.";
  const year = Number(b.year);
  if (!Number.isInteger(year) || year < 2020 || year > 2100) return "Pick a valid year.";
  const quarter = kind === "quarterly" ? Number(b.quarter) : null;
  if (kind === "quarterly" && (!Number.isInteger(quarter) || quarter! < 1 || quarter! > 3)) return "Pick Q1, Q2 or Q3 (the year-end review replaces Q4).";
  const name = typeof b.name === "string" ? b.name.trim().slice(0, 120) : "";
  if (!name) return "Give the campaign a name.";
  const { opensOn, dueOn, meetingBy } = b as Record<string, unknown>;
  if (!isIsoDay(opensOn) || !isIsoDay(dueOn) || !isIsoDay(meetingBy)) return "Set the three dates.";
  if (dueOn < opensOn || meetingBy < dueOn) return "Dates are in the wrong order: opening, then assessments due, then 1:1s.";
  const known = new Set(members.map((m) => m.userId));
  const participantIds = Array.isArray(b.participantIds) ? [...new Set((b.participantIds as unknown[]).filter((x): x is string => typeof x === "string" && known.has(x)))] : [];
  if (!participantIds.length) return "Pick at least one participant.";
  const reminderDays = Array.isArray(b.reminderDays)
    ? [...new Set((b.reminderDays as unknown[]).map(Number).filter((n) => Number.isInteger(n) && n >= -30 && n <= 30))].sort((x, y) => x - y)
    : [];
  const intro = typeof b.intro === "string" && b.intro.trim() ? b.intro.trim().slice(0, 600) : null;
  return { kind, year, quarter, name, intro, opensOn, dueOn, meetingBy, participantIds, reminderDays };
}

/** Participants sans manager : une campagne ne s'ouvre pas tant qu'il en reste. */
export function withoutManager(participantIds: string[], members: Member[]): Member[] {
  const byId = new Map(members.map((m) => [m.userId, m]));
  return participantIds.map((id) => byId.get(id)).filter((m): m is Member => !!m && (!m.managerId || !byId.has(m.managerId)));
}

function managerError(missing: Member[]): string {
  return `No manager set for ${missing.map((m) => m.name).join(", ")}. Set it in People, or remove them from the campaign.`;
}

export async function createCampaign(
  input: CampaignInput,
  mode: "draft" | "schedule" | "open",
  byId: string,
  ctx: NotifyCtx,
  today: string,
): Promise<{ campaign: Campaign; summary: SendSummary | null }> {
  if (mode !== "draft") {
    const missing = withoutManager(input.participantIds, ctx.members);
    if (missing.length) throw new CampaignError(managerError(missing));
  }
  const openNow = mode === "open" || (mode === "schedule" && input.opensOn <= today);
  const campaign = await insertCampaign({
    ...input,
    status: mode === "draft" ? "draft" : "scheduled",
    questions: null,
    createdBy: byId,
  });
  if (!openNow) return { campaign, summary: null };
  const opened = await openCampaign(campaign.id, ctx, today);
  return { campaign: opened.campaign, summary: opened.summary };
}

export async function openCampaign(campaignId: string, ctx: NotifyCtx, today: string): Promise<{ campaign: Campaign; summary: SendSummary }> {
  const campaign = await getCampaign(campaignId);
  if (!campaign) throw new CampaignError("Campaign not found.");
  if (campaign.status !== "draft" && campaign.status !== "scheduled") throw new CampaignError("This campaign is already open or closed.");
  const missing = withoutManager(campaign.participantIds, ctx.members);
  if (missing.length) throw new CampaignError(managerError(missing));

  const { templates } = await loadTemplates();
  const managerOf = new Map(ctx.members.map((m) => [m.userId, m.managerId]));
  await insertReviews(campaign.participantIds.map((id) => ({ campaignId, employeeId: id, managerId: managerOf.get(id) ?? null })));
  const patch: Partial<Campaign> = {
    status: "open",
    questions: templates[campaign.kind],
    openedAt: new Date().toISOString(),
    opensOn: campaign.opensOn > today ? today : campaign.opensOn,
  };
  await updateCampaign(campaignId, patch);
  const opened = { ...campaign, ...patch } as Campaign;
  const reviews = await listReviews({ campaignIds: [campaignId] });
  const summary = await sendInvites(opened, reviews, ctx);
  return { campaign: opened, summary };
}

export async function closeCampaign(campaignId: string): Promise<void> {
  await updateCampaign(campaignId, { status: "closed", closedAt: new Date().toISOString() });
}

export async function deleteCampaign(campaignId: string): Promise<void> {
  await deleteCampaignRow(campaignId);
}

/** Ajoute quelqu'un : invité tout de suite si la campagne est ouverte. */
export async function addParticipant(campaignId: string, userId: string, ctx: NotifyCtx): Promise<SendSummary | null> {
  const campaign = await getCampaign(campaignId);
  if (!campaign) throw new CampaignError("Campaign not found.");
  if (campaign.status === "closed") throw new CampaignError("This campaign is closed.");
  const member = ctx.members.find((m) => m.userId === userId);
  if (!member) throw new CampaignError("Unknown person.");
  if (campaign.participantIds.includes(userId)) throw new CampaignError(`${member.name} is already in this campaign.`);
  if (campaign.status === "open" && withoutManager([userId], ctx.members).length) throw new CampaignError(managerError([member]));
  await updateCampaign(campaignId, { participantIds: [...campaign.participantIds, userId] });
  if (campaign.status !== "open") return null;
  const created = await insertReviews([{ campaignId, employeeId: userId, managerId: member.managerId }]);
  return sendInvites(campaign, created, ctx);
}

/** Retire quelqu'un d'une campagne pas encore ouverte (ouverte : on annule sa review). */
export async function removeParticipant(campaignId: string, userId: string): Promise<void> {
  const campaign = await getCampaign(campaignId);
  if (!campaign) throw new CampaignError("Campaign not found.");
  if (campaign.status === "open" || campaign.status === "closed") throw new CampaignError("The campaign is open: cancel the review instead.");
  await updateCampaign(campaignId, { participantIds: campaign.participantIds.filter((id) => id !== userId) });
}

/** Change le manager d'une review (cette campagne seulement ; le manager permanent se règle dans People). */
export async function setReviewManager(reviewId: string, managerId: string, ctx: NotifyCtx): Promise<void> {
  const review = await getReview(reviewId);
  if (!review) throw new CampaignError("Review not found.");
  if (review.completedAt) throw new CampaignError("This review is already completed.");
  if (managerId === review.employeeId) throw new CampaignError("Someone cannot be their own manager.");
  if (!ctx.members.some((m) => m.userId === managerId)) throw new CampaignError("Unknown person.");
  await updateReview(reviewId, { managerId });
  const campaign = await getCampaign(review.campaignId);
  if (campaign?.status === "open") await sendInvites(campaign, [{ ...review, managerId }], ctx);
}

export async function setReviewCancelled(reviewId: string, cancelled: boolean): Promise<void> {
  const review = await getReview(reviewId);
  if (!review) throw new CampaignError("Review not found.");
  if (review.completedAt) throw new CampaignError("This review is already completed.");
  await updateReview(reviewId, { cancelledAt: cancelled ? new Date().toISOString() : null });
}

export async function remindNow(campaignId: string, ctx: NotifyCtx, today: string, reviewId?: string): Promise<SendSummary> {
  const campaign = await getCampaign(campaignId);
  if (!campaign) throw new CampaignError("Campaign not found.");
  if (campaign.status !== "open") throw new CampaignError("Reminders only go out for an open campaign.");
  const reviews = await listReviews({ campaignIds: [campaignId] });
  return sendReminders(campaign, reviewId ? reviews.filter((r) => r.id === reviewId) : reviews, today, ctx, { manual: true });
}
