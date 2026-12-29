// Collecte de l'usage plateforme et recalcul des clients (plan
// csm-metrics-adoption §6). Trois jobs, tous dans des fonctions background
// Netlify (netlify/functions/platform-sync-background.mts) :
//
//   nightly  chaque nuit 03:00 Paris, l'usage seulement : 2 appels kpi-metrics
//            complets (human, ai), sans date, puis les fenêtres 30 j, 90 j et
//            contrat des clients reliés dont l'usage a bougé depuis la veille
//            (rien de neuf = aucun appel). Met à jour les chiffres et les
//            alertes. Ne touche PAS au health, ni aux scores d'usage qui le
//            composent (décision d'Arthur du 2026-12-21) : ils sont figés d'un
//            lundi à l'autre.
//   weekly   chaque lundi 04:00 Paris, entreprises reliées seulement : liste
//            des programmes, kpi par programme lancé, kpi sur les fenêtres
//            (cohorte mûre, 30 j, 90 j, contrat), ratings sur 5 fenêtres, plus
//            HubSpot (dates du contrat, effectif). Recalcule les scores d'usage
//            et le health, juste avant le refresh hebdo des fiches
//            (lib/clients/run-refresh.ts, 05:00 Paris).
//   manual   bouton "Refresh usage" d'un admin sur la fiche : le lot hebdo pour
//            un client, une fois par heure au plus.
//
// Budget : 2 appels lourds par nuit, 3 à 6 légers par entreprise reliée dont
// l'usage a bougé, ~15 légers par entreprise reliée le lundi. Plafond dur et
// journal dans lib/platform/api.ts.

import { db } from "@/lib/db";
import { computeAdoption, keepScores, potentialOf, relationOf } from "@/lib/clients/adoption";
import { loadAdoptionHubspot } from "@/lib/clients/adoption-hubspot";
import type { AdoptionHubspot, AdoptionMode, ClientAdoption, Criterion } from "@/lib/clients/adoption-types";
import { composeHealth, previousScoreOf } from "@/lib/clients/health-compose";
import { upgradePrograms } from "@/lib/clients/programs";
import type { AccountCompany, ClientFieldValue, ClientProgram, Health, HealthSnapshot } from "@/lib/clients/types";
import { dmRecipient, findArthurFallbackRecipient } from "@/lib/slack/lookup";
import { PlatformAuthError, PlatformBreakerError, PlatformCapError, createPlatformApi, platformConfig, type PlatformApi } from "./api";
import { loadAdoptionMode } from "./mode";
import { programType, type CoachingType, type RawKpiRow, type RawProgram } from "./normalize";
import {
  companyTypes,
  finishRun,
  loadClientSnapshots,
  loadCompanies,
  loadLastPayloads,
  loadLinks,
  loadProgramLinks,
  loadPrograms,
  purgeOldCalls,
  purgeOldSnapshots,
  startRun,
  upsertCompanies,
  upsertPrograms,
  upsertSnapshots,
  type PlatformCompanyRow,
  type RunKind,
  type RunStatus,
  type SnapshotRecord,
} from "./store";
import { parisToday, windowBounds, type WindowBounds, type WindowKey } from "./windows";

export type RunResult = { runId: string | null; status: RunStatus | "skipped"; calls: number; errors: string[]; clients: number; note?: string };

const WEEKLY_KPI_WINDOWS: WindowKey[] = ["cohort_mature", "d30", "d90", "contract"];
const RATING_WINDOWS: WindowKey[] = ["all", "d30", "d90", "d90_prev", "contract"];
// Fenêtres d'usage relues la nuit (les périodes de l'onglet Usage). La cohorte
// mûre ne sert qu'au score : lundi seulement, comme les ratings et programmes.
const NIGHTLY_KPI_WINDOWS: WindowKey[] = ["d30", "d90", "contract"];
const NIGHTLY_BUDGET_MS = 10 * 60_000;
// Fonction background Netlify : 15 min. On s'arrête avant, le run est "partial".
const WEEKLY_BUDGET_MS = 12 * 60_000;
const MANUAL_COOLDOWN_MS = 60 * 60_000;

type ClientRowForAdoption = {
  id: string;
  company_name: string;
  closedwon_at: string | null;
  hubspot_deal_id: string;
  hubspot_company_id: string | null;
  account_companies?: AccountCompany[] | null;
  programs?: ClientProgram[] | null;
  fields_json?: { planning?: { fin_contrat_le?: ClientFieldValue | null } } | null;
  health: Health | null;
  health_history: HealthSnapshot[] | null;
  adoption?: ClientAdoption | null;
};

function isFatal(e: unknown): boolean {
  return e instanceof PlatformAuthError || e instanceof PlatformBreakerError || e instanceof PlatformCapError;
}

function msg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

async function notifyArthur(text: string): Promise<void> {
  try {
    const arthur = await findArthurFallbackRecipient();
    if (arthur) await dmRecipient(arthur.memberId, text);
  } catch (e) {
    console.warn("[platform/sync] DM to Arthur failed:", msg(e));
  }
}

function record(today: string, runId: string | null, source: "kpi" | "ratings", companyId: number, programId: number, type: CoachingType | "all", w: WindowBounds, payload: unknown): SnapshotRecord {
  return {
    snapshot_date: today,
    source,
    company_id: companyId,
    program_id: programId,
    coaching_type: type,
    window_key: w.key,
    window_start: w.start,
    window_end: w.end,
    payload: payload ?? {},
    run_id: runId,
  };
}

// ── Nuit ─────────────────────────────────────────────────────────────────────

export async function runNightly(): Promise<RunResult> {
  const mode = await loadAdoptionMode();
  const today = parisToday();
  const started = Date.now();
  if (mode === "off") return { runId: null, status: "skipped", calls: 0, errors: [], clients: 0, note: "platform_adoption = off" };
  if (!platformConfig()) return { runId: null, status: "skipped", calls: 0, errors: ["PLATFORM_KPI_API_KEY is not set"], clients: 0 };
  const runId = await startRun("nightly");
  const api = createPlatformApi({ runId });
  const errors: string[] = [];
  const all = windowBounds("all", today) as WindowBounds;
  const seen = new Map<number, { name: string; human_users: number | null; ai_users: number | null; subscription_method: string | null }>();
  const records: SnapshotRecord[] = [];
  const okTypes = new Set<CoachingType>();
  let fatal: unknown = null;

  for (const type of ["human", "ai"] as CoachingType[]) {
    try {
      const rows = await api.kpi({ coaching_type: type });
      okTypes.add(type);
      for (const r of rows) {
        const id = Number(r.company_id);
        if (!Number.isFinite(id)) continue;
        const users = Number(r.total_users) || 0;
        const cur = seen.get(id) ?? { name: String(r.company_name ?? id), human_users: null, ai_users: null, subscription_method: null };
        if (type === "human") {
          cur.human_users = users;
          cur.subscription_method = (r.subscription_method as string | null) ?? null;
        } else cur.ai_users = users;
        if (r.company_name) cur.name = String(r.company_name);
        seen.set(id, cur);
        records.push(record(today, runId, "kpi", id, 0, type, all, r));
      }
    } catch (e) {
      errors.push(`kpi ${type}: ${msg(e)}`);
      if (isFatal(e)) {
        fatal = e;
        break;
      }
    }
  }
  // Appel réussi + entreprise absente du résultat = 0 user de ce type.
  for (const c of seen.values()) {
    if (okTypes.has("human") && c.human_users === null) c.human_users = 0;
    if (okTypes.has("ai") && c.ai_users === null) c.ai_users = 0;
  }

  let clients = 0;
  try {
    // Lu avant d'écrire le snapshot du jour : la comparaison se fait avec la veille.
    const moves: NightlyMoves = fatal ? { active: new Map(), changed: new Set() } : await movedSinceLastSnapshot(records, today);
    if (seen.size > 0) {
      await upsertCompanies(seen, okTypes.size === 2);
      await upsertSnapshots(records);
    }
    const res = await collectNightlyWindows(api, moves, today, runId, started);
    errors.push(...res.errors);
    fatal = fatal ?? res.fatal;
    clients = (await recomputeAllLinked(mode, { figuresOnly: true })).ok;
  } catch (e) {
    errors.push(`store: ${msg(e)}`);
  }
  await purgeOldCalls(today);
  await purgeOldSnapshots(today);

  const status: RunStatus = okTypes.size === 2 && errors.length === 0 ? "ok" : okTypes.size > 0 ? "partial" : "failed";
  await finishRun(runId, status, api.calls(), errors);
  if (fatal instanceof PlatformAuthError) {
    await notifyArthur(`🔑 Platform API: the key was refused during the nightly usage snapshot. Nothing was collected. ${msg(fatal)}`);
  } else if (status !== "ok") {
    await notifyArthur(`⚠️ Platform usage, nightly snapshot ${status}: ${errors.join(" · ").slice(0, 600)}`);
  }
  return { runId, status, calls: api.calls(), errors, clients };
}

// active : types qui ont au moins un user démarré, par entreprise reliée.
// changed : entreprises dont l'usage du jour diffère du dernier snapshot stocké.
type NightlyMoves = { active: Map<number, Set<CoachingType>>; changed: Set<number> };

async function movedSinceLastSnapshot(records: SnapshotRecord[], today: string): Promise<NightlyMoves> {
  const linked = new Set((await loadLinks()).map((l) => l.company_id));
  const mine = records.filter((r) => linked.has(r.company_id));
  const active = new Map<number, Set<CoachingType>>();
  if (mine.length === 0) return { active, changed: new Set() };
  const previous = await loadLastPayloads([...new Set(mine.map((r) => r.company_id))], today);
  const changed = new Set(
    mine
      .filter((r) => {
        const before = previous.get(`${r.company_id}|${r.coaching_type}`);
        return !before || stableJson(before) !== stableJson(r.payload);
      })
      .map((r) => r.company_id),
  );
  for (const r of mine) {
    if (!(Number((r.payload as RawKpiRow).users_with_atleast_a_session) > 0)) continue;
    active.set(r.company_id, (active.get(r.company_id) ?? new Set<CoachingType>()).add(r.coaching_type as CoachingType));
  }
  return { active, changed };
}

/** JSON aux clés triées : jsonb ne garde pas l'ordre des clés. */
function stableJson(v: unknown): string {
  return JSON.stringify(v, (_k, x: unknown) =>
    x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a.localeCompare(b))) : x,
  );
}

/**
 * Fenêtres 30 j, 90 j et contrat des clients reliés dont l'usage a bougé, ou
 * jamais lues (compte relié sans collecte). Rien de changé, ou aucun user
 * démarré : pas d'appel. Un client à plusieurs entreprises est relu en entier
 * dès que l'une bouge : ses fenêtres sont additionnées, elles doivent porter les
 * mêmes dates.
 */
async function collectNightlyWindows(
  api: PlatformApi,
  { active, changed }: NightlyMoves,
  today: string,
  runId: string,
  started: number,
): Promise<{ errors: string[]; fatal: unknown }> {
  const errors: string[] = [];
  if (active.size === 0) return { errors, fatal: null };
  const companies = new Map((await loadCompanies()).map((c) => [c.company_id, c]));
  const byClient = groupLinks(await loadLinks());
  const candidates = [...byClient.entries()].filter(([, ids]) => ids.some((id) => active.has(id)));
  const { data, error } = await db
    .from("clients")
    .select("id, closedwon_at, contract_start:adoption->hubspot->>contract_start, human_d90:adoption->usage->human->d90->>fetched_at, ai_d90:adoption->usage->ai->d90->>fetched_at")
    .in("id", candidates.map(([id]) => id));
  if (error) return { errors: [`windows: clients read failed: ${error.message}`], fatal: null };
  type Row = { id: string; closedwon_at: string | null; contract_start: string | null; human_d90: string | null; ai_d90: string | null };
  const rowOf = new Map(((data ?? []) as Row[]).map((c) => [c.id, c]));
  const neverRead = (id: string) => !rowOf.get(id)?.human_d90 && !rowOf.get(id)?.ai_d90;
  const targets = candidates.filter(([id, ids]) => neverRead(id) || ids.some((x) => active.has(x) && changed.has(x)));

  for (const [i, [clientId, ids]] of targets.entries()) {
    if (Date.now() - started > NIGHTLY_BUDGET_MS) {
      errors.push(`windows: time budget reached, ${targets.length - i} clients left for Monday`);
      break;
    }
    const records: SnapshotRecord[] = [];
    try {
      for (const companyId of ids) {
        const company = companies.get(companyId);
        if (company?.excluded) continue;
        for (const type of active.get(companyId) ?? []) {
          for (const key of NIGHTLY_KPI_WINDOWS) {
            const w = windowBounds(key, today, rowOf.get(clientId)?.contract_start || rowOf.get(clientId)?.closedwon_at);
            if (!w) continue;
            const rows = await api.kpi({ coaching_type: type, company_id: companyId, start_date: w.start, end_date: w.end });
            records.push(record(today, runId, "kpi", companyId, 0, type, w, rows[0] ?? emptyWindow(companyId)));
          }
        }
      }
      // Écrit d'un bloc : jamais la moitié des entreprises d'un client.
      if (records.length) await upsertSnapshots(records);
    } catch (e) {
      errors.push(`windows ${clientId}: ${msg(e)}`);
      if (isFatal(e)) return { errors, fatal: e };
    }
  }
  return { errors, fatal: null };
}

/** Aucune ligne renvoyée = aucun inscrit dans la fenêtre (cohorte vide), pas une erreur. */
function emptyWindow(companyId: number) {
  return { company_id: companyId, total_users: 0, users_with_atleast_a_session: 0, empty: true };
}

// ── Lot hebdo d'une entreprise ───────────────────────────────────────────────

export async function collectCompanyWeekly(
  api: PlatformApi,
  company: PlatformCompanyRow | undefined,
  companyId: number,
  contractStart: string | null,
  today: string,
  runId: string | null,
  // Refresh manuel : relit aussi l'état actuel de l'entreprise (fenêtre "all",
  // un appel filtré par type) au lieu d'attendre le snapshot de la nuit.
  opts: { includeCurrent?: boolean } = {},
): Promise<{ records: SnapshotRecord[]; programs: RawProgram[] | null; errors: string[] }> {
  const records: SnapshotRecord[] = [];
  const errors: string[] = [];
  let programs: RawProgram[] | null = null;
  const guard = async <T>(label: string, fn: () => Promise<T>): Promise<T | null> => {
    try {
      return await fn();
    } catch (e) {
      if (isFatal(e)) throw e;
      errors.push(`${label}: ${msg(e)}`);
      return null;
    }
  };

  programs = await guard(`programs ${companyId}`, () => api.programs(companyId));

  if (opts.includeCurrent) {
    const all = windowBounds("all", today) as WindowBounds;
    for (const type of companyTypes(company)) {
      const rows = await guard(`kpi ${companyId} ${type} current`, () => api.kpi({ coaching_type: type, company_id: companyId }));
      if (rows?.[0]) records.push(record(today, runId, "kpi", companyId, 0, type, all, rows[0]));
    }
  }

  for (const type of companyTypes(company)) {
    for (const key of WEEKLY_KPI_WINDOWS) {
      const w = windowBounds(key, today, contractStart);
      if (!w) continue;
      const rows = await guard(`kpi ${companyId} ${type} ${key}`, () =>
        api.kpi({ coaching_type: type, company_id: companyId, start_date: w.start, end_date: w.end }),
      );
      if (rows === null) continue;
      records.push(record(today, runId, "kpi", companyId, 0, type, w, rows[0] ?? emptyWindow(companyId)));
    }
  }

  for (const p of programs ?? []) {
    if (!p.launched || p.is_archived) continue;
    const type = programType(p);
    const all = windowBounds("all", today) as WindowBounds;
    const rows = await guard(`kpi ${companyId} program ${p.program_id}`, () =>
      api.kpi({ coaching_type: type, company_id: companyId, program_id: p.program_id }),
    );
    if (rows === null) continue;
    records.push(record(today, runId, "kpi", companyId, p.program_id, type, all, rows[0] ?? emptyWindow(companyId)));
  }

  for (const key of RATING_WINDOWS) {
    const w = windowBounds(key, today, contractStart);
    if (!w) continue;
    const r = await guard(`ratings ${companyId} ${key}`, () => api.ratings(companyId, { start_date: w.start, end_date: w.end }));
    if (r === null) continue;
    records.push(record(today, runId, "ratings", companyId, 0, "all", w, r));
  }

  return { records, programs, errors };
}

async function loadClientRow(clientId: string): Promise<ClientRowForAdoption | null> {
  const { data, error } = await db.from("clients").select("*").eq("id", clientId).maybeSingle();
  if (error) throw new Error(`clients read failed: ${error.message}`);
  return (data as ClientRowForAdoption | null) ?? null;
}

/** Programme plateforme pré-relié quand il n'y a aucun doute (plan §8). */
async function autoLinkPrograms(client: ClientRowForAdoption, companyIds: number[]): Promise<void> {
  const live = (upgradePrograms(client.programs ?? null) ?? []).filter((p) => p.fields.status?.value !== "turned_off");
  if (live.length !== 1) return;
  const existing = await loadProgramLinks(client.id);
  if (existing.length > 0) return;
  const programs = (await loadPrograms(companyIds)).filter((p) => p.launched && !p.is_archived);
  if (programs.length !== 1) return;
  const { error } = await db.from("platform_program_links").upsert(
    { program_id: programs[0].program_id, client_id: client.id, client_program_id: live[0].id, method: "auto", linked_by: "auto" },
    { onConflict: "program_id", ignoreDuplicates: true },
  );
  if (error) console.warn(`[platform/sync] auto program link failed for ${client.id}:`, error.message);
}

/** Lot hebdo complet d'un client (HubSpot + chaque entreprise reliée), puis recalcul. */
async function collectClient(
  api: PlatformApi,
  clientId: string,
  runId: string,
  today: string,
  companies: Map<number, PlatformCompanyRow>,
  links: number[],
  opts: { includeCurrent?: boolean } = {},
): Promise<string[]> {
  const client = await loadClientRow(clientId);
  if (!client) return [`client ${clientId} not found`];
  const errors: string[] = [];
  const hubspot = await loadAdoptionHubspot(client).catch((e): AdoptionHubspot => ({
    contract_start: null,
    contract_end: null,
    employees: null,
    fetched_at: new Date().toISOString(),
    error: msg(e),
  }));
  if (hubspot.error) errors.push(`${client.company_name} HubSpot: ${hubspot.error}`);
  const contractStart = hubspot.contract_start || client.closedwon_at;

  for (const companyId of links) {
    const company = companies.get(companyId);
    if (company?.excluded) continue;
    const res = await collectCompanyWeekly(api, company, companyId, contractStart, today, runId, opts);
    errors.push(...res.errors.map((e) => `${client.company_name}: ${e}`));
    if (res.records.length) await upsertSnapshots(res.records);
    if (res.programs) await upsertPrograms(companyId, res.programs);
  }
  await autoLinkPrograms(client, links).catch((e) => errors.push(`${client.company_name} auto link: ${msg(e)}`));
  await recomputeClient(clientId, { hubspot });
  return errors;
}

function groupLinks(links: Array<{ company_id: number; client_id: string }>): Map<string, number[]> {
  const byClient = new Map<string, number[]>();
  for (const l of links) byClient.set(l.client_id, [...(byClient.get(l.client_id) ?? []), l.company_id]);
  return byClient;
}

// ── Lundi ────────────────────────────────────────────────────────────────────

export async function runWeekly(): Promise<RunResult> {
  const mode = await loadAdoptionMode();
  if (mode === "off") return { runId: null, status: "skipped", calls: 0, errors: [], clients: 0, note: "platform_adoption = off" };
  if (!platformConfig()) return { runId: null, status: "skipped", calls: 0, errors: ["PLATFORM_KPI_API_KEY is not set"], clients: 0 };
  const started = Date.now();
  const today = parisToday();
  const runId = await startRun("weekly");
  const api = createPlatformApi({ runId });
  const errors: string[] = [];
  let done = 0;
  let stoppedEarly = false;
  let fatal: unknown = null;

  try {
    const links = await loadLinks();
    const companies = new Map((await loadCompanies()).map((c) => [c.company_id, c]));
    const byClient = groupLinks(links);
    // Les clients dont la donnée hebdo est la plus ancienne d'abord : un run
    // coupé reprend naturellement au suivant.
    const { data: rows } = await db.from("clients").select("id, adoption").in("id", [...byClient.keys()]);
    const weeklyAt = new Map(((rows ?? []) as Array<{ id: string; adoption: ClientAdoption | null }>).map((r) => [r.id, r.adoption?.freshness?.weekly_at ?? ""]));
    const order = [...byClient.keys()].sort((a, b) => (weeklyAt.get(a) ?? "").localeCompare(weeklyAt.get(b) ?? ""));

    for (const clientId of order) {
      if (Date.now() - started > WEEKLY_BUDGET_MS) {
        stoppedEarly = true;
        errors.push(`Time budget reached: ${order.length - done} clients left for the next run`);
        break;
      }
      try {
        errors.push(...(await collectClient(api, clientId, runId, today, companies, byClient.get(clientId) ?? [])));
        done++;
      } catch (e) {
        errors.push(`client ${clientId}: ${msg(e)}`);
        if (isFatal(e)) {
          fatal = e;
          break;
        }
      }
    }
  } catch (e) {
    errors.push(msg(e));
  }

  const status: RunStatus = fatal ? (done > 0 ? "partial" : "failed") : stoppedEarly || errors.length ? "partial" : "ok";
  await finishRun(runId, status, api.calls(), errors);
  if (fatal instanceof PlatformAuthError) {
    await notifyArthur(`🔑 Platform API: the key was refused during the weekly usage collection. ${msg(fatal)}`);
  } else if (fatal) {
    await notifyArthur(`⚠️ Platform usage, weekly collection stopped after ${done} clients: ${msg(fatal)}`);
  } else if (status !== "ok" && errors.length > 0) {
    await notifyArthur(`⚠️ Platform usage, weekly collection ${status} (${done} clients, ${api.calls()} calls): ${errors.slice(0, 6).join(" · ").slice(0, 700)}`);
  }
  return { runId, status, calls: api.calls(), errors, clients: done };
}

/** Dernier snapshot nocturne réussi (ou en cours) : évite de relancer les 2 appels lourds. */
export async function lastNightlyRun(): Promise<{ started_at: string; status: string } | null> {
  const { data } = await db
    .from("platform_runs")
    .select("started_at, status")
    .eq("kind", "nightly")
    .in("status", ["ok", "running", "partial"])
    .order("started_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  return (data as { started_at: string; status: string } | null) ?? null;
}

// ── Refresh d'un client ──────────────────────────────────────────────────────

/** Dernier refresh manuel d'un client (cooldown d'une heure). */
export async function lastManualRun(clientId: string): Promise<{ started_at: string; status: string } | null> {
  const { data } = await db
    .from("platform_runs")
    .select("started_at, status")
    .eq("kind", "manual")
    .eq("scope->>client_id", clientId)
    .order("started_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  return (data as { started_at: string; status: string } | null) ?? null;
}

export function manualCooldownLeft(last: { started_at: string } | null): number {
  if (!last) return 0;
  return Math.max(0, MANUAL_COOLDOWN_MS - (Date.now() - new Date(last.started_at).getTime()));
}

export async function runClientRefresh(clientId: string, by: string | null): Promise<RunResult> {
  const mode = await loadAdoptionMode();
  if (mode === "off") return { runId: null, status: "skipped", calls: 0, errors: [], clients: 0, note: "platform_adoption = off" };
  if (!platformConfig()) return { runId: null, status: "skipped", calls: 0, errors: ["PLATFORM_KPI_API_KEY is not set"], clients: 0 };
  const left = manualCooldownLeft(await lastManualRun(clientId));
  if (left > 0) return { runId: null, status: "skipped", calls: 0, errors: [], clients: 0, note: `Refreshed less than an hour ago (${Math.ceil(left / 60_000)} min left)` };

  const today = parisToday();
  const runId = await startRun("manual", { client_id: clientId, by });
  const api = createPlatformApi({ runId });
  const errors: string[] = [];
  let fatal: unknown = null;
  try {
    const ids = (await loadLinks(clientId)).map((l) => l.company_id);
    if (ids.length === 0) {
      await recomputeClient(clientId);
    } else {
      const companies = new Map((await loadCompanies(ids)).map((c) => [c.company_id, c]));
      errors.push(...(await collectClient(api, clientId, runId, today, companies, ids, { includeCurrent: true })));
    }
  } catch (e) {
    errors.push(msg(e));
    if (isFatal(e)) fatal = e;
  }
  const status: RunStatus = fatal ? "failed" : errors.length ? "partial" : "ok";
  await finishRun(runId, status, api.calls(), errors);
  if (fatal instanceof PlatformAuthError) await notifyArthur(`🔑 Platform API: the key was refused during a usage refresh. ${msg(fatal)}`);
  return { runId, status, calls: api.calls(), errors, clients: 1 };
}

// ── Recalcul ─────────────────────────────────────────────────────────────────

const previousScore = (health: Health | null, history: HealthSnapshot[] | null) => previousScoreOf(health, history);

/** Ouvre, met à jour ou résout les alertes du client d'après les critères déclenchés. */
export async function syncAlerts(clientId: string, criteria: Criterion[] | null): Promise<void> {
  const { data: open, error } = await db.from("client_alerts").select("id, kind, program_key").eq("client_id", clientId).is("resolved_at", null);
  if (error) throw new Error(`client_alerts read failed: ${error.message}`);
  const now = new Date().toISOString();
  const triggered = (criteria ?? []).filter((c) => c.status === "triggered");
  const openByKind = new Map(((open ?? []) as Array<{ id: string; kind: string; program_key: string }>).filter((o) => o.program_key === "").map((o) => [o.kind, o.id]));
  for (const c of triggered) {
    const id = openByKind.get(c.kind);
    if (id) {
      await db.from("client_alerts").update({ last_seen_at: now, payload: c, severity: c.severity, theme: c.theme }).eq("id", id);
      openByKind.delete(c.kind);
    } else {
      const { error: e } = await db.from("client_alerts").insert({ client_id: clientId, program_key: "", kind: c.kind, theme: c.theme, severity: c.severity, payload: c });
      if (e && !/duplicate key/i.test(e.message)) console.warn(`[platform/sync] alert insert failed (${clientId}, ${c.kind}):`, e.message);
    }
  }
  const toResolve = [...openByKind.values()];
  if (toResolve.length) await db.from("client_alerts").update({ resolved_at: now }).in("id", toResolve);
}

/**
 * Recalcule l'usage d'un client depuis les snapshots stockés, synchronise ses
 * alertes et recompose son health. `hubspot` : lecture fraîche (lundi, refresh
 * manuel) ; sinon celle du dernier calcul. `figuresOnly` (la nuit) : chiffres
 * et alertes seulement. Les scores d'usage du dernier lundi sont gardés, donc
 * le health ne bouge ni en base ni à l'écran (les fiches le composent à la
 * lecture avec ces scores).
 */
export async function recomputeClient(
  clientId: string,
  opts: { hubspot?: AdoptionHubspot | null; mode?: AdoptionMode; figuresOnly?: boolean } = {},
): Promise<ClientAdoption | null> {
  const mode = opts.mode ?? (await loadAdoptionMode());
  const client = await loadClientRow(clientId);
  if (!client) return null;
  const today = parisToday();
  const ids = (await loadLinks(clientId)).map((l) => l.company_id);

  let adoption: ClientAdoption | null = null;
  if (ids.length > 0 && mode !== "off") {
    const [companies, snaps, programs, programLinks] = await Promise.all([
      loadCompanies(ids),
      loadClientSnapshots(ids, today),
      loadPrograms(ids),
      loadProgramLinks(clientId),
    ]);
    adoption = computeAdoption({
      today,
      companies: companies.map((c) => ({ company_id: c.company_id, name: c.name, has_human: c.has_human, has_ai: c.has_ai, missing_runs: c.missing_runs })),
      latest: snaps.latest,
      past: snaps.past,
      programs,
      programLinks,
      clientPrograms: upgradePrograms(client.programs ?? null) ?? [],
      closedwonAt: client.closedwon_at,
      phase: client.health?.phase?.key ?? null,
      contractEndField: client.fields_json?.planning?.fin_contrat_le ?? null,
      hubspot: opts.hubspot !== undefined ? opts.hubspot : client.adoption?.hubspot ?? null,
      relation: relationOf(client.health),
    });
    if (opts.figuresOnly) adoption = keepScores(adoption, client.adoption);
  }
  await syncAlerts(clientId, mode === "off" ? null : adoption?.criteria ?? null);

  const update: Record<string, unknown> = { adoption };
  if (!opts.figuresOnly && client.health && typeof client.health.score === "number") {
    update.health = composeHealth(client.health, adoption, mode, previousScore(client.health, client.health_history));
  }
  const { error } = await db.from("clients").update(update).eq("id", clientId);
  if (error) throw new Error(`clients update failed: ${error.message}`);
  return adoption;
}

/**
 * Potentiel recalculé après le refresh d'une fiche : la relation avec le client
 * vient d'être relue, le score suit sans attendre la nuit. Usage relu juste
 * avant l'écriture (le lot du lundi peut tourner en même temps), aucun appel
 * plateforme ni IA. Rien n'est écrit si le potentiel ne change pas.
 */
export async function refreshPotential(clientId: string): Promise<void> {
  const { data, error } = await db.from("clients").select("adoption, health").eq("id", clientId).maybeSingle();
  if (error) throw new Error(`clients read failed: ${error.message}`);
  const row = data as { adoption: ClientAdoption | null; health: Health | null } | null;
  if (!row?.adoption) return;
  const potential = potentialOf(row.adoption, relationOf(row.health));
  if (JSON.stringify(potential) === JSON.stringify(row.adoption.potential)) return;
  const { error: e } = await db.from("clients").update({ adoption: { ...row.adoption, potential } }).eq("id", clientId);
  if (e) throw new Error(`clients update failed: ${e.message}`);
}

/** Recalcule tous les clients reliés (et ceux qui ne le sont plus mais gardent un usage). */
export async function recomputeAllLinked(mode?: AdoptionMode, opts: { figuresOnly?: boolean } = {}): Promise<{ ok: number; failed: number }> {
  const m = mode ?? (await loadAdoptionMode());
  const linked = new Set((await loadLinks()).map((l) => l.client_id));
  const { data } = await db.from("clients").select("id").not("adoption", "is", null);
  for (const r of (data ?? []) as Array<{ id: string }>) linked.add(r.id);
  let ok = 0;
  let failed = 0;
  for (const id of linked) {
    try {
      await recomputeClient(id, { mode: m, figuresOnly: opts.figuresOnly });
      ok++;
    } catch (e) {
      failed++;
      console.warn(`[platform/sync] recompute ${id} failed:`, msg(e));
    }
  }
  return { ok, failed };
}

export async function runPlatformJob(kind: RunKind, opts: { clientId?: string; by?: string | null } = {}): Promise<RunResult> {
  if (kind === "nightly") return runNightly();
  if (kind === "weekly") return runWeekly();
  if (kind === "manual" && opts.clientId) return runClientRefresh(opts.clientId, opts.by ?? null);
  return { runId: null, status: "skipped", calls: 0, errors: [`Unknown job ${kind}`], clients: 0 };
}
