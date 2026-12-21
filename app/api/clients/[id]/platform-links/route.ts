import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { companyOptions, linkCompany, unlinkCompany } from "@/lib/platform/links";
import { MIGRATION_HINT, isMissingTable } from "@/lib/platform/store";
import { lastManualRun, manualCooldownLeft, recomputeClient } from "@/lib/platform/sync";
import { triggerPlatformJob } from "@/lib/platform/trigger";
import { platformConfig } from "@/lib/platform/api";

export const dynamic = "force-dynamic";

// /api/clients/[id]/platform-links  (admin)
//   GET    : entreprises plateforme (reliées ici, suggérées par nom, le reste)
//   POST   { company_id } : relie, recalcule, lance la collecte du client
//   DELETE { company_id } : délie (liens programme compris), recalcule

function fail(e: unknown) {
  const m = e instanceof Error ? e.message : String(e);
  return NextResponse.json({ error: isMissingTable(m) || m === MIGRATION_HINT ? MIGRATION_HINT : m }, { status: isMissingTable(m) || m === MIGRATION_HINT ? 503 : 500 });
}

async function guard() {
  const user = await getAuthenticatedUser();
  if (!user) return { error: NextResponse.json({ error: "Not authenticated" }, { status: 401 }) };
  if (!user.is_admin) return { error: NextResponse.json({ error: "Admins only" }, { status: 403 }) };
  return { user };
}

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const g = await guard();
  if (g.error) return g.error;
  const { id } = await params;
  try {
    return NextResponse.json(await companyOptions(id));
  } catch (e) {
    return fail(e);
  }
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const g = await guard();
  if (g.error) return g.error;
  const { id } = await params;
  const body = (await req.json().catch(() => ({}))) as { company_id?: unknown };
  const companyId = Number(body.company_id);
  if (!Number.isInteger(companyId)) return NextResponse.json({ error: "company_id required" }, { status: 400 });
  try {
    const res = await linkCompany(id, companyId, g.user.email);
    if (!res.ok) return NextResponse.json({ error: res.error }, { status: res.status });
    // Calcul immédiat sur le snapshot nocturne, puis le lot complet du client
    // (fenêtres, ratings, programmes) s'il n'a pas été rafraîchi depuis 1 h.
    await recomputeClient(id);
    let collecting = false;
    if (platformConfig() && manualCooldownLeft(await lastManualRun(id)) === 0) {
      await triggerPlatformJob(req.nextUrl.origin, { kind: "manual", clientId: id, by: g.user.email });
      collecting = true;
    }
    return NextResponse.json({ ok: true, collecting });
  } catch (e) {
    return fail(e);
  }
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const g = await guard();
  if (g.error) return g.error;
  const { id } = await params;
  const body = (await req.json().catch(() => ({}))) as { company_id?: unknown };
  const companyId = Number(body.company_id);
  if (!Number.isInteger(companyId)) return NextResponse.json({ error: "company_id required" }, { status: 400 });
  try {
    await unlinkCompany(id, companyId);
    await recomputeClient(id);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return fail(e);
  }
}
