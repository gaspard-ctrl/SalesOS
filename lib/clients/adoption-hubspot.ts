// Lecture HubSpot pour l'usage plateforme (chaque lundi et au Refresh usage) :
// dates du contrat (début et fin du deal), effectif de l'entreprise. Sert la
// fenêtre "Contract to date", le rythme de consommation et le score Potentiel.
// Jamais bloquant : une erreur est rendue dans `error` et les signaux qui en
// dépendent sont marqués skipped.

import { hubspotFetch } from "@/lib/hubspot";
import type { AdoptionHubspot } from "./adoption-types";
import type { AccountCompany } from "./types";

type BatchReadResp = { results?: Array<{ id: string; properties?: Record<string, string | null> }> };

export type AdoptionHubspotClient = {
  hubspot_deal_id: string;
  hubspot_company_id: string | null;
  account_companies?: AccountCompany[] | null;
};

export async function loadAdoptionHubspot(client: AdoptionHubspotClient): Promise<AdoptionHubspot> {
  const out: AdoptionHubspot = { contract_start: null, contract_end: null, employees: null, fetched_at: new Date().toISOString(), error: null };
  const errors: string[] = [];

  try {
    const deal = await hubspotFetch<{ properties?: Record<string, string | null> }>(
      `/crm/v3/objects/deals/${client.hubspot_deal_id}?properties=contract_start_date,contract_end_date`,
    );
    out.contract_start = deal.properties?.contract_start_date || null;
    out.contract_end = deal.properties?.contract_end_date || null;
  } catch (e) {
    errors.push(`deal: ${e instanceof Error ? e.message : String(e)}`);
  }

  const companyIds = [
    ...new Set([client.hubspot_company_id, ...(client.account_companies ?? []).map((c) => c.id)].filter((x): x is string => !!x)),
  ];
  if (companyIds.length > 0) {
    try {
      const resp = await hubspotFetch<BatchReadResp>("/crm/v3/objects/companies/batch/read", "POST", {
        properties: ["numberofemployees"],
        inputs: companyIds.slice(0, 100).map((id) => ({ id })),
      });
      // Plusieurs sociétés (filiales) : on garde la plus grande, l'effectif du groupe.
      const sizes = (resp.results ?? [])
        .map((r) => Number(r.properties?.numberofemployees))
        .filter((n) => Number.isFinite(n) && n > 0);
      out.employees = sizes.length ? Math.max(...sizes) : null;
    } catch (e) {
      errors.push(`company: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  if (errors.length) out.error = errors.join(" · ").slice(0, 300);
  return out;
}
