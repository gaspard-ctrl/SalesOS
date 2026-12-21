import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { PLATFORM_DAILY_CAP, callsToday, platformConfig } from "@/lib/platform/api";
import { loadAdoptionMode } from "@/lib/platform/mode";
import { MIGRATION_HINT, isMissingTable, loadCompanies, loadLinks } from "@/lib/platform/store";
import { lastNightlyRun } from "@/lib/platform/sync";
import { triggerPlatformJob } from "@/lib/platform/trigger";
import { parisToday } from "@/lib/platform/windows";

export const dynamic = "force-dynamic";

// GET /api/platform/status  (admin)
// Tableau "Platform data" (plan §9) : réglage, clé, appels du jour vs plafond,
// derniers runs, entreprises avec de l'usage mais sans fiche reliée,
// entreprises reliées disparues de la plateforme.
//
// PATCH { company_id, excluded, reason } : exclut un compte de test (ni
// suggestion, ni collecte).
//
// POST { run: "nightly" } : lance le snapshot nocturne maintenant (mise en
// route : liste des entreprises sans attendre 03:00). Refusé si un snapshot a
// déjà réussi ou tourne aujourd'hui (2 appels lourds par jour au plus).
export async function GET() {
  const user = await getAuthenticatedUser();
  if (!user) return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  if (!user.is_admin) return NextResponse.json({ error: "Admins only" }, { status: 403 });
  const mode = await loadAdoptionMode();
  const base = { mode, key_configured: !!platformConfig(), cap: PLATFORM_DAILY_CAP };
  try {
    const [companies, links, calls, runs] = await Promise.all([
      loadCompanies(),
      loadLinks(),
      callsToday(),
      db.from("platform_runs").select("id, kind, started_at, finished_at, status, calls, errors, scope").order("started_at", { ascending: false }).limit(12),
    ]);
    const linked = new Set(links.map((l) => l.company_id));
    return NextResponse.json({
      ...base,
      calls_today: calls,
      runs: runs.data ?? [],
      companies: companies.length,
      linked: linked.size,
      unlinked_with_usage: companies
        .filter((c) => !linked.has(c.company_id) && !c.excluded && c.missing_runs < 2 && ((c.human_users ?? 0) > 0 || (c.ai_users ?? 0) > 0))
        .map((c) => ({ company_id: c.company_id, name: c.name, human_users: c.human_users, ai_users: c.ai_users }))
        .sort((a, b) => (b.human_users ?? 0) + (b.ai_users ?? 0) - ((a.human_users ?? 0) + (a.ai_users ?? 0))),
      expired_linked: companies.filter((c) => linked.has(c.company_id) && c.missing_runs >= 2).map((c) => ({ company_id: c.company_id, name: c.name, missing_since: c.missing_since })),
      setup_error: null,
    });
  } catch (e) {
    const m = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ ...base, calls_today: null, runs: [], companies: 0, linked: 0, unlinked_with_usage: [], expired_linked: [], setup_error: isMissingTable(m) || m === MIGRATION_HINT ? MIGRATION_HINT : m });
  }
}

export async function PATCH(req: NextRequest) {
  const user = await getAuthenticatedUser();
  if (!user) return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  if (!user.is_admin) return NextResponse.json({ error: "Admins only" }, { status: 403 });
  const body = (await req.json().catch(() => ({}))) as { company_id?: unknown; excluded?: unknown; reason?: unknown };
  const id = Number(body.company_id);
  if (!Number.isInteger(id) || typeof body.excluded !== "boolean") return NextResponse.json({ error: "company_id and excluded required" }, { status: 400 });
  const { error } = await db
    .from("platform_companies")
    .update({ excluded: body.excluded, excluded_reason: body.excluded ? (typeof body.reason === "string" && body.reason.trim() ? body.reason.trim() : "Test or internal account") : null })
    .eq("company_id", id);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true });
}

export async function POST(req: NextRequest) {
  const user = await getAuthenticatedUser();
  if (!user) return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  if (!user.is_admin) return NextResponse.json({ error: "Admins only" }, { status: 403 });
  const body = (await req.json().catch(() => ({}))) as { run?: unknown };
  if (body.run !== "nightly") return NextResponse.json({ error: "run: 'nightly' expected" }, { status: 400 });
  if ((await loadAdoptionMode()) === "off") return NextResponse.json({ error: "Platform usage is off (setting platform_adoption)." }, { status: 409 });
  if (!platformConfig()) return NextResponse.json({ error: "PLATFORM_KPI_API_KEY is not set on the server." }, { status: 503 });
  try {
    const last = await lastNightlyRun();
    const lastDay = last ? parisToday(new Date(last.started_at)) : null;
    if (last && lastDay === parisToday() && (last.status === "ok" || last.status === "running")) {
      return NextResponse.json({ error: last.status === "running" ? "A snapshot is already running." : "Today's snapshot already ran. The next one is tonight at 03:00." }, { status: 409 });
    }
    const mode = await triggerPlatformJob(req.nextUrl.origin, { kind: "nightly", by: user.email });
    return NextResponse.json({ ok: true, mode }, { status: 202 });
  } catch (e) {
    const m = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ error: isMissingTable(m) || m === MIGRATION_HINT ? MIGRATION_HINT : m }, { status: 500 });
  }
}
