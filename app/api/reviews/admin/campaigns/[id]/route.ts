// Actions sur une campagne (liste RH) : ouvrir, clôturer, relancer,
// ajouter ou retirer un participant (POST { action }), supprimer (DELETE).

import { NextRequest, NextResponse } from "next/server";
import { bad, errorResponse, readJson, routeContext } from "@/lib/reviews/api";
import { addParticipant, closeCampaign, deleteCampaign, openCampaign, remindNow, removeParticipant } from "@/lib/reviews/campaigns";
import { getCampaign } from "@/lib/reviews/store";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await routeContext({ admin: true });
    if (ctx instanceof NextResponse) return ctx;
    const { id } = await params;
    const body = await readJson(req);
    const notify = { settings: ctx.settings, members: ctx.members };
    const userId = typeof body.userId === "string" ? body.userId : "";

    switch (body.action) {
      case "open": {
        const { summary } = await openCampaign(id, notify, ctx.today);
        return NextResponse.json({ ok: true, slack: summary, slackMode: ctx.settings.slackMode });
      }
      case "close":
        await closeCampaign(id);
        return NextResponse.json({ ok: true });
      case "remind": {
        const summary = await remindNow(id, notify, ctx.today);
        return NextResponse.json({ ok: true, slack: summary, slackMode: ctx.settings.slackMode });
      }
      case "add_participant": {
        if (!userId) return bad("Pick someone.");
        const summary = await addParticipant(id, userId, notify);
        return NextResponse.json({ ok: true, slack: summary, slackMode: ctx.settings.slackMode });
      }
      case "remove_participant":
        if (!userId) return bad("Pick someone.");
        await removeParticipant(id, userId);
        return NextResponse.json({ ok: true });
      default:
        return bad("Unknown action.");
    }
  } catch (e) {
    return errorResponse(e);
  }
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await routeContext({ admin: true });
    if (ctx instanceof NextResponse) return ctx;
    const { id } = await params;
    if (!(await getCampaign(id))) return bad("Campaign not found.", 404);
    await deleteCampaign(id);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return errorResponse(e);
  }
}
