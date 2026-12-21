/**
 * Refresh des fiches clients en local, avec l'IA sur l'ABONNEMENT Claude
 * (`claude -p`) au lieu de l'API facturée. Pour chaque fiche enrichie : usage de
 * la plateforme d'abord si elle est reliée (comme "Refresh usage"), puis le
 * refresh normal de l'app (lib/clients/run-refresh.ts : health, nouveautés,
 * Next actions). Mêmes prompts, mêmes modèles, même écriture en base : seul
 * l'exécutant de l'IA change.
 *
 * Usage :
 *   node --env-file=.env.local --no-warnings --import ./scripts/ts-hooks/register.mjs \
 *     scripts/clients-refresh-batch.mts [--only "Opella,GRDF"] [--no-usage] [--concurrency 3] [--skip-after 2026-12-21T11:00]
 *
 *   --only         fiches précises (nom contenu), sinon toutes les enrichies
 *   --no-usage     ne collecte pas l'usage plateforme
 *   --skip-after   saute les fiches déjà rafraîchies après cette date (reprise)
 *   --backup PATH  copie JSON des fiches avant de commencer
 *   --reextract    relit le compte en entier (après une fusion), avec --only
 *   --removed IDS  meetings Claap qui viennent d'être retirés, avec --only
 *   --enrich ID    première analyse d'une fiche "Meetings to confirm" SANS
 *                  meeting trouvé (refusé sinon : la liste se valide à la main),
 *                  puis s'arrête. En échec, la fiche revient à son état d'avant.
 *
 * Garde-fous :
 *   - tout appel à api.anthropic.com est intercepté, et la clé est remplacée par
 *     une valeur bidon : rien ne peut être facturé à l'API ;
 *   - une étape IA en échec = la fiche n'est PAS écrite (le refresh, lui,
 *     l'écrirait sans le résumé ou les actions) ; elle est listée à la fin ;
 *   - limite de l'abonnement atteinte = arrêt propre (code 2), à reprendre avec
 *     --skip-after ;
 *   - usage_logs n'est pas alimenté (rien n'est facturé), aucun message Slack ;
 *   - appels plateforme séquentiels, plafond de 800 par jour (lib/platform/api.ts).
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { db } from "@/lib/db";

const argv = process.argv.slice(2);
const option = (name: string) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
};
const ONLY = option("only")?.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean) ?? null;
const WITH_USAGE = !argv.includes("--no-usage");
const CONCURRENCY = Math.max(1, Number(option("concurrency")) || 3);
const SKIP_AFTER = option("skip-after") ? new Date(option("skip-after") as string).toISOString() : null;
const BACKUP = option("backup");
const REEXTRACT = argv.includes("--reextract");
const REMOVED = option("removed")?.split(",").filter(Boolean);
if ((REEXTRACT || REMOVED) && !ONLY) throw new Error("--reextract and --removed need --only");
const CALL_TIMEOUT_MS = 10 * 60_000;

// ─── Claude via l'abonnement ───────────────────────────────────────────────

// Dossier vide : aucun CLAUDE.md ni fichier de projet à découvrir.
const CWD = mkdtempSync(path.join(tmpdir(), "clients-batch-"));
const CHILD_ENV = { ...process.env };
for (const k of Object.keys(CHILD_ENV)) if (/^(ANTHROPIC_|CLAUDE_CODE_|CLAUDECODE)/.test(k)) delete CHILD_ENV[k];
process.env.ANTHROPIC_API_KEY = "disabled-subscription-batch";

class UsageLimitError extends Error {}
const LIMIT_PATTERN = /usage limit|limit reached|hit your limit|out of .*usage|quota/i;

type TextBlock = { type: string; text?: string };
type ApiRequest = {
  model: string;
  system?: string | TextBlock[];
  messages: Array<{ role: string; content: string | TextBlock[] }>;
  tools?: Array<{ name: string; description?: string; input_schema: unknown }>;
};
type CliResult = { is_error?: boolean; result?: string; structured_output?: unknown; modelUsage?: Record<string, unknown>; api_error_status?: number | null };
const textOf = (c: string | TextBlock[] | undefined) => (typeof c === "string" ? c : (c ?? []).map((b) => b.text ?? "").join("\n"));

function runClaude(req: ApiRequest): Promise<CliResult> {
  const tool = req.tools?.[0];
  const system = [
    textOf(req.system),
    tool ? `The \`${tool.name}\` tool mentioned in the instructions is the structured output you must return (${tool.description ?? ""}). Return it once, complete, with no text around it.` : "Return only the text asked for, nothing else.",
  ].filter(Boolean).join("\n\n");
  const prompt = req.messages.filter((m) => m.role === "user").map((m) => textOf(m.content)).join("\n\n");
  const args = [
    "-p", "--model", req.model, "--system-prompt", system, "--output-format", "json", "--tools", "", "--no-session-persistence",
    "--strict-mcp-config", "--mcp-config", '{"mcpServers":{}}', "--setting-sources", "", "--disable-slash-commands",
    ...(tool ? ["--json-schema", JSON.stringify(tool.input_schema)] : []),
  ];
  return new Promise((resolve, reject) => {
    const child = spawn("claude", args, { cwd: CWD, env: CHILD_ENV, stdio: ["pipe", "pipe", "pipe"] });
    let out = "";
    let err = "";
    const timer = setTimeout(() => child.kill("SIGTERM"), CALL_TIMEOUT_MS);
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("error", (e) => { clearTimeout(timer); reject(e); });
    child.on("close", (code) => {
      clearTimeout(timer);
      let parsed: CliResult | null = null;
      try { parsed = JSON.parse(out) as CliResult; } catch { /* sortie non JSON */ }
      const ok = parsed && code === 0 && !parsed.is_error && (tool ? parsed.structured_output : parsed.result?.trim());
      if (ok) return resolve(parsed as CliResult);
      const detail = (parsed?.result || err || out || "no output").toString().slice(0, 300);
      reject(parsed?.api_error_status === 429 || LIMIT_PATTERN.test(detail) ? new UsageLimitError(detail) : new Error(`exit ${code}: ${detail}`));
    });
    child.stdin.end(prompt);
  });
}

// ─── Interception du réseau ────────────────────────────────────────────────

type Run = { name: string; steps: string[]; failed: string | null };
const current = new AsyncLocalStorage<Run>();
let paused: string | null = null;
let aiCalls = 0;
const modelsUsed = new Set<string>();
const realFetch = globalThis.fetch;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const supabaseHost = new URL(process.env.SUPABASE_URL as string).host;

globalThis.fetch = async (input, init) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
  const method = (init?.method ?? "GET").toUpperCase();
  const run = current.getStore();

  if (url.host === "api.anthropic.com") {
    const req = JSON.parse(String(init?.body)) as ApiRequest;
    const step = req.tools?.[0]?.name ?? "text";
    for (let attempt = 1; ; attempt++) {
      if (paused) break;
      try {
        const res = await runClaude(req);
        aiCalls++;
        for (const m of Object.keys(res.modelUsage ?? {})) modelsUsed.add(m);
        run?.steps.push(step);
        const content = req.tools?.[0] ? [{ type: "tool_use", id: "batch", name: step, input: res.structured_output }] : [{ type: "text", text: res.result }];
        return json({ id: "batch", type: "message", role: "assistant", model: req.model, content, stop_reason: "end_turn", usage: { input_tokens: 0, output_tokens: 0 } });
      } catch (e) {
        const detail = e instanceof Error ? e.message : String(e);
        if (e instanceof UsageLimitError) paused = detail;
        else if (attempt < 2) continue;
        if (run) run.failed = `${step}: ${detail}`;
        break;
      }
    }
    if (run && !run.failed) run.failed = `${step}: subscription limit`;
    return json({ type: "error", error: { type: "invalid_request_error", message: run?.failed ?? "claude -p failed" } }, 400);
  }
  if (url.host.endsWith("slack.com") && /chat\.|conversations\.open/.test(url.pathname)) return json({ ok: false, error: "disabled_in_batch" });
  if (url.host === supabaseHost && method !== "GET" && method !== "HEAD") {
    if (url.pathname.endsWith("/usage_logs")) return json([], 201);
    // Étape IA en échec : la fiche reste telle quelle.
    if (url.pathname.endsWith("/clients") && run?.failed) return json([]);
  }
  return realFetch(input, init);
};

// ─── Boucle ────────────────────────────────────────────────────────────────

const { runClientRefresh } = await import("@/lib/clients/run-refresh");
const { runClientRefresh: collectUsage } = await import("@/lib/platform/sync");
const { loadLinks } = await import("@/lib/platform/store");
const { callsToday } = await import("@/lib/platform/api");

const ENRICH = option("enrich");
if (ENRICH) {
  const { runClientEnrichment } = await import("@/lib/clients/run-enrichment");
  const columns = "company_name, enrichment_status, enrichment_error, confirmed_claap_recordings, meetings_confirmed_at, meetings_confirmed_by, pending_meeting_candidates";
  const { data: before, error: readErr } = await db.from("clients").select(columns).eq("id", ENRICH).single();
  if (readErr || !before) throw new Error(readErr?.message ?? "client not found");
  if (before.enrichment_status !== "awaiting_meetings") throw new Error(`${before.company_name} is ${before.enrichment_status}, not waiting for its meetings`);
  if ((before.pending_meeting_candidates as unknown[] | null)?.length) throw new Error(`${before.company_name} has meetings to confirm: do it in the app`);
  const now = new Date().toISOString();
  await db.from("clients").update({ confirmed_claap_recordings: [], meetings_confirmed_at: now, meetings_confirmed_by: "clients-refresh-batch", enrichment_status: "pending", updated_at: now }).eq("id", ENRICH);
  const run: Run = { name: before.company_name as string, steps: [], failed: null };
  const res = await current.run(run, () => runClientEnrichment(ENRICH, null));
  if (run.failed || !res.ok) {
    const { company_name: _name, pending_meeting_candidates: _pending, ...restore } = before;
    void _name;
    void _pending;
    await db.from("clients").update({ ...restore, updated_at: new Date().toISOString() }).eq("id", ENRICH);
    console.log(`FAILED ${before.company_name}: ${run.failed ?? (res.ok ? "" : res.error)} (page put back as it was)`);
    process.exit(1);
  }
  console.log(`enriched ${before.company_name}, AI [${run.steps.join(", ")}]`);
  process.exit(0);
}

type Row = { id: string; company_name: string; last_refreshed_at: string | null; health: { score?: number } | null; adoption: { freshness?: { weekly_at?: string | null } } | null };
const stamp = () => new Date().toISOString().slice(11, 19);

const { data, error } = await db.from("clients").select("*").order("company_name");
if (error) throw new Error(error.message);
if (BACKUP) {
  writeFileSync(BACKUP, JSON.stringify(data));
  console.log(`${stamp()} backup of ${data.length} client pages: ${BACKUP}`);
}
const linked = new Set((await loadLinks()).map((l) => l.client_id));
const todo = (data as Array<Row & { enrichment_status: string }>)
  .filter((c) => c.enrichment_status === "done")
  .filter((c) => !ONLY || ONLY.some((n) => c.company_name.toLowerCase().includes(n)))
  .filter((c) => !SKIP_AFTER || !c.last_refreshed_at || new Date(c.last_refreshed_at).toISOString() < SKIP_AFTER);
const today = new Date().toISOString().slice(0, 10);
const needsUsage = (c: Row) => WITH_USAGE && linked.has(c.id) && c.adoption?.freshness?.weekly_at?.slice(0, 10) !== today;
console.log(`${stamp()} ${todo.length} pages to refresh, ${todo.filter(needsUsage).length} with usage to collect first (concurrency ${CONCURRENCY})`);

// File : les fiches sans usage à lire partent tout de suite, les autres dès que
// leur usage est collecté (une à la fois, engagement pris avec la plateforme).
const queue: Row[] = todo.filter((c) => !needsUsage(c));
const failures: string[] = [];
let producing = true;
let done = 0;

const producer = (async () => {
  let badInARow = 0;
  for (const c of todo.filter(needsUsage)) {
    if (paused) break;
    if (badInARow >= 3) {
      failures.push(`${c.company_name}: usage not collected (platform API down?)`);
    } else {
      const r = await collectUsage(c.id, "clients-refresh-batch").catch((e) => ({ status: "failed" as const, calls: 0, errors: [e instanceof Error ? e.message : String(e)], note: undefined }));
      console.log(`${stamp()} usage ${c.company_name}: ${r.status}, ${r.calls} calls${r.note ? `, ${r.note}` : ""}${r.errors.length ? `, ${r.errors.slice(0, 2).join(" · ")}` : ""}`);
      badInARow = r.status === "failed" ? badInARow + 1 : 0;
      if (r.status === "failed") failures.push(`${c.company_name}: usage failed, ${r.errors[0] ?? ""}`);
    }
    queue.push(c);
  }
  producing = false;
})();

const worker = async () => {
  while (!paused && (producing || queue.length)) {
    const c = queue.shift();
    if (!c) {
      await new Promise((r) => setTimeout(r, 500));
      continue;
    }
    const run: Run = { name: c.company_name, steps: [], failed: null };
    const t0 = Date.now();
    const res = await current.run(run, () => runClientRefresh(c.id, null, { trigger: "manual", skipBilling: true, reextract: REEXTRACT, removedRecordingIds: REMOVED }));
    const secs = Math.round((Date.now() - t0) / 1000);
    if (run.failed || !res.ok) {
      failures.push(`${c.company_name}: ${run.failed ?? (res.ok ? "" : res.error)} (page left as it was)`);
      console.log(`${stamp()} FAILED ${c.company_name} (${secs}s): ${run.failed ?? (res.ok ? "" : res.error)}`);
    } else if ("skipped" in res) {
      console.log(`${stamp()} skipped ${c.company_name}`);
    } else {
      done++;
      const r = res.report;
      console.log(`${stamp()} ok ${c.company_name} (${secs}s): ${r.new_activity_count} new, read ${r.extraction?.mode}, ${r.changed_fields.length} fields changed, health ${r.health_before} -> ${r.health_after}, AI [${run.steps.join(", ")}]${r.notes?.length ? ` · notes: ${r.notes.join(" ")}` : ""}`);
    }
  }
};
await Promise.all([producer, ...Array.from({ length: CONCURRENCY }, worker)]);

console.log(`\n${stamp()} DONE: ${done}/${todo.length} refreshed, ${aiCalls} AI calls on the subscription (${[...modelsUsed].join(", ")}), ${await callsToday()} platform calls today`);
if (failures.length) console.log(`Problems:\n- ${failures.join("\n- ")}`);
if (paused) {
  console.log(`Subscription limit reached: ${paused}`);
  process.exit(2);
}
process.exit(failures.length ? 1 : 0);
