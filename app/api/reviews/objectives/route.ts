// Ajout d'un objectif officiel de l'année : le manager actuel seulement
// (lib/reviews/access.ts). Le salarié propose les siens dans son côté du
// kick-off ; il ne modifie ni ne supprime jamais la liste officielle.

import { NextRequest, NextResponse } from "next/server";
import { canEditObjectives, currentManagerOf } from "@/lib/reviews/access";
import { bad, errorResponse, readJson, routeContext } from "@/lib/reviews/api";
import { insertObjective, listObjectives } from "@/lib/reviews/store";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const ctx = await routeContext();
    if (ctx instanceof NextResponse) return ctx;
    const body = await readJson(req);
    const employeeId = typeof body.employeeId === "string" ? body.employeeId : "";
    const year = Number(body.year);
    if (!ctx.members.some((m) => m.userId === employeeId)) return bad("Unknown person.");
    if (!Number.isInteger(year) || year < 2020 || year > 2100) return bad("Invalid year.");
    if (!canEditObjectives(ctx.viewer, currentManagerOf(ctx.members, employeeId))) {
      return bad("Only the person's manager can change their objectives.", 403);
    }
    const title = typeof body.title === "string" ? body.title.trim().slice(0, 300) : "";
    if (!title) return bad("Write the objective first.");
    const measure = typeof body.measure === "string" && body.measure.trim() ? body.measure.trim().slice(0, 300) : null;
    const existing = await listObjectives({ employeeIds: [employeeId], year });
    const objective = await insertObjective({
      employeeId,
      year,
      title,
      measure,
      position: existing.reduce((max, o) => Math.max(max, o.position + 1), 0),
      byId: ctx.viewer.id,
    });
    return NextResponse.json({ ok: true, objective });
  } catch (e) {
    return errorResponse(e);
  }
}
