import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { platformConfig } from "@/lib/platform/api";
import { loadAdoptionMode } from "@/lib/platform/mode";
import { lastManualRun, manualCooldownLeft } from "@/lib/platform/sync";
import { triggerPlatformJob } from "@/lib/platform/trigger";

export const dynamic = "force-dynamic";

// POST /api/clients/[id]/adoption/refresh  (admin)
//
// "Refresh usage" : le lot du lundi pour ce client seulement (programmes,
// fenêtres, ratings, HubSpot), ~15 appels légers à la plateforme. Une fois par
// heure et par client au plus (budget promis au dev plateforme).
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await getAuthenticatedUser();
  if (!user) return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  if (!user.is_admin) return NextResponse.json({ error: "Admins only" }, { status: 403 });
  const { id } = await params;
  if ((await loadAdoptionMode()) === "off") return NextResponse.json({ error: "Platform usage is off (setting platform_adoption)." }, { status: 409 });
  if (!platformConfig()) return NextResponse.json({ error: "PLATFORM_KPI_API_KEY is not set on the server." }, { status: 503 });
  try {
    const left = manualCooldownLeft(await lastManualRun(id));
    if (left > 0) return NextResponse.json({ error: `Usage was refreshed less than an hour ago. Try again in ${Math.ceil(left / 60_000)} min.` }, { status: 429 });
    const mode = await triggerPlatformJob(req.nextUrl.origin, { kind: "manual", clientId: id, by: user.email });
    return NextResponse.json({ ok: true, mode }, { status: 202 });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Refresh failed to start" }, { status: 500 });
  }
}
