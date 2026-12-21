import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { loadPortfolio } from "@/lib/clients/portfolio-load";
import { adoptionVisible, loadAdoptionMode } from "@/lib/platform/mode";

export const dynamic = "force-dynamic";

// GET /api/clients/list?owner=<email|all>&hubspot=1
//
// Liste les clients (closed-won) connus de CoachelloHQ, au format compact de la
// vue portefeuille (lib/clients/portfolio.ts, chargé par
// lib/clients/portfolio-load.ts, comme l'outil get_portfolio_priorities). Par
// défaut on filtre sur les clients "qui me concernent" : owner du deal OU AM/CS
// assigné lors du handover. `owner=all` pour tout voir. `hubspot=1` ajoute la
// fin de contrat lue en live (un appel batch) ; seule la vue avancée de
// /clients le demande, video-studio n'a besoin que des noms. Les montants
// viennent du sheet revenue (`billing`), jamais du deal HubSpot. Priorité et
// risque de churn calculés pour chaque compte (plan csm-metrics-adoption §11).
export async function GET(req: NextRequest) {
  const user = await getAuthenticatedUser();
  if (!user) return NextResponse.json({ error: "Not authenticated" }, { status: 401 });

  const ownerParam = req.nextUrl.searchParams.get("owner");
  const res = await loadPortfolio({
    // Email de référence : l'utilisateur connecté par défaut, ou owner=<email>.
    ownerEmail: ownerParam === "all" ? null : ownerParam || user.email || null,
    query: req.nextUrl.searchParams.get("q") ?? "",
    withHubspot: req.nextUrl.searchParams.get("hubspot") === "1",
    usageVisible: adoptionVisible(await loadAdoptionMode(), user.is_admin),
  });
  if (!res.ok) return NextResponse.json({ error: res.error }, { status: 500 });
  const { ok: _ok, ...body } = res;
  void _ok;
  return NextResponse.json(body);
}
