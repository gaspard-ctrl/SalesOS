import { db } from "@/lib/db";
import { fetchDealsContractInfo } from "./hubspot-fields";
import { loadClientLogos } from "./logos";
import { toPortfolioItem, withPriority, type ClientPortfolioItem, type PortfolioSourceRow } from "./portfolio";
import { loadLinks } from "@/lib/platform/store";
import { loadAdoptionMode } from "@/lib/platform/mode";

// Chargement de la vue portefeuille (/clients et outil agent
// get_portfolio_priorities) : une seule lecture, mêmes chiffres partout.
// Colonnes de migrations peut-être pas encore appliquées : on retire celle que
// l'erreur nomme et on relit, la liste reste lisible sans elles.

const BASE_COLUMNS =
  "id, hubspot_deal_id, hubspot_company_id, company_name, owner_email, owner_name, am_email, am_name, cs_email, cs_name, closedwon_at, billing, health, insights, enrichment_status, am_cs_notified_at, " +
  // Seul field de la fiche lu ici : la fin de contrat trouvée dans les échanges
  // (repli de Contract end quand HubSpot n'a pas de date valable).
  "contract_end_field:fields_json->planning->fin_contrat_le";
// Migration clients_next_billing.sql.
const NEXT_BILLING_COLUMNS = "next_billing_date, next_billing_set_by, next_billing_set_at";
// Migration clients_tier.sql.
const TIER_COLUMNS = "tier";
// Migration platform_adoption.sql : potentiel, programmes plateforme (usage par
// programme), note des 90 jours, fin de contrat.
const ADOPTION_COLUMNS =
  "adoption_potential:adoption->potential, adoption_programs:adoption->programs, adoption_rating:adoption->ratings->d90, adoption_primary:adoption->>primary_type, adoption_contract_end:adoption->consumption->>contract_end, " +
  "adoption_consumption:adoption->consumption, adoption_usage_score:adoption->usage_score, adoption_satisfaction_score:adoption->satisfaction_score, adoption_themes:adoption->themes, adoption_freshness:adoption->freshness, adoption_computed_at:adoption->>computed_at, adoption_open_deals:adoption->hubspot->open_deals";
// Migration clients_programs.sql (dépliant des programmes, vue Programs).
const PROGRAM_COLUMNS = "programs";

export type PortfolioLoad =
  | {
      ok: true;
      clients: ClientPortfolioItem[];
      hubspotLoaded: boolean;
      hubspotError: string | null;
      nextBillingAvailable: boolean;
      tierAvailable: boolean;
      usageVisible: boolean;
    }
  | { ok: false; error: string };

/**
 * `ownerEmail` : comptes dont cet email est owner, AM ou CS ; null = tous.
 * `withHubspot` : fin de contrat lue en live (un appel batch).
 * `usageVisible` : piliers, potentiel, alertes et liens plateforme (réglage
 * platform_adoption : shadow = admins, on = tous).
 */
export async function loadPortfolio(opts: { ownerEmail: string | null; query?: string; withHubspot: boolean; usageVisible: boolean }): Promise<PortfolioLoad> {
  // Lu en parallèle de la base ; en échec, la vue affiche des initiales.
  const logosPromise = loadClientLogos().catch(() => new Map<string, string>());
  const run = (columns: string) => {
    let query = db.from("clients").select(columns).order("closedwon_at", { ascending: false, nullsFirst: false });
    if (opts.ownerEmail) query = query.or(`owner_email.eq.${opts.ownerEmail},am_email.eq.${opts.ownerEmail},cs_email.eq.${opts.ownerEmail}`);
    return query;
  };
  let nextBillingAvailable = true;
  let tierAvailable = true;
  let adoptionAvailable = true;
  let programsAvailable = true;
  const columns = () =>
    [
      BASE_COLUMNS,
      nextBillingAvailable ? NEXT_BILLING_COLUMNS : null,
      tierAvailable ? TIER_COLUMNS : null,
      adoptionAvailable ? ADOPTION_COLUMNS : null,
      programsAvailable ? PROGRAM_COLUMNS : null,
    ]
      .filter(Boolean)
      .join(", ");
  let { data, error } = await run(columns());
  for (let i = 0; error && i < 4; i++) {
    if (programsAvailable && /programs/i.test(error.message) && !/adoption/i.test(error.message)) {
      console.warn("[clients/portfolio] programs column missing (migration clients_programs.sql applied?)");
      programsAvailable = false;
    } else if (adoptionAvailable && /adoption/i.test(error.message)) {
      console.warn("[clients/portfolio] adoption column missing (migration platform_adoption.sql applied?)");
      adoptionAvailable = false;
    } else if (nextBillingAvailable && /next_billing/i.test(error.message)) {
      console.warn("[clients/portfolio] next_billing columns missing (migration clients_next_billing.sql applied?)");
      nextBillingAvailable = false;
    } else if (tierAvailable && /tier/i.test(error.message)) {
      console.warn("[clients/portfolio] tier column missing (migration clients_tier.sql applied?)");
      tierAvailable = false;
    } else break;
    ({ data, error } = await run(columns()));
  }
  if (error) return { ok: false, error: error.message };

  const q = opts.query?.trim().toLowerCase() ?? "";
  const rows = (data ?? []) as unknown as PortfolioSourceRow[];
  const filtered = q ? rows.filter((r) => (r.company_name ?? "").toLowerCase().includes(q)) : rows;

  let hubspotError: string | null = null;
  let deals: Awaited<ReturnType<typeof fetchDealsContractInfo>> | null = null;
  if (opts.withHubspot && filtered.length > 0) {
    deals = await fetchDealsContractInfo(filtered.map((r) => r.hubspot_deal_id));
    if (!deals.ok) hubspotError = deals.error;
  }

  // Fiches reliées à la plateforme (label "Not linked"). Tables absentes : pas
  // de label plutôt qu'un "Not linked" faux partout.
  const linkedClientIds = opts.usageVisible ? await loadLinks().then((l) => new Set(l.map((x) => x.client_id))).catch(() => null) : null;
  // Alertes d'usage ouvertes et hors pause, par type : score de priorité
  // (hors potentiel) et tuiles Low activation / Under-consuming / Upsell signal.
  let openAlerts: Map<string, string[]> | null = null;
  if (opts.usageVisible && filtered.length > 0) {
    const { data: alertRows, error: alertErr } = await db
      .from("client_alerts")
      .select("client_id, kind, theme, snoozed_until")
      .is("resolved_at", null)
      .in("client_id", filtered.map((r) => r.id));
    if (!alertErr) {
      openAlerts = new Map();
      const now = Date.now();
      for (const a of (alertRows ?? []) as Array<{ client_id: string; kind: string; theme: string; snoozed_until: string | null }>) {
        if (a.snoozed_until && Date.parse(a.snoozed_until) > now) continue;
        openAlerts.set(a.client_id, [...(openAlerts.get(a.client_id) ?? []), a.kind]);
      }
    }
  }
  const [mode, logos] = await Promise.all([loadAdoptionMode(), logosPromise]);
  const clients = withPriority(
    filtered.map((r) =>
      toPortfolioItem(r, deals?.ok ? deals.deals.get(r.hubspot_deal_id) ?? null : null, { usageVisible: opts.usageVisible, linkedClientIds, openAlerts, mode, logos }),
    ),
  );
  return { ok: true, clients, hubspotLoaded: opts.withHubspot && !hubspotError, hubspotError, nextBillingAvailable, tierAvailable, usageVisible: opts.usageVisible };
}
