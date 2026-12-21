// Lecture HubSpot pour l'usage plateforme (chaque lundi et au Refresh usage) :
// dates du contrat (début et fin du deal), effectif de l'entreprise, deals
// d'expansion ouverts. Sert la fenêtre "Contract to date", le rythme de
// consommation et le score Potentiel. Jamais bloquant : une erreur est rendue
// dans `error` et les signaux qui en dépendent sont marqués skipped.

import { hubspotBatchAssociations, hubspotFetch } from "@/lib/hubspot";
import { PIPELINE_IDS, isClosedStage, STAGES } from "@/lib/hubspot/pipeline-model";
import type { AdoptionHubspot } from "./adoption-types";
import type { AccountCompany } from "./types";

type BatchReadResp = { results?: Array<{ id: string; properties?: Record<string, string | null> }> };

const STAGE_LABEL = new Map(STAGES.map((s) => [s.id, s.label]));
// Expansion = deal en cours dans les pipelines de vente. Le pipeline Customer
// Success contient les comptes déjà gagnés (suivi, renouvellement) : un deal
// ouvert y est le compte lui-même, pas une expansion.
const EXPANSION_PIPELINES = new Set<string>([PIPELINE_IDS.prospection, PIPELINE_IDS.sales]);

export type AdoptionHubspotClient = {
  hubspot_deal_id: string;
  hubspot_company_id: string | null;
  account_companies?: AccountCompany[] | null;
  merged_deal_ids?: string[] | null;
};

export async function loadAdoptionHubspot(client: AdoptionHubspotClient): Promise<AdoptionHubspot> {
  const out: AdoptionHubspot = { contract_start: null, contract_end: null, employees: null, open_deals: [], fetched_at: new Date().toISOString(), error: null };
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

    try {
      const assoc = await hubspotBatchAssociations("companies", "deals", companyIds);
      const own = new Set([client.hubspot_deal_id, ...(client.merged_deal_ids ?? [])]);
      const dealIds = [...new Set([...assoc.values()].flat())].filter((id) => !own.has(id));
      for (let i = 0; i < dealIds.length; i += 100) {
        const resp = await hubspotFetch<BatchReadResp>("/crm/v3/objects/deals/batch/read", "POST", {
          properties: ["dealname", "pipeline", "dealstage", "amount"],
          inputs: dealIds.slice(i, i + 100).map((id) => ({ id })),
        });
        for (const r of resp.results ?? []) {
          const p = r.properties ?? {};
          if (!p.pipeline || !EXPANSION_PIPELINES.has(p.pipeline) || isClosedStage(p.dealstage)) continue;
          const amount = Number(p.amount);
          out.open_deals.push({
            id: r.id,
            name: p.dealname || "Untitled deal",
            amount: Number.isFinite(amount) && amount > 0 ? amount : null,
            stage: p.dealstage ? STAGE_LABEL.get(p.dealstage) ?? p.dealstage : null,
          });
        }
      }
    } catch (e) {
      errors.push(`deals: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  if (errors.length) out.error = errors.join(" · ").slice(0, 300);
  return out;
}
