// Essai à blanc de la lecture approfondie de la relation
// (lib/clients/relationship-read.ts) et du Potentiel qui en sort, sur de vraies
// fiches. N'écrit RIEN dans les fiches ; appelle l'IA (Sonnet), journalisée dans
// usage_logs. --cache <dossier> garde les échanges lus, pour rejouer sans
// repasser par HubSpot ni Claap (quota quotidien) : dossier hors du dépôt.
//
// Usage (tsx : lib/gmail.ts ne passe pas dans le mode strip-only de Node) :
//   npx --yes tsx --env-file=.env.local scripts/test-relationship-read.mts [--cache <dossier>] "<compte>" ["<autre>" ...]

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
const at = args.indexOf("--cache");
const cacheDir = at >= 0 ? args.splice(at, 2)[1] : null;

async function one(name: string): Promise<string> {
  const { db } = await import("@/lib/db");
  const { loadClientContext } = await import("@/lib/clients/context");
  const { readRelationship } = await import("@/lib/clients/relationship-read");
  const { potentialOf, relationOf } = await import("@/lib/clients/adoption");
  const { mergedDealIdsOf } = await import("@/lib/clients/merge");
  const { data } = await db.from("clients").select("*").ilike("company_name", `%${name}%`).limit(1);
  const row = data?.[0];
  if (!row) return `\nIntrouvable : ${name}`;
  type Ctx = Awaited<ReturnType<typeof loadClientContext>>;
  const file = cacheDir ? path.join(cacheDir, `${row.id}.json`) : null;
  let ctx: Ctx;
  if (file && existsSync(file)) ctx = JSON.parse(readFileSync(file, "utf8")) as Ctx;
  else {
    const declined = new Set<string>(row.declined_company_ids ?? []);
    const companies = ((row.account_companies ?? []) as Array<{ id: string; domain: string }>).filter((c) => !declined.has(c.id));
    ctx = await loadClientContext(row.hubspot_deal_id, {
      excludeRecordingIds: row.declined_claap_recording_ids?.length ? row.declined_claap_recording_ids : undefined,
      accountCompanyIds: companies.map((c) => c.id),
      accountDomains: companies.map((c) => c.domain),
      extraDealIds: mergedDealIdsOf(row),
    });
    if (file) writeFileSync(file, JSON.stringify(ctx));
  }
  const t0 = Date.now();
  const read = await readRelationship(ctx, null, null);
  const secs = Math.round((Date.now() - t0) / 1000);
  const again = read ? (await readRelationship(ctx, null, read)) === read : true;
  const out = [`\n## ${row.company_name} (${secs} s, ${read?.meetings.length ?? 0} meetings, ${read?.emails.length ?? 0} emails)${again ? "" : "  FAIL : relu alors que rien n'est nouveau"}`];
  if (ctx.sourceErrors) out.push(`  sources : ${JSON.stringify(ctx.sourceErrors)}`);
  if (!read) return [...out, "  aucun échange à lire"].join("\n");
  if (row.adoption) {
    const quick = potentialOf(row.adoption, { ...relationOf(row.health), read: null });
    const p = potentialOf(row.adoption, { ...relationOf(row.health), read });
    out.push(`  Potentiel ${row.adoption.potential?.score ?? "-"} (en base) -> ${quick.score ?? "-"} (provisoire) -> ${p.score ?? "-"} ${p.level ?? ""}`);
    for (const s of p.signals) out.push(`  ${s.key.padEnd(13)} ${s.points ?? "-"}/${s.max}  ${s.key === "relationship" ? "" : s.detail}`);
    for (const x of p.signals[0].parts ?? []) out.push(`     ${x.key.padEnd(10)} ${x.points ?? "-"}/${x.max}  ${x.detail}${x.quote ? `\n                      "${x.quote}" (${x.source})` : ""}`);
  } else for (const c of read.criteria) out.push(`     ${c.key.padEnd(10)} ${c.level ?? "-"}/4  ${c.reason} "${c.quote ?? ""}"`);
  out.push(`  => ${read.summary}`);
  return out.join("\n");
}

// Quatre comptes à la fois.
const queue = [...args];
await Promise.all(Array.from({ length: Math.min(4, queue.length) }, async () => {
  for (let n = queue.shift(); n; n = queue.shift()) console.log(await one(n).catch((e) => `\n${n} : ${e instanceof Error ? e.message : e}`));
}));
// logUsage écrit sans attendre.
setTimeout(() => process.exit(0), 1500);
