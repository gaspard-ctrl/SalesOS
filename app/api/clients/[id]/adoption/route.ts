import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { db } from "@/lib/db";
import type { ClientAdoption, ClientAlertRow } from "@/lib/clients/adoption-types";
import { platformConfig } from "@/lib/platform/api";
import { adoptionVisible, loadAdoptionMode } from "@/lib/platform/mode";
import { MIGRATION_HINT, isMissingTable, loadCompanies, loadLinks } from "@/lib/platform/store";
import { lastManualRun, manualCooldownLeft } from "@/lib/platform/sync";

export const dynamic = "force-dynamic";

// GET /api/clients/[id]/adoption
//
// Usage plateforme d'un client pour l'onglet Usage et la carte santé : le
// calcul stocké (clients.adoption, chiffres de chaque nuit, scores du lundi), les alertes ouvertes
// (état vivant : snooze, première détection), les entreprises plateforme
// reliées. Ne rappelle jamais l'API plateforme.
// Visibilité (réglage platform_adoption) : off = personne, shadow = admins, on = tous.
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await getAuthenticatedUser();
  if (!user) return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  const { id } = await params;
  const mode = await loadAdoptionMode();
  const visible = adoptionVisible(mode, user.is_admin);
  const base = { mode, visible, is_admin: user.is_admin, key_configured: !!platformConfig() };
  if (!visible) return NextResponse.json({ ...base, adoption: null, alerts: [], links: [], last_manual: null, cooldown_ms: 0, setup_error: null });

  const { data: row, error } = await db.from("clients").select("adoption").eq("id", id).maybeSingle();
  if (error) {
    const missing = /adoption/i.test(error.message);
    return NextResponse.json({ ...base, adoption: null, alerts: [], links: [], last_manual: null, cooldown_ms: 0, setup_error: missing ? MIGRATION_HINT : error.message });
  }
  if (!row) return NextResponse.json({ error: "Not found" }, { status: 404 });

  try {
    const links = await loadLinks(id);
    const companies = await loadCompanies(links.map((l) => l.company_id));
    const byId = new Map(companies.map((c) => [c.company_id, c]));
    const { data: alerts } = await db
      .from("client_alerts")
      .select("*")
      .eq("client_id", id)
      .is("resolved_at", null)
      .order("first_seen_at", { ascending: false });
    const last = await lastManualRun(id);
    return NextResponse.json({
      ...base,
      adoption: (row.adoption as ClientAdoption | null) ?? null,
      alerts: (alerts ?? []) as ClientAlertRow[],
      links: links.map((l) => {
        const c = byId.get(l.company_id);
        return {
          company_id: l.company_id,
          name: c?.name ?? `Company ${l.company_id}`,
          method: l.method,
          linked_by: l.linked_by,
          linked_at: l.linked_at,
          human_users: c?.human_users ?? null,
          ai_users: c?.ai_users ?? null,
          missing_runs: c?.missing_runs ?? 0,
        };
      }),
      last_manual: last,
      cooldown_ms: manualCooldownLeft(last),
      setup_error: null,
    });
  } catch (e) {
    const m = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ ...base, adoption: (row.adoption as ClientAdoption | null) ?? null, alerts: [], links: [], last_manual: null, cooldown_ms: 0, setup_error: isMissingTable(m) || m === MIGRATION_HINT ? MIGRATION_HINT : m });
  }
}
