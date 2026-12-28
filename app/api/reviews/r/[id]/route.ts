// Une review : brouillon de son côté (PATCH), envoi, réouverture, clôture par
// le manager, accusé de lecture (POST { action }). Chaque action vérifie le
// rôle de la personne (lib/reviews/access.ts) et l'état de la review.

import { NextRequest, NextResponse } from "next/server";
import { currentManagerOf, roleFor, sideOf } from "@/lib/reviews/access";
import { bad, errorResponse, readJson, routeContext } from "@/lib/reviews/api";
import { isIsoDay } from "@/lib/reviews/dates";
import { sendCompleted, sendReady } from "@/lib/reviews/notify";
import { bothSubmitted, missingAnswers, objectivesForCampaign, questionsForSide, sanitizeAnswers, sanitizeObjectiveList } from "@/lib/reviews/status";
import { getCampaign, getReview, insertObjective, listObjectives, updateObjective, updateReview } from "@/lib/reviews/store";
import { objectiveScale } from "@/lib/reviews/templates";
import type { Answers, Campaign, Review, Side } from "@/lib/reviews/types";
import type { ReviewsContext } from "@/lib/reviews/views";

export const dynamic = "force-dynamic";

type Loaded = { ctx: ReviewsContext; review: Review; campaign: Campaign; mySide: Side | null; role: ReturnType<typeof roleFor> };

async function load(id: string): Promise<Loaded | NextResponse> {
  const ctx = await routeContext();
  if (ctx instanceof NextResponse) return ctx;
  const review = await getReview(id);
  if (!review) return bad("Review not found.", 404);
  const role = roleFor(ctx.viewer, review, currentManagerOf(ctx.members, review.employeeId));
  if (role === "none") return bad("Review not found.", 404);
  const campaign = await getCampaign(review.campaignId);
  if (!campaign) return bad("Review not found.", 404);
  return { ctx, review, campaign, role, mySide: sideOf(role, ctx.viewer.id, review) };
}

async function cleanAnswers(campaign: Campaign, review: Review, side: Side, raw: unknown): Promise<Answers> {
  const objectives = await listObjectives({ employeeIds: [review.employeeId], year: campaign.year });
  const ids = campaign.kind === "kickoff" ? [] : objectivesForCampaign(objectives, campaign).map((o) => o.id);
  return sanitizeAnswers(raw, questionsForSide(campaign.questions ?? [], side), ids, objectiveScale(campaign.kind), campaign.kind === "kickoff");
}

/**
 * Kick-off clos : la liste convenue au 1:1 (écrite par le manager) devient la
 * liste officielle de l'année. Un objectif officiel déjà là mais retiré de la
 * liste est abandonné avec une raison, jamais supprimé.
 */
async function writeAgreedObjectives(campaign: Campaign, review: Review, raw: unknown, byId: string): Promise<string | null> {
  const list = sanitizeObjectiveList(raw, false).filter((o) => o.title.trim());
  if (!list.length) return "Write at least one agreed objective.";
  const existing = await listObjectives({ employeeIds: [review.employeeId], year: campaign.year });
  const kept = new Set<string>();
  for (const [position, o] of list.entries()) {
    const current = o.id ? existing.find((e) => e.id === o.id) : undefined;
    if (current) {
      kept.add(current.id);
      await updateObjective(current.id, { title: o.title.trim(), measure: o.measure?.trim() || null, droppedAt: null, droppedReason: null, position }, byId);
    } else {
      await insertObjective({ employeeId: review.employeeId, year: campaign.year, title: o.title.trim(), measure: o.measure?.trim() || null, position, byId });
    }
  }
  const now = new Date().toISOString();
  for (const e of existing) {
    if (!kept.has(e.id) && !e.droppedAt) await updateObjective(e.id, { droppedAt: now, droppedReason: "Not kept at the kick-off" }, byId);
  }
  return null;
}

/** Contrôles communs à l'écriture de son côté. */
function editableSide(l: Loaded, side: unknown): Side | string {
  if (side !== "self" && side !== "manager") return "Unknown side.";
  if (l.mySide !== side) return "You can only fill in your own side.";
  if (l.campaign.status !== "open") return "This campaign is not open.";
  if (l.review.cancelledAt) return "This review was cancelled.";
  if (bothSubmitted(l.review)) return "Both sides are submitted: answers can no longer change.";
  return side;
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const l = await load((await params).id);
    if (l instanceof NextResponse) return l;
    const body = await readJson(req);
    const side = editableSide(l, body.side);
    if (typeof side === "string" && side !== "self" && side !== "manager") return bad(side);
    const s = side as Side;
    if ((s === "self" ? l.review.selfSubmittedAt : l.review.managerSubmittedAt)) return bad("Already submitted. Click Edit my answers first.");
    const answers = await cleanAnswers(l.campaign, l.review, s, body.answers);
    await updateReview(l.review.id, s === "self" ? { selfAnswers: answers } : { managerAnswers: answers });
    return NextResponse.json({ ok: true, savedAt: new Date().toISOString() });
  } catch (e) {
    return errorResponse(e);
  }
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const l = await load((await params).id);
    if (l instanceof NextResponse) return l;
    const body = await readJson(req);
    const { review, campaign, ctx } = l;
    const notify = { settings: ctx.settings, members: ctx.members };

    switch (body.action) {
      case "submit": {
        const side = editableSide(l, body.side);
        if (side !== "self" && side !== "manager") return bad(side);
        const answers = body.answers !== undefined ? await cleanAnswers(campaign, review, side, body.answers) : side === "self" ? review.selfAnswers : review.managerAnswers;
        const draft: Review = side === "self" ? { ...review, selfAnswers: answers } : { ...review, managerAnswers: answers };
        const objectives = await listObjectives({ employeeIds: [review.employeeId], year: campaign.year });
        const missing = missingAnswers(campaign, draft, side, objectives);
        if (missing.length) {
          await updateReview(review.id, side === "self" ? { selfAnswers: answers } : { managerAnswers: answers });
          return NextResponse.json({ error: missing.length === 1 ? "One required answer is missing." : `${missing.length} required answers are missing.`, missing }, { status: 400 });
        }
        const now = new Date().toISOString();
        const updated = await updateReview(
          review.id,
          side === "self" ? { selfAnswers: answers, selfSubmittedAt: now } : { managerAnswers: answers, managerSubmittedAt: now },
        );
        let notified = null;
        if (bothSubmitted(updated)) notified = await sendReady(campaign, updated, notify);
        return NextResponse.json({ ok: true, ready: bothSubmitted(updated), slack: notified, slackMode: ctx.settings.slackMode });
      }

      case "edit": {
        const side = editableSide(l, body.side);
        if (side !== "self" && side !== "manager") return bad(side);
        await updateReview(review.id, side === "self" ? { selfSubmittedAt: null } : { managerSubmittedAt: null });
        return NextResponse.json({ ok: true });
      }

      case "complete":
      case "update_summary": {
        if (l.mySide !== "manager") return bad("Only the manager of this review can complete it.", 403);
        if (!bothSubmitted(review)) return bad("Both sides must be submitted first.");
        if (review.cancelledAt) return bad("This review was cancelled.");
        const summary = typeof body.summary === "string" ? body.summary.trim().slice(0, 8000) : "";
        if (!summary) return bad("Write the summary and next steps first.");
        const meetingOn = isIsoDay(body.meetingOn) ? body.meetingOn : ctx.today;
        if (body.action === "update_summary") {
          if (!review.completedAt) return bad("This review is not completed yet.");
          if (review.acknowledgedAt) return bad("The summary was acknowledged: it can no longer change.");
          await updateReview(review.id, { summary, meetingOn });
          return NextResponse.json({ ok: true });
        }
        if (review.completedAt) return bad("This review is already completed.");
        if (campaign.kind === "kickoff") {
          const problem = await writeAgreedObjectives(campaign, review, body.objectives, ctx.viewer.id);
          if (problem) return bad(problem);
        }
        const updated = await updateReview(review.id, { summary, meetingOn, completedAt: new Date().toISOString() });
        const notified = await sendCompleted(campaign, updated, notify);
        return NextResponse.json({ ok: true, slack: notified, slackMode: ctx.settings.slackMode });
      }

      case "acknowledge": {
        if (l.mySide !== "self") return bad("Only the employee can acknowledge the summary.", 403);
        if (!review.completedAt) return bad("The review is not completed yet.");
        if (review.acknowledgedAt) return bad("Already acknowledged.");
        const comment = typeof body.comment === "string" && body.comment.trim() ? body.comment.trim().slice(0, 4000) : null;
        await updateReview(review.id, { acknowledgedAt: new Date().toISOString(), employeeComment: comment });
        return NextResponse.json({ ok: true });
      }

      default:
        return bad("Unknown action.");
    }
  } catch (e) {
    return errorResponse(e);
  }
}
