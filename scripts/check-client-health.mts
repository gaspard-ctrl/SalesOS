/**
 * Banc de la carte Client health, en LECTURE SEULE : recharge le contexte d'une
 * ou plusieurs fiches (HubSpot, Claap), recalcule le score, puis génère la
 * phrase de synthèse et les Next actions comme le ferait un refresh. Rien n'est
 * écrit sur les fiches (seuls les tokens sont comptés dans usage_logs).
 *
 *   node --env-file=.env.local --import ./scripts/ts-hooks/register.mjs scripts/check-client-health.mts "Mistral" [--no-ai]
 */
import { db } from "@/lib/db";
import { loadClientContext } from "@/lib/clients/context";
import { computeHealth } from "@/lib/clients/health";
import { generateHealthSummary, judgeRecentTone } from "@/lib/clients/health-summary";
import { generateInsightsAI } from "@/lib/clients/insights-ai";
import { describeExchange, listClientExchanges } from "@/lib/clients/exchanges";
import { fetchHubspotDealFields } from "@/lib/clients/hubspot-fields";
import { resolveContractEnd } from "@/lib/clients/lifecycle";
import { mergedDealIdsOf } from "@/lib/clients/merge";

const args = process.argv.slice(2);
const ai = !args.includes("--no-ai");
const names = args.filter((a) => !a.startsWith("--"));
if (names.length === 0) {
  console.error("usage: check-client-health.mts <client name> [more names] [--no-ai]");
  process.exit(1);
}

for (const name of names) {
  const { data } = await db.from("clients").select("*").ilike("company_name", `%${name}%`).eq("enrichment_status", "done").limit(1);
  const row = data?.[0];
  if (!row) {
    console.log(`\n=== ${name}: no enriched client found`);
    continue;
  }
  const declined = new Set<string>(row.declined_company_ids ?? []);
  const ctx = await loadClientContext(row.hubspot_deal_id, {
    excludeRecordingIds: row.declined_claap_recording_ids?.length ? row.declined_claap_recording_ids : undefined,
    accountCompanyIds: (row.account_companies ?? []).map((c: { id: string }) => c.id).filter((id: string) => !declined.has(id)),
    extraDealIds: mergedDealIdsOf(row),
  });
  const deal = await fetchHubspotDealFields(row.hubspot_deal_id);
  const contractEndDate = deal?.contract_end_date ?? null;
  const contractEndField = row.fields_json?.planning?.fin_contrat_le;
  const kickoff = row.fields_json?.planning?.kickoff_envisage_le?.value;
  const tone = ai ? await judgeRecentTone(ctx) : null;
  const health = computeHealth(ctx, row.health?.score ?? null, {
    closedwonAt: row.closedwon_at,
    kickoffDate: typeof kickoff === "string" ? kickoff : null,
    contractEndDate,
    contractEndField,
    news: row.news,
    tone,
  });
  console.log(`\n=== ${row.company_name}`);
  console.log(`score  stored ${row.health?.score} (${row.health?.computed_at?.slice(0, 10)}) -> now ${health.score} ${health.label}${health.data_gaps?.length ? ` | gaps: ${health.data_gaps.join(", ")}` : ""}`);
  console.log(`drivers  ${health.drivers.join(" | ")}`);
  console.log("exchanges");
  for (const x of listClientExchanges(ctx).slice(0, 6)) console.log(`  ${describeExchange(x)} · ${x.title ?? ""} · ${x.content.length} chars`);
  console.log(`summary  before: ${row.health?.summary ?? "(empty)"}`);
  if (!ai) continue;
  const contractEnd = resolveContractEnd({ contractEndDate, closedwonAt: row.closedwon_at, conversationsField: contractEndField }).date;
  const summary = await generateHealthSummary(ctx, health, { contractEnd });
  console.log(`summary  after [${summary.source}]: ${summary.text}`);
  const insights = await generateInsightsAI({
    ctx,
    health,
    fields: row.fields_json ?? {},
    programs: row.programs,
    news: row.news,
    closedwonAt: row.closedwon_at,
    hubspotNextStep: deal?.hs_next_step ?? null,
    contractEndDate,
    previous: row.insights,
    userId: null,
  }).catch((e) => {
    console.log(`insights  failed: ${e instanceof Error ? e.message : e}`);
    return null;
  });
  if (!insights) continue;
  for (const a of insights.actions.filter((x) => !x.done_at)) console.log(`action  ${a.owner} ${a.due} · ${a.title} · ${a.why ?? "(no why)"}`);
  for (const w of insights.watch_points ?? []) console.log(`watch  ${w}`);
  for (const h of insights.highlights ?? []) console.log(`fact  ${h.date} ${h.text}`);
}
