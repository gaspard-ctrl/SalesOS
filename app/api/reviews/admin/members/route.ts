// Réglage d'une personne dans People (liste RH) : participe ou non,
// manager, intitulé de poste. Le manager d'une campagne déjà ouverte ne change
// pas : il se règle review par review dans le suivi de campagne.

import { NextRequest, NextResponse } from "next/server";
import { bad, errorResponse, readJson, routeContext } from "@/lib/reviews/api";
import { upsertMember } from "@/lib/reviews/store";

export const dynamic = "force-dynamic";

export async function PATCH(req: NextRequest) {
  try {
    const ctx = await routeContext({ admin: true });
    if (ctx instanceof NextResponse) return ctx;
    const body = await readJson(req);
    const userId = typeof body.userId === "string" ? body.userId : "";
    if (!ctx.members.some((m) => m.userId === userId)) return bad("Unknown person.");

    const patch: Parameters<typeof upsertMember>[1] = {};
    if ("managerId" in body) {
      const managerId = typeof body.managerId === "string" && body.managerId ? body.managerId : null;
      if (managerId === userId) return bad("Someone cannot be their own manager.");
      if (managerId && !ctx.members.some((m) => m.userId === managerId)) return bad("Unknown manager.");
      patch.managerId = managerId;
    }
    if (typeof body.active === "boolean") patch.active = body.active;
    if ("jobTitle" in body) patch.jobTitle = typeof body.jobTitle === "string" && body.jobTitle.trim() ? body.jobTitle.trim().slice(0, 120) : null;
    if (!Object.keys(patch).length) return bad("Nothing to update.");

    await upsertMember(userId, patch);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return errorResponse(e);
  }
}
