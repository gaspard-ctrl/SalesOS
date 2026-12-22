// Essai à blanc du juge de ton + expansion (lib/clients/health-summary.ts,
// judgeRecentTone) sur de vraies fiches. N'écrit RIEN en base ; appelle l'IA
// (Sonnet) sauf si le jugement stocké est complet et que rien n'est nouveau.
//
// Usage : node --env-file=.env.local --no-warnings --import ./scripts/ts-hooks/register.mjs scripts/test-tone-expansion.mts "<nom de compte>" ["<autre>" ...]

const { db } = await import("@/lib/db");
const { loadClientContext } = await import("@/lib/clients/context");
const { judgeRecentTone } = await import("@/lib/clients/health-summary");
const { mergedDealIdsOf } = await import("@/lib/clients/merge");

for (const name of process.argv.slice(2)) {
  const { data } = await db.from("clients").select("*").ilike("company_name", `%${name}%`).limit(1);
  const row = data?.[0];
  if (!row) {
    console.log(`Introuvable : ${name}`);
    continue;
  }
  const declined = new Set<string>(row.declined_company_ids ?? []);
  const companies = ((row.account_companies ?? []) as Array<{ id: string; domain: string }>).filter((c) => !declined.has(c.id));
  const ctx = await loadClientContext(row.hubspot_deal_id, {
    excludeRecordingIds: row.declined_claap_recording_ids?.length ? row.declined_claap_recording_ids : undefined,
    accountCompanyIds: companies.map((c) => c.id),
    accountDomains: companies.map((c) => c.domain),
    extraDealIds: mergedDealIdsOf(row),
  });
  const prev = row.health?.tone ?? null;
  const res = await judgeRecentTone(ctx, null, prev);
  const x = res?.expansion;
  console.log(`\n${row.company_name} : ton ${prev?.label ?? "-"} ${prev?.score ?? ""} -> ${res?.label ?? "-"} ${res?.score ?? ""}${res === prev ? " (stocké, sans appel)" : ""}`);
  console.log(`  expansion : ${x === undefined ? "pas lue" : x === null ? "extrait introuvable, non notée" : `${x.level}${x.summary ? ` : ${x.summary}` : ""}`}`);
  if (x?.quote) console.log(`  extrait (${x.source?.kind} ${x.source?.date?.slice(0, 10)} "${x.source?.title}") : ${x.quote}`);
}
