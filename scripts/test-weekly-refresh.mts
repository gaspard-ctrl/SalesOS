// Banc du refresh hebdo des fiches (lib/clients/run-refresh.ts) : vérifie la
// règle "rien de nouveau = aucun appel IA" sur de vraies fiches.
// Lance le vrai refresh deux fois de suite par fiche. N'écrit RIEN et ne coûte
// RIEN : tout passe par un fetch intercepté (écritures Supabase et Slack
// bloquées puis relues en mémoire au 2e passage, réponses de Claude, Tavily et
// Bright Data simulées). HubSpot, Claap et Slack sont lus pour de vrai.
//
// Usage :
//   node --env-file=.env.local --no-warnings --import ./scripts/ts-hooks/register.mjs \
//     scripts/test-weekly-refresh.mts "Pigment" "Lyreco" [--insights-down]
// --insights-down : les Next actions échouent au 1er passage (celles de la
// fiche doivent être gardées, puis refaites au 2e).

import { db } from "@/lib/db";

const args = process.argv.slice(2);
const names = args.filter((a) => !a.startsWith("--"));
const insightsDown = args.includes("--insights-down");
if (names.length === 0) {
  console.error('Usage: test-weekly-refresh.mts "<client name>" ["<client name>"...] [--insights-down]');
  process.exit(1);
}

type AiCall = { tool: string; chars: number };
let aiCalls: AiCall[] = [];
let blocked: string[] = [];
let failInsights = false;
const overlay = new Map<string, Record<string, unknown>>();
const realFetch = globalThis.fetch;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

// Réponses plausibles par outil : assez pour que le refresh aille au bout.
const CANNED: Record<string, unknown> = {
  health_sentence: { sentence: "Test summary." },
  client_insights: { actions: [{ title: "Test action", why: "Test", owner: "CS", due: "this_week", priority: "medium", source: { kind: "fiche" } }], highlights: [], watch_points: [] },
  meeting_tone: { label: "positive", score: 80, reason: "Test tone." },
  relationship_read: { ...Object.fromEntries(["expansion", "openings", "value", "momentum", "means"].map((k) => [k, { quote: "", reason: "Test.", level: 0 }])), blocker: { quote: "", reason: "", level: "none" }, summary: "Test read." },
  rank_news: { items: [{ index: 0, category: "other", importance: "low", keep: false }, { index: 1, category: "expansion", importance: "medium", keep: true, why_it_matters: "Test." }] },
};

globalThis.fetch = async (input, init) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
  const { host, pathname, searchParams } = new URL(url);
  if (host === "api.anthropic.com") {
    const body = JSON.parse(String(init?.body)) as { tools?: Array<{ name: string }> };
    const tool = body.tools?.[0]?.name ?? "text";
    aiCalls.push({ tool, chars: String(init?.body).length });
    if (failInsights && tool === "client_insights") return json({ type: "error", error: { type: "invalid_request_error", message: "simulated failure" } }, 400);
    const content = tool === "text" ? [{ type: "text", text: "Test summary." }] : [{ type: "tool_use", id: "t", name: tool, input: CANNED[tool] ?? {} }];
    return json({ id: "m", type: "message", role: "assistant", model: "test", content, stop_reason: "end_turn", usage: { input_tokens: 0, output_tokens: 0 } });
  }
  if (host === "api.tavily.com") {
    return json({ results: ["noise", "expansion"].map((k) => ({ title: `Test article ${k}`, url: `https://example.com/${k}`, content: k, score: 0.5, published_date: new Date().toISOString() })) });
  }
  if (host.endsWith("brightdata.com")) return json({ error: "disabled in test" }, 400);
  if (host.endsWith("slack.com") && /chat\.|conversations\.(join|open|invite)|reactions\.add|files\./.test(pathname)) {
    blocked.push(`slack ${pathname}`);
    return json({ ok: false, error: "blocked_in_test" });
  }
  if (host === new URL(process.env.SUPABASE_URL as string).host) {
    const table = pathname.split("/").pop() ?? "";
    if (method !== "GET" && method !== "HEAD") {
      blocked.push(`${method} ${table}`);
      const id = searchParams.get("id")?.replace(/^eq\./, "");
      if (table === "clients" && method === "PATCH" && id) overlay.set(id, { ...overlay.get(id), ...(JSON.parse(String(init?.body)) as Record<string, unknown>) });
      return json([]);
    }
    const res = await realFetch(input, init);
    if (table !== "clients" || !res.ok || method === "HEAD") return res;
    const data = (await res.json()) as Record<string, unknown> | Array<Record<string, unknown>>;
    const patch = (r: Record<string, unknown>) => {
      const o = overlay.get(String(r.id));
      return o ? { ...r, ...Object.fromEntries(Object.entries(o).filter(([k]) => k in r)) } : r;
    };
    return json(Array.isArray(data) ? data.map(patch) : patch(data));
  }
  return realFetch(input, init);
};

const { runClientRefresh } = await import("@/lib/clients/run-refresh");
let failures = 0;

for (const name of names) {
  const { data } = await db.from("clients").select("id, company_name, last_refreshed_at, health, insights").eq("enrichment_status", "done").ilike("company_name", `%${name}%`).limit(1);
  const c = data?.[0] as { id: string; company_name: string; last_refreshed_at: string | null; health: { score?: number } | null; insights: { actions?: Array<{ title: string }> } | null } | undefined;
  if (!c) {
    console.log(`\n${name}: no enriched client`);
    continue;
  }
  console.log(`\n## ${c.company_name} · last refresh ${c.last_refreshed_at?.slice(0, 10) ?? "never"} · health ${c.health?.score ?? "-"}`);
  for (const pass of [1, 2]) {
    aiCalls = [];
    blocked = [];
    failInsights = insightsDown && pass === 1;
    const res = await runClientRefresh(c.id, null, { trigger: "cron" });
    if (!res.ok || "skipped" in res) {
      console.log(`  pass ${pass}: ${res.ok ? "skipped" : `error: ${res.error}`} · ${aiCalls.length} AI calls`);
      continue;
    }
    const r = res.report;
    const o = overlay.get(c.id) as { insights?: { retry?: boolean; actions?: Array<{ title: string }> }; fields_extracted_at?: string; full_extracted_at?: string } | undefined;
    console.log(
      `  pass ${pass}: ${r.new_activity_count} new · read ${r.extraction?.mode}${r.extraction?.reason ? ` (${r.extraction.reason})` : ""} · health ${r.health_before} -> ${r.health_after}\n` +
        `    ${aiCalls.length} AI calls: ${aiCalls.map((a) => `${a.tool} ${Math.round(a.chars / 1000)}k`).join(", ") || "none"}\n` +
        `    steps [${r.ai_steps?.join(", ")}] · extracted ${o?.fields_extracted_at?.slice(0, 10) ?? "-"} · full ${o?.full_extracted_at?.slice(0, 10) ?? "-"} · actions "${o?.insights?.actions?.[0]?.title ?? "-"}"${o?.insights?.retry ? " (retry)" : ""}`,
    );
    const expected = insightsDown ? "client_insights" : "";
    if (pass === 2 && aiCalls.map((a) => a.tool).join() !== expected) {
      failures++;
      console.log(`    FAIL: nothing new on the second pass, expected ${expected || "no AI call"}`);
    }
  }
}
console.log(failures ? `\n${failures} FAILED` : "\nOK");
process.exit(failures ? 1 : 0);
