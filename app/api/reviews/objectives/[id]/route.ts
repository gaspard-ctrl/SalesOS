// Modifier, abandonner, rétablir (PATCH) ou supprimer (DELETE) un objectif
// officiel : le manager actuel seulement, jamais le salarié. Suppression
// seulement avant la clôture du kick-off de l'année ; ensuite un objectif
// s'abandonne avec une raison et reste dans l'historique.

import { NextRequest, NextResponse } from "next/server";
import { canEditObjectives, currentManagerOf } from "@/lib/reviews/access";
import { bad, errorResponse, kickoffCompleted, readJson, routeContext } from "@/lib/reviews/api";
import { deleteObjective, listObjectives, updateObjective } from "@/lib/reviews/store";
import type { Objective } from "@/lib/reviews/types";
import type { ReviewsContext } from "@/lib/reviews/views";

export const dynamic = "force-dynamic";

async function load(id: string): Promise<{ ctx: ReviewsContext; objective: Objective; locked: boolean } | NextResponse> {
  const ctx = await routeContext();
  if (ctx instanceof NextResponse) return ctx;
  const [objective] = await listObjectives({ ids: [id] });
  if (!objective) return bad("Objective not found.", 404);
  if (!canEditObjectives(ctx.viewer, currentManagerOf(ctx.members, objective.employeeId))) {
    return bad("Only the person's manager can change their objectives.", 403);
  }
  const locked = await kickoffCompleted(objective.employeeId, objective.year);
  return { ctx, objective, locked };
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const l = await load((await params).id);
    if (l instanceof NextResponse) return l;
    const body = await readJson(req);
    const patch: Parameters<typeof updateObjective>[1] = {};
    if (typeof body.title === "string") {
      patch.title = body.title.trim().slice(0, 300);
      if (!patch.title) return bad("An objective needs a title.");
    }
    if (typeof body.measure === "string") patch.measure = body.measure.trim().slice(0, 300) || null;
    if (body.drop === true) {
      const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, 300) : "";
      if (!reason) return bad("Say why the objective is dropped.");
      patch.droppedAt = new Date().toISOString();
      patch.droppedReason = reason;
    }
    if (body.restore === true) {
      patch.droppedAt = null;
      patch.droppedReason = null;
    }
    const objective = await updateObjective(l.objective.id, patch, l.ctx.viewer.id);
    return NextResponse.json({ ok: true, objective });
  } catch (e) {
    return errorResponse(e);
  }
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const l = await load((await params).id);
    if (l instanceof NextResponse) return l;
    if (l.locked) return bad("The kick-off is completed: drop the objective instead, it stays in the history.");
    await deleteObjective(l.objective.id);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return errorResponse(e);
  }
}
