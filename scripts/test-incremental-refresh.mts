// Banc du refresh incrémental (lib/clients/refresh-delta.ts, plan
// llm-cost-reduction L1) : pour une fiche, compare la lecture complète (ancien
// refresh) et la lecture incrémentale (fiche + nouveautés depuis --since) sur
// l'extraction des fields. N'écrit RIEN en base. Slack n'est pas lu (le banc
// compare HubSpot + Claap, la part qui pèse).
//
// Usage :
//   node --env-file=.env.local --no-warnings --import ./scripts/ts-hooks/register.mjs \
//     scripts/test-incremental-refresh.mts "Roquette" [--since 2026-11-30] [--run]
// Sans --run : tailles des deux prompts seulement (aucun appel IA).
// Avec --run : les deux extractions Sonnet (~0,30 $ par fiche) et les champs
// que chacune ferait changer sur la fiche actuelle. --incremental-only : la
// seule extraction incrémentale (~0,07 $), valeurs complètes. --verbose :
// valeurs complètes.

import { db } from "@/lib/db";
import { anthropicClient } from "@/lib/anthropic-client";
import { withForcedTool } from "@/lib/models/compat";
import { getModelPreference } from "@/lib/models/get-model-preference";
import { NO_EM_DASH_RULE } from "@/lib/no-em-dash";
import { loadClientContext, renderClientContextForPrompt } from "@/lib/clients/context";
import { CLIENT_EXTRACTION_MODEL, CLIENT_EXTRACTION_SYSTEM_PROMPT, CLIENT_FIELDS_TOOL, CLIENT_REFRESH_PROMPT_ADDENDUM } from "@/lib/clients/prompt";
import { parseClientFieldsFromClaude } from "@/lib/clients/parse-output";
import { mergeExtractedFields } from "@/lib/clients/merge-fields";
import { INCREMENTAL_FIELDS_ADDENDUM, buildDeltaContext, mergeIncrementalLists, renderIncrementalFieldsPrompt } from "@/lib/clients/refresh-delta";
import type { AccountCompany, ClientFields } from "@/lib/clients/types";

const args = process.argv.slice(2);
const name = args.find((a) => !a.startsWith("--") && args[args.indexOf(a) - 1] !== "--since");
const sinceArg = args.includes("--since") ? args[args.indexOf("--since") + 1] : null;
const run = args.includes("--run");
const verbose = args.includes("--verbose");
const onlyInc = args.includes("--incremental-only");
if (!name) {
  console.error('Usage: test-incremental-refresh.mts "<client name>" [--since YYYY-MM-DD] [--run]');
  process.exit(1);
}

const { data: rows } = await db.from("clients").select("*").ilike("company_name", `%${name}%`).limit(1);
const row = rows?.[0] as
  | { id: string; company_name: string; hubspot_deal_id: string; fields_json: Partial<ClientFields> | null; last_refreshed_at: string | null; declined_claap_recording_ids: string[] | null; account_companies?: AccountCompany[] | null; declined_company_ids?: string[] | null; merged_deal_ids?: string[] | null }
  | undefined;
if (!row) {
  console.error(`No client matching "${name}"`);
  process.exit(1);
}
const since = sinceArg ? `${sinceArg}T00:00:00Z` : row.last_refreshed_at ?? new Date(Date.now() - 7 * 86_400_000).toISOString();
const declinedCompanies = new Set(row.declined_company_ids ?? []);
const ctx = await loadClientContext(row.hubspot_deal_id, {
  excludeRecordingIds: row.declined_claap_recording_ids ?? undefined,
  accountCompanyIds: (row.account_companies ?? []).filter((c) => !declinedCompanies.has(c.id)).map((c) => c.id),
  extraDealIds: row.merged_deal_ids ?? undefined,
});
const delta = buildDeltaContext(ctx, since);
const fullPrompt = renderClientContextForPrompt(ctx);
const incPrompt = renderIncrementalFieldsPrompt(row.fields_json ?? {}, delta.ctx, since);
const tok = (s: string) => Math.round(s.length / 3.6);

console.log(`${row.company_name} · since ${since.slice(0, 10)}`);
console.log(`New since then: ${delta.counts.meetings} meetings, ${delta.counts.engagements} HubSpot items`);
console.log(`Full prompt: ${fullPrompt.length} chars (~${tok(fullPrompt)} tokens)`);
console.log(`Incremental prompt: ${incPrompt.length} chars (~${tok(incPrompt)} tokens), ${Math.round((1 - incPrompt.length / fullPrompt.length) * 100)}% smaller`);
if (!run) process.exit(0);

const model = await getModelPreference("clients", CLIENT_EXTRACTION_MODEL);
async function extract(prompt: string, incremental: boolean) {
  const msg = await anthropicClient({ timeout: 600_000 }).messages.create(
    withForcedTool(
      {
        model,
        max_tokens: 10000,
        system: `${CLIENT_EXTRACTION_SYSTEM_PROMPT}\n\n${CLIENT_REFRESH_PROMPT_ADDENDUM}${incremental ? `\n\n${INCREMENTAL_FIELDS_ADDENDUM}` : ""}\n\n${NO_EM_DASH_RULE}`,
        messages: [{ role: "user", content: prompt }],
        tools: [CLIENT_FIELDS_TOOL],
      },
      "client_fields",
    ),
  );
  const tb = msg.content.find((b) => b.type === "tool_use");
  const raw = tb && "input" in tb ? parseClientFieldsFromClaude(tb.input) : {};
  const parsed = incremental ? mergeIncrementalLists(row!.fields_json ?? {}, raw) : raw;
  const { changed } = mergeExtractedFields(row!.fields_json ?? {}, parsed);
  return { changed, usage: msg.usage };
}
if (onlyInc) {
  const r = await extract(incPrompt, true);
  const cost = (r.usage.input_tokens * 2 + r.usage.output_tokens * 10) / 1e6;
  console.log(`\nINCREMENTAL: ${r.changed.length} field(s) changed · ${r.usage.input_tokens} in / ${r.usage.output_tokens} out · ~$${cost.toFixed(3)}`);
  for (const c of r.changed) console.log(`  - ${c.section}.${c.key}:\n      before ${JSON.stringify(c.before)}\n      after  ${JSON.stringify(c.after)}`);
  process.exit(0);
}
const [full, inc] = await Promise.all([extract(fullPrompt, false), extract(incPrompt, true)]);
const show = (label: string, r: Awaited<ReturnType<typeof extract>>) => {
  const cost = (r.usage.input_tokens * 2 + r.usage.output_tokens * 10) / 1e6;
  console.log(`\n${label}: ${r.changed.length} field(s) changed · ${r.usage.input_tokens} in / ${r.usage.output_tokens} out · ~$${cost.toFixed(3)}`);
  const cut = (v: unknown) => (verbose ? JSON.stringify(v) : JSON.stringify(v)?.slice(0, 90));
  for (const c of r.changed) console.log(`  - ${c.section}.${c.key}:\n      before ${cut(c.before)}\n      after  ${cut(c.after)}`);
};
show("FULL", full);
show("INCREMENTAL", inc);
const fullKeys = new Set(full.changed.map((c) => `${c.section}.${c.key}`));
const incKeys = new Set(inc.changed.map((c) => `${c.section}.${c.key}`));
console.log(`\nOnly in full (rewordings or facts the delta misses): ${[...fullKeys].filter((k) => !incKeys.has(k)).join(", ") || "none"}`);
console.log(`Only in incremental: ${[...incKeys].filter((k) => !fullKeys.has(k)).join(", ") || "none"}`);
