// Actions de l'admin sur une review d'une campagne : changer son manager,
// l'annuler ou la rétablir, relancer la personne (POST { action }).
// Réservé à la liste RH.

import { NextRequest, NextResponse } from "next/server";
import { bad, errorResponse, readJson, routeContext } from "@/lib/reviews/api";
import { remindNow, setReviewCancelled, setReviewManager } from "@/lib/reviews/campaigns";
import { getReview } from "@/lib/reviews/store";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await routeContext({ admin: true });
    if (ctx instanceof NextResponse) return ctx;
    const { id } = await params;
    const review = await getReview(id);
    if (!review) return bad("Review not found.", 404);
    const body = await readJson(req);
    const notify = { settings: ctx.settings, members: ctx.members };

    switch (body.action) {
      case "set_manager": {
        const managerId = typeof body.managerId === "string" ? body.managerId : "";
        if (!managerId) return bad("Pick a manager.");
        await setReviewManager(id, managerId, notify);
        return NextResponse.json({ ok: true });
      }
      case "cancel":
        await setReviewCancelled(id, true);
        return NextResponse.json({ ok: true });
      case "restore":
        await setReviewCancelled(id, false);
        return NextResponse.json({ ok: true });
      case "remind": {
        const summary = await remindNow(review.campaignId, notify, ctx.today, id);
        return NextResponse.json({ ok: true, slack: summary, slackMode: ctx.settings.slackMode });
      }
      default:
        return bad("Unknown action.");
    }
  } catch (e) {
    return errorResponse(e);
  }
}
