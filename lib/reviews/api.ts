/**
 * Aides communes aux routes app/api/reviews/ : contexte (utilisateur, réglages,
 * membres), réponses d'erreur homogènes ({ error } + statut HTTP).
 */

import { NextResponse } from "next/server";
import { CampaignError } from "./campaigns";
import { listCampaigns, listReviews } from "./store";
import { ReviewsSetupError } from "./types";
import { canAdmin, reviewsContext, type ReviewsContext } from "./views";

export async function routeContext(opts: { admin?: boolean } = {}): Promise<ReviewsContext | NextResponse> {
  try {
    const ctx = await reviewsContext();
    if (!ctx) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (opts.admin && !canAdmin(ctx.viewer)) return NextResponse.json({ error: "Only the HR list can do this." }, { status: 403 });
    return ctx;
  } catch (e) {
    return errorResponse(e);
  }
}

export function errorResponse(e: unknown): NextResponse {
  if (e instanceof ReviewsSetupError) return NextResponse.json({ error: e.message }, { status: 503 });
  if (e instanceof CampaignError) return NextResponse.json({ error: e.message }, { status: 400 });
  console.error("[reviews]", e);
  return NextResponse.json({ error: "Something went wrong. Try again in a moment." }, { status: 500 });
}

export const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

export async function readJson(req: Request): Promise<Record<string, unknown>> {
  const body = (await req.json().catch(() => null)) as unknown;
  return body && typeof body === "object" ? (body as Record<string, unknown>) : {};
}

/** Le kick-off de l'année est-il clos pour ce salarié ? (verrouille ses objectifs pour lui.) */
export async function kickoffCompleted(employeeId: string, year: number): Promise<boolean> {
  const [campaigns, reviews] = await Promise.all([listCampaigns(), listReviews({ employeeIds: [employeeId] })]);
  const kickoffs = new Set(campaigns.filter((c) => c.kind === "kickoff" && c.year === year).map((c) => c.id));
  return reviews.some((r) => kickoffs.has(r.campaignId) && !r.cancelledAt && !!r.completedAt);
}
