// Création d'une campagne (liste RH) : brouillon,
// programmée (ouverte par le cron le jour J) ou ouverte tout de suite.

import { NextRequest, NextResponse } from "next/server";
import { bad, errorResponse, readJson, routeContext } from "@/lib/reviews/api";
import { createCampaign, parseCampaignInput } from "@/lib/reviews/campaigns";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const ctx = await routeContext({ admin: true });
    if (ctx instanceof NextResponse) return ctx;
    const body = await readJson(req);
    const mode = body.mode === "open" || body.mode === "schedule" ? body.mode : "draft";
    const input = parseCampaignInput(body, ctx.members);
    if (typeof input === "string") return bad(input);
    if (!input.reminderDays.length && !Array.isArray(body.reminderDays)) input.reminderDays = ctx.settings.reminderDays;
    const { campaign, summary } = await createCampaign(input, mode, ctx.viewer.id, { settings: ctx.settings, members: ctx.members }, ctx.today);
    return NextResponse.json({ ok: true, id: campaign.id, status: campaign.status, slack: summary, slackMode: ctx.settings.slackMode });
  } catch (e) {
    return errorResponse(e);
  }
}
