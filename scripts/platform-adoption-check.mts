// Passage à blanc de l'usage plateforme (plan csm-metrics-adoption §16) : appelle
// l'API pour quelques entreprises (appels légers filtrés, jamais l'appel complet),
// calcule l'usage comme la nuit et le lundi, et affiche indicateurs, fenêtres,
// thèmes, critères et appels faits. N'écrit RIEN (ni base, ni journal).
//
// Usage :
//   PLATFORM_KPI_API_KEY=... node --env-file=.env.local --no-warnings --import ./scripts/ts-hooks/register.mjs \
//     scripts/platform-adoption-check.mts 172 225 [--contract-start 2026-01-01] [--json] [--save rows.json]
//   Rejeu sans appel (réponses enregistrées par --save) :
//     ... scripts/platform-adoption-check.mts --from rows.json [--contract-start 2026-01-01]

import { readFileSync, writeFileSync } from "node:fs";
import { createPlatformApi } from "@/lib/platform/api";
import { collectCompanyWeekly } from "@/lib/platform/sync";
import { computeAdoption, type SnapshotRow } from "@/lib/clients/adoption";
import { buildPillars } from "@/lib/clients/health-compose";
import { parisToday } from "@/lib/platform/windows";
import type { CoachingType } from "@/lib/platform/normalize";

const args = process.argv.slice(2);
const json = args.includes("--json");
const csIdx = args.indexOf("--contract-start");
const contractStart = csIdx >= 0 ? args[csIdx + 1] : null;
const opt = (name: string) => (args.indexOf(name) >= 0 ? args[args.indexOf(name) + 1] : null);
const fromFile = opt("--from");
const saveFile = opt("--save");
const ids = args.filter((a, i) => /^\d+$/.test(a) && args[i - 1] !== "--contract-start").map(Number);
if (ids.length === 0 && !fromFile) {
  console.error("Give at least one platform company id, or --from <file>");
  process.exit(1);
}

const api = createPlatformApi({ log: false, maxCalls: 30 * ids.length });
const today = parisToday();
const rows: SnapshotRow[] = [];
const companies: Array<{ company_id: number; name: string; has_human: boolean; has_ai: boolean; missing_runs: number }> = [];
const programs: Array<Parameters<typeof computeAdoption>[0]["programs"][number]> = [];
const errors: string[] = [];
const t0 = Date.now();

if (fromFile) {
  const saved = JSON.parse(readFileSync(fromFile, "utf8")) as { rows: SnapshotRow[]; companies: typeof companies; programs: typeof programs };
  rows.push(...saved.rows);
  companies.push(...saved.companies);
  programs.push(...saved.programs);
}

for (const id of fromFile ? [] : ids) {
  const info = { company_id: id, name: String(id), has_human: false, has_ai: false, missing_runs: 0 };
  // Équivalent du snapshot nocturne, filtré sur l'entreprise.
  for (const type of ["human", "ai"] as CoachingType[]) {
    const res = await api.kpi({ coaching_type: type, company_id: id }).catch((e) => {
      errors.push(`kpi ${id} ${type}: ${e instanceof Error ? e.message : e}`);
      return null;
    });
    const row = res?.[0];
    if (!row) continue;
    info.name = String(row.company_name ?? id);
    if (Number(row.total_users) > 0) info[type === "human" ? "has_human" : "has_ai"] = true;
    rows.push({ snapshot_date: today, source: "kpi", company_id: id, program_id: 0, coaching_type: type, window_key: "all", window_start: null, window_end: null, payload: row, fetched_at: new Date().toISOString() });
  }
  companies.push(info);
  const weekly = await collectCompanyWeekly(api, { ...info, human_users: null, ai_users: null, subscription_method: null, first_seen_at: "", last_seen_at: "", missing_since: null, excluded: false, excluded_reason: null }, id, contractStart, today, null);
  errors.push(...weekly.errors);
  for (const r of weekly.records) rows.push({ ...r, fetched_at: new Date().toISOString() } as SnapshotRow);
  for (const p of weekly.programs ?? []) programs.push({ ...p, company_id: id });
}

if (saveFile) writeFileSync(saveFile, JSON.stringify({ rows, companies, programs }));

const adoption = computeAdoption({
  today,
  companies,
  latest: rows,
  past: [],
  programs,
  programLinks: [],
  clientPrograms: [],
  closedwonAt: contractStart,
  phase: "running",
  hubspot: contractStart ? { contract_start: contractStart, contract_end: null, employees: null, open_deals: [], fetched_at: new Date().toISOString() } : null,
});

if (json) {
  console.log(JSON.stringify({ adoption, calls: api.calls(), errors }, null, 2));
  process.exit(0);
}

const line = (s = "") => console.log(s);
line(`Companies: ${companies.map((c) => `${c.name} (${c.company_id}, ${[c.has_human && "human", c.has_ai && "ai"].filter(Boolean).join("+") || "no users"})`).join(", ")}`);
line(`Calls: ${api.calls()} in ${Math.round((Date.now() - t0) / 1000)} s${errors.length ? `, ${errors.length} errors` : ""}`);
for (const e of errors) line(`  ! ${e}`);
line();
for (const [type, windows] of Object.entries(adoption.usage)) {
  line(`Usage ${type}:`);
  for (const [w, u] of Object.entries(windows ?? {})) {
    const x = u?.usage;
    line(`  ${w.padEnd(14)} ${u?.window.start ?? "-"} -> ${u?.window.end ?? "-"}  enrolled ${x?.enrolled ?? "-"}, started ${x?.started ?? "-"}, delay ${x?.avg_days_to_first ?? "-"} d, single ${x?.single_session ?? "-"}, credits ${x?.credits.used ?? "-"}/${x?.credits.total ?? "-"}`);
  }
}
line("Ratings:");
for (const [w, r] of Object.entries(adoption.ratings)) {
  const x = r?.ratings;
  line(`  ${w.padEnd(9)} ${r?.window.start ?? "-"} -> ${r?.window.end ?? "-"}  session ${x?.session.avg ?? "-"} (${x?.session.count ?? 0}), platform ${x?.platform.avg ?? "-"} (${x?.platform.count ?? 0}), ai ${x?.ai.avg ?? "-"} (${x?.ai.count ?? 0}), coachello ${x?.coachello_coaches.avg ?? "-"} (${x?.coachello_coaches.count ?? 0}), client coaches ${x?.client_coaches.avg ?? "-"} (${x?.client_coaches.count ?? 0})`);
}
line();
line(`Consumption: ${JSON.stringify(adoption.consumption)}`);
line();
for (const t of Object.values(adoption.themes)) {
  line(`${t.theme.toUpperCase()} ${t.score ?? "not scored"}${t.skipped ? ` (${t.skipped})` : ""}`);
  for (const c of t.components) line(`  - ${c.label}: ${c.value_text} -> ${c.score ?? c.status} (weight ${c.weight}) [${c.window_text}]${c.reason ? ` ${c.reason}` : ""}`);
}
line(`USAGE ${adoption.usage_score ?? "not scored"} · SATISFACTION ${adoption.satisfaction_score ?? "not scored"}`);
const { pillars, blended } = buildPillars(60, adoption);
line(`With a relationship score of 60: health ${blended} (${pillars.map((p) => `${p.label} ${p.score ?? "-"} x ${p.effective_weight}`).join(", ")})`);
line();
line("Criteria:");
for (const c of adoption.criteria) line(`  [${c.status}] ${c.label}: ${c.detail ?? ""}`);
line();
line(`Potential ${adoption.potential.score ?? "-"} (${adoption.potential.level ?? adoption.potential.reason})`);
for (const s of adoption.potential.signals) line(`  - ${s.label}: ${s.points ?? s.status}/${s.max} ${s.detail}`);
line();
line(`Programs (${adoption.programs.length}):`);
for (const p of adoption.programs) line(`  ${p.program_id} ${p.name ?? "(no name)"} ${p.coaching_type} launched=${p.launched} archived=${p.is_archived} start=${p.start_date ?? "-"} enrolled=${p.usage?.enrolled ?? "-"} started=${p.usage?.started ?? "-"}`);
line(`Data gaps: ${adoption.data_gaps.join(" | ") || "none"}`);
line(`Anomalies: ${adoption.anomalies.join(" | ") || "none"}`);
