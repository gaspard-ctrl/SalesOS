import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { SNOOZE_OPTIONS } from "@/lib/clients/adoption-types";

export const dynamic = "force-dynamic";

// POST /api/clients/[id]/alerts
// Body: { alert_id, days: 2 | 7 | 14 | 0 }
//
// Snooze d'une alerte d'usage ouverte (remarque de Juliette) : elle disparaît
// des points de vigilance jusqu'à la date de reprise, reste listée dans
// l'onglet Usage avec qui l'a mise en pause. days = 0 : reprise immédiate.
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await getAuthenticatedUser();
  if (!user) return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  const { id } = await params;
  const body = (await req.json().catch(() => ({}))) as { alert_id?: unknown; days?: unknown };
  const days = Number(body.days);
  if (typeof body.alert_id !== "string" || !(days === 0 || SNOOZE_OPTIONS.some((o) => o.days === days))) {
    return NextResponse.json({ error: "alert_id and days (0, 2, 7 or 14) required" }, { status: 400 });
  }
  const now = new Date();
  const update =
    days === 0
      ? { snoozed_until: null, snoozed_by: null, snoozed_at: null }
      : { snoozed_until: new Date(now.getTime() + days * 86_400_000).toISOString(), snoozed_by: user.email, snoozed_at: now.toISOString() };
  const { data, error } = await db.from("client_alerts").update(update).eq("id", body.alert_id).eq("client_id", id).is("resolved_at", null).select("*");
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!data?.length) return NextResponse.json({ error: "Alert not found or already resolved" }, { status: 404 });
  return NextResponse.json({ ok: true, alert: data[0] });
}
