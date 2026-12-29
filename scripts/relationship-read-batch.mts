/**
 * Lecture approfondie de la relation (lib/clients/relationship-read.ts, moitié
 * du Potentiel) sur toutes les fiches enrichies, avec l'IA sur l'ABONNEMENT
 * Claude (`claude -p`) au lieu de l'API facturée. Même prompt, mêmes contrôles
 * que l'app. N'écrit que clients.health.relationship_read : ni le score de
 * santé, ni le Potentiel affiché (recalculé la nuit ou au refresh par l'app).
 *
 * Usage :
 *   npx --yes tsx --env-file=.env.local scripts/relationship-read-batch.mts [--only "Acme,Globex"] [--dry] [--concurrency 4] [--backup PATH]
 *
 * Relançable : une fiche déjà lue sans échange nouveau ne refait aucun appel.
 * Garde-fous : api.anthropic.com intercepté et clé remplacée par une valeur
 * bidon ; pages de la liste Claap gardées en mémoire (quota quotidien partagé
 * avec la prod) ; source illisible = fiche pas écrite ; limite de l'abonnement
 * ou quota Claap atteint = arrêt propre (code 2).
 */
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const argv = process.argv.slice(2);
const option = (name: string) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
};
const ONLY = option("only")?.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean) ?? null;
const DRY = argv.includes("--dry");
const CONCURRENCY = Math.max(1, Number(option("concurrency")) || 4);
const BACKUP = option("backup");

const CWD = mkdtempSync(path.join(tmpdir(), "relationship-batch-"));
const CHILD_ENV = { ...process.env };
for (const k of Object.keys(CHILD_ENV)) if (/^(ANTHROPIC_|CLAUDE_CODE_|CLAUDECODE)/.test(k)) delete CHILD_ENV[k];
process.env.ANTHROPIC_API_KEY = "disabled-subscription-batch";

type Block = { type: string; text?: string };
type ApiRequest = { model: string; messages: Array<{ role: string; content: string | Block[] }>; tools: Array<{ name: string; description?: string; input_schema: unknown }> };
type CliResult = { is_error?: boolean; result?: string; structured_output?: unknown; api_error_status?: number | null };
let stopped: string | null = null;
let aiCalls = 0;

function runClaude(req: ApiRequest): Promise<unknown> {
  const tool = req.tools[0];
  const prompt = req.messages.filter((m) => m.role === "user").map((m) => (typeof m.content === "string" ? m.content : m.content.map((b) => b.text ?? "").join("\n\n"))).join("\n\n");
  const args = [
    "-p", "--model", req.model, "--system-prompt", `Return the structured output once, complete, with no text around it (${tool.description ?? tool.name}).`,
    "--output-format", "json", "--tools", "", "--no-session-persistence", "--strict-mcp-config", "--mcp-config", '{"mcpServers":{}}',
    "--setting-sources", "", "--disable-slash-commands", "--json-schema", JSON.stringify(tool.input_schema),
  ];
  return new Promise((resolve, reject) => {
    const child = spawn("claude", args, { cwd: CWD, env: CHILD_ENV, stdio: ["pipe", "pipe", "pipe"] });
    let out = "";
    let err = "";
    const timer = setTimeout(() => child.kill("SIGTERM"), 5 * 60_000);
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("error", (e) => { clearTimeout(timer); reject(e); });
    child.on("close", (code) => {
      clearTimeout(timer);
      let parsed: CliResult | null = null;
      try { parsed = JSON.parse(out) as CliResult; } catch { /* sortie non JSON */ }
      if (code === 0 && parsed && !parsed.is_error && parsed.structured_output) return resolve(parsed.structured_output);
      const detail = (parsed?.result || err || out || "no output").toString().slice(0, 300);
      if (parsed?.api_error_status === 429 || /usage limit|limit reached|hit your limit|out of .*usage|quota/i.test(detail)) stopped = `subscription limit: ${detail}`;
      reject(new Error(`claude -p, exit ${code}: ${detail}`));
    });
    child.stdin.end(prompt);
  });
}

const realFetch = globalThis.fetch;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const claapPages = new Map<string, string>();
const supabaseHost = new URL(process.env.SUPABASE_URL as string).host;
globalThis.fetch = async (input, init) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
  const method = (init?.method ?? "GET").toUpperCase();
  if (url.host === "api.anthropic.com") {
    if (stopped) return json({ type: "error", error: { type: "invalid_request_error", message: stopped } }, 400);
    const req = JSON.parse(String(init?.body)) as ApiRequest;
    try {
      const out = await runClaude(req);
      aiCalls++;
      return json({ id: "batch", type: "message", role: "assistant", model: req.model, content: [{ type: "tool_use", id: "batch", name: req.tools[0].name, input: out }], stop_reason: "end_turn", usage: { input_tokens: 0, output_tokens: 0 } });
    } catch (e) {
      return json({ type: "error", error: { type: "invalid_request_error", message: e instanceof Error ? e.message : String(e) } }, 400);
    }
  }
  // Rien n'est facturé à l'API : rien à journaliser.
  if (url.host === supabaseHost && url.pathname.endsWith("/usage_logs") && method !== "GET") return json([], 201);
  if (url.host.includes("claap")) {
    const list = url.pathname.endsWith("/recordings");
    const hit = list ? claapPages.get(url.href) : undefined;
    if (hit) return new Response(hit, { headers: { "content-type": "application/json" } });
    const res = await realFetch(input, init);
    if (res.status === 429 && /daily/i.test(await res.clone().text())) stopped = "Claap daily quota reached";
    if (list && res.ok) claapPages.set(url.href, await res.clone().text());
    return res;
  }
  return realFetch(input, init);
};

const { db } = await import("@/lib/db");
const { loadClientContext } = await import("@/lib/clients/context");
const { readRelationship } = await import("@/lib/clients/relationship-read");
const { potentialOf, relationOf } = await import("@/lib/clients/adoption");
const { mergedDealIdsOf } = await import("@/lib/clients/merge");

const { data, error } = await db.from("clients").select("*").eq("enrichment_status", "done").order("company_name");
if (error) throw new Error(error.message);
const rows = (data ?? []).filter((c) => c.health && (!ONLY || ONLY.some((n) => String(c.company_name).toLowerCase().includes(n))));
if (BACKUP) writeFileSync(BACKUP, JSON.stringify(rows.map((c) => ({ id: c.id, company_name: c.company_name, health: c.health }))));
console.log(`${rows.length} accounts${DRY ? " (dry run)" : ""}`);

type Ctx = Awaited<ReturnType<typeof loadClientContext>>;
async function load(row: (typeof rows)[number]): Promise<Ctx> {
  const declined = new Set<string>(row.declined_company_ids ?? []);
  const companies = ((row.account_companies ?? []) as Array<{ id: string; domain: string }>).filter((c) => !declined.has(c.id));
  const run = () =>
    loadClientContext(row.hubspot_deal_id, {
      excludeRecordingIds: row.declined_claap_recording_ids?.length ? row.declined_claap_recording_ids : undefined,
      accountCompanyIds: companies.map((c) => c.id),
      accountDomains: companies.map((c) => c.domain),
      extraDealIds: mergedDealIdsOf(row),
    });
  let ctx = await run();
  if (ctx.sourceErrors && !stopped) {
    await new Promise((r) => setTimeout(r, 5000));
    ctx = await run();
  }
  return ctx;
}

// Sources lues une fiche à la fois (limite par seconde de HubSpot), IA en parallèle.
let gate: Promise<unknown> = Promise.resolve();
const problems: string[] = [];
const results: Array<{ name: string; before: number | null; now: number | null; relation: string; summary: string }> = [];
let done = 0;
const queue = [...rows];
await Promise.all(
  Array.from({ length: CONCURRENCY }, async () => {
    for (let row = queue.shift(); row && !stopped; row = queue.shift()) {
      const r = row;
      const name = String(r.company_name);
      try {
        const loading = gate.then(() => load(r));
        gate = loading.catch(() => null);
        const ctx = await loading;
        if (stopped) throw new Error(stopped);
        if (ctx.sourceErrors) throw new Error(Object.values(ctx.sourceErrors).join(", "));
        const read = await readRelationship(ctx, null, r.health.relationship_read ?? null);
        if (!DRY) {
          // Santé relue juste avant : un refresh a pu passer entre-temps.
          const { data: fresh, error: e1 } = await db.from("clients").select("health").eq("id", r.id).single();
          if (e1 || !fresh?.health) throw new Error(e1?.message ?? "health missing");
          const { error: e2 } = await db.from("clients").update({ health: { ...fresh.health, relationship_read: read } }).eq("id", r.id);
          if (e2) throw new Error(e2.message);
        }
        const p = r.adoption ? potentialOf(r.adoption, { ...relationOf(r.health), read }) : null;
        const s = p?.signals[0];
        results.push({ name, before: r.adoption?.potential?.score ?? null, now: p?.score ?? null, relation: s ? `${s.points ?? "-"}/50` : read ? "read" : "no exchange", summary: read?.summary ?? "No exchange with the client in 6 months" });
        console.log(`ok ${++done}/${rows.length} ${name}: ${read ? `${read.meetings.length} meetings, ${read.emails.length} emails` : "nothing to read"}`);
      } catch (e) {
        problems.push(`${name}: ${e instanceof Error ? e.message : e}`);
        console.log(`FAILED ${name}: ${e instanceof Error ? e.message : e}`);
      }
    }
  }),
);
console.log(`\nDONE ${done}/${rows.length}, ${aiCalls} AI calls on the subscription`);
for (const r of results.sort((a, b) => (b.now ?? -1) - (a.now ?? -1))) console.log(`${r.name.slice(0, 28).padEnd(28)} ${String(r.before ?? "-").padStart(3)} -> ${String(r.now ?? "-").padStart(3)}  relation ${r.relation}  ${r.summary}`);
if (problems.length) console.log(`Problems:\n- ${problems.join("\n- ")}`);
if (stopped) console.log(`Stopped: ${stopped}`);
process.exit(stopped ? 2 : problems.length ? 1 : 0);
