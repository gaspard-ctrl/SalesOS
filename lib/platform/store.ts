// Accès base des données plateforme (tables de supabase/migrations/platform_adoption.sql).
// Écritures idempotentes (upserts par clé naturelle) : un run interrompu se
// relance sans doublon.

import { db } from "@/lib/db";
import type { SnapshotRow, PlatformCompanyInfo } from "@/lib/clients/adoption";
import type { CoachingType, RawProgram } from "./normalize";
import { addDays } from "./windows";

export type RunKind = "nightly" | "weekly" | "manual" | "initial";
export type RunStatus = "running" | "ok" | "partial" | "failed";

export type SnapshotRecord = Omit<SnapshotRow, "fetched_at"> & { fetched_at?: string; run_id: string | null };

export type PlatformCompanyRow = PlatformCompanyInfo & {
  human_users: number | null;
  ai_users: number | null;
  subscription_method: string | null;
  first_seen_at: string;
  last_seen_at: string;
  missing_since: string | null;
  excluded: boolean;
  excluded_reason: string | null;
};

export type CompanyLink = { company_id: number; client_id: string; method: "auto" | "manual"; linked_by: string | null; linked_at: string };

/** Erreur "table absente" : migration platform_adoption.sql pas encore appliquée. */
export function isMissingTable(message: string | undefined | null): boolean {
  return !!message && /relation .* does not exist|could not find the table|schema cache/i.test(message);
}

export const MIGRATION_HINT = "Platform tables missing: apply supabase/migrations/platform_adoption.sql";

export async function startRun(kind: RunKind, scope: Record<string, unknown> | null = null): Promise<string> {
  const { data, error } = await db.from("platform_runs").insert({ kind, scope }).select("id").single();
  if (error || !data) throw new Error(isMissingTable(error?.message) ? MIGRATION_HINT : `platform_runs insert failed: ${error?.message}`);
  return data.id as string;
}

export async function finishRun(id: string, status: RunStatus, calls: number, errors: string[]): Promise<void> {
  const { error } = await db
    .from("platform_runs")
    .update({ status, calls, errors: errors.slice(0, 50), finished_at: new Date().toISOString() })
    .eq("id", id);
  if (error) console.warn("[platform/store] finishRun failed:", error.message);
}

export async function upsertSnapshots(records: SnapshotRecord[]): Promise<void> {
  const now = new Date().toISOString();
  for (let i = 0; i < records.length; i += 200) {
    const chunk = records.slice(i, i + 200).map((r) => ({ ...r, fetched_at: r.fetched_at ?? now }));
    const { error } = await db
      .from("platform_snapshots")
      .upsert(chunk, { onConflict: "snapshot_date,source,company_id,program_id,coaching_type,window_key" });
    if (error) throw new Error(`platform_snapshots upsert failed: ${error.message}`);
  }
}

export async function loadCompanies(ids?: number[]): Promise<PlatformCompanyRow[]> {
  let q = db.from("platform_companies").select("*").order("name");
  if (ids) {
    if (ids.length === 0) return [];
    q = q.in("company_id", ids);
  }
  const { data, error } = await q;
  if (error) throw new Error(isMissingTable(error.message) ? MIGRATION_HINT : `platform_companies read failed: ${error.message}`);
  return (data ?? []) as PlatformCompanyRow[];
}

/**
 * Met à jour les entreprises vues cette nuit. `complete` = les deux appels
 * (human et ai) ont réussi : seulement alors une absence compte pour la
 * détection des entreprises expirées (un run en échec ne prouve rien).
 */
export async function upsertCompanies(
  seen: Map<number, { name: string; human_users: number | null; ai_users: number | null; subscription_method: string | null }>,
  complete: boolean,
): Promise<void> {
  const existing = await loadCompanies();
  const byId = new Map(existing.map((c) => [c.company_id, c]));
  const now = new Date().toISOString();
  // Deux upserts aux colonnes homogènes : supabase-js met à NULL une colonne
  // absente d'une partie des objets d'un même lot.
  const rows: Array<Record<string, unknown>> = [];
  const missing: Array<Record<string, unknown>> = [];
  for (const [id, s] of seen) {
    const prev = byId.get(id);
    rows.push({
      company_id: id,
      name: s.name,
      has_human: (s.human_users ?? 0) > 0 || (!!prev?.has_human && s.human_users === null),
      has_ai: (s.ai_users ?? 0) > 0 || (!!prev?.has_ai && s.ai_users === null),
      human_users: s.human_users ?? prev?.human_users ?? null,
      ai_users: s.ai_users ?? prev?.ai_users ?? null,
      subscription_method: s.subscription_method ?? prev?.subscription_method ?? null,
      last_seen_at: now,
      missing_since: null,
      missing_runs: 0,
    });
  }
  if (complete) {
    for (const c of existing) {
      if (seen.has(c.company_id)) continue;
      missing.push({
        company_id: c.company_id,
        name: c.name,
        missing_since: c.missing_since ?? now,
        missing_runs: (c.missing_runs ?? 0) + 1,
      });
    }
  }
  for (const batch of [rows, missing]) {
    for (let i = 0; i < batch.length; i += 200) {
      const { error } = await db.from("platform_companies").upsert(batch.slice(i, i + 200), { onConflict: "company_id" });
      if (error) throw new Error(`platform_companies upsert failed: ${error.message}`);
    }
  }
}

export async function upsertPrograms(companyId: number, programs: RawProgram[]): Promise<void> {
  if (programs.length === 0) return;
  const now = new Date().toISOString();
  const rows = programs.map((p) => ({
    program_id: p.program_id,
    company_id: companyId,
    program_name: p.program_name,
    coaching_type: p.coaching_type,
    launched: p.launched,
    start_date: p.start_date,
    end_date: p.end_date,
    is_archived: p.is_archived,
    last_seen_at: now,
  }));
  const { error } = await db.from("platform_programs").upsert(rows, { onConflict: "program_id" });
  if (error) throw new Error(`platform_programs upsert failed: ${error.message}`);
}

export async function loadLinks(clientId?: string): Promise<CompanyLink[]> {
  let q = db.from("client_platform_companies").select("company_id, client_id, method, linked_by, linked_at");
  if (clientId) q = q.eq("client_id", clientId);
  const { data, error } = await q;
  if (error) throw new Error(isMissingTable(error.message) ? MIGRATION_HINT : `client_platform_companies read failed: ${error.message}`);
  return (data ?? []) as CompanyLink[];
}

export type ProgramRow = RawProgram & { company_id: number; last_seen_at: string | null };

export async function loadPrograms(companyIds: number[]): Promise<ProgramRow[]> {
  if (companyIds.length === 0) return [];
  const { data, error } = await db.from("platform_programs").select("*").in("company_id", companyIds);
  if (error) throw new Error(`platform_programs read failed: ${error.message}`);
  return (data ?? []) as ProgramRow[];
}

export async function loadProgramLinks(clientId: string): Promise<Array<{ program_id: number; client_program_id: string; method: string; linked_by: string | null }>> {
  const { data, error } = await db.from("platform_program_links").select("program_id, client_program_id, method, linked_by").eq("client_id", clientId);
  if (error) throw new Error(`platform_program_links read failed: ${error.message}`);
  return (data ?? []) as Array<{ program_id: number; client_program_id: string; method: string; linked_by: string | null }>;
}

const SNAPSHOT_COLUMNS = "snapshot_date, source, company_id, program_id, coaching_type, window_key, window_start, window_end, payload, fetched_at";

/** Garde la ligne la plus récente par clé (source, entreprise, programme, type, fenêtre). */
function latestPerKey(rows: SnapshotRow[]): SnapshotRow[] {
  const out = new Map<string, SnapshotRow>();
  for (const r of rows) {
    const k = `${r.source}|${r.company_id}|${r.program_id}|${r.coaching_type}|${r.window_key}`;
    const cur = out.get(k);
    if (!cur || r.snapshot_date > cur.snapshot_date || (r.snapshot_date === cur.snapshot_date && r.fetched_at > cur.fetched_at)) out.set(k, r);
  }
  return [...out.values()];
}

/**
 * Snapshots utiles au calcul d'un client : la dernière valeur de chaque clé
 * sur 16 jours (nuit + dernier lundi), et les snapshots nocturnes d'il y a
 * environ 28 jours (tendances : vélocité des crédits, users en pause).
 */
export async function loadClientSnapshots(companyIds: number[], today: string): Promise<{ latest: SnapshotRow[]; past: SnapshotRow[] }> {
  if (companyIds.length === 0) return { latest: [], past: [] };
  const recent: SnapshotRow[] = [];
  for (const id of companyIds) {
    const { data, error } = await db
      .from("platform_snapshots")
      .select(SNAPSHOT_COLUMNS)
      .eq("company_id", id)
      .gte("snapshot_date", addDays(today, -16))
      .order("snapshot_date", { ascending: false })
      .limit(1000);
    if (error) throw new Error(`platform_snapshots read failed: ${error.message}`);
    recent.push(...((data ?? []) as SnapshotRow[]));
  }
  const { data: pastData, error: pastErr } = await db
    .from("platform_snapshots")
    .select(SNAPSHOT_COLUMNS)
    .in("company_id", companyIds)
    .eq("source", "kpi")
    .eq("program_id", 0)
    .eq("window_key", "all")
    .gte("snapshot_date", addDays(today, -32))
    .lte("snapshot_date", addDays(today, -24))
    .order("snapshot_date", { ascending: true })
    .limit(500);
  if (pastErr) throw new Error(`platform_snapshots read failed: ${pastErr.message}`);
  // Le plus proche de J-28 par (entreprise, type).
  const target = addDays(today, -28);
  const pastBest = new Map<string, SnapshotRow>();
  for (const r of (pastData ?? []) as SnapshotRow[]) {
    const k = `${r.company_id}|${r.coaching_type}`;
    const cur = pastBest.get(k);
    const dist = (d: string) => Math.abs(Date.parse(d) - Date.parse(target));
    if (!cur || dist(r.snapshot_date) < dist(cur.snapshot_date)) pastBest.set(k, r);
  }
  return { latest: latestPerKey(recent), past: [...pastBest.values()] };
}

/**
 * Dernière valeur de chaque clé pour plusieurs entreprises d'un coup, sur les
 * mêmes 16 jours que la fiche (export et outil get_platform_companies).
 */
export async function loadLatestSnapshots(companyIds: number[], today: string): Promise<SnapshotRow[]> {
  const chunks: number[][] = [];
  for (let i = 0; i < companyIds.length; i += 25) chunks.push(companyIds.slice(i, i + 25));
  const loaded = await Promise.all(
    chunks.map(async (ids) => {
      const rows: SnapshotRow[] = [];
      // Supabase rend 1000 lignes au plus par requête : pagination sur l'id.
      for (let from = 0; ; from += 1000) {
        const { data, error } = await db
          .from("platform_snapshots")
          .select(SNAPSHOT_COLUMNS)
          .in("company_id", ids)
          .gte("snapshot_date", addDays(today, -16))
          .order("id")
          .range(from, from + 999);
        if (error) throw new Error(isMissingTable(error.message) ? MIGRATION_HINT : `platform_snapshots read failed: ${error.message}`);
        rows.push(...((data ?? []) as SnapshotRow[]));
        if ((data ?? []).length < 1000) return latestPerKey(rows);
      }
    }),
  );
  return loaded.flat();
}

/** Dernier snapshot nocturne d'avant `today` de chaque entreprise, par `company_id|type` (16 jours au plus). */
export async function loadLastPayloads(companyIds: number[], today: string): Promise<Map<string, unknown>> {
  const out = new Map<string, unknown>();
  for (let i = 0; i < companyIds.length; i += 25) {
    const { data, error } = await db
      .from("platform_snapshots")
      .select("company_id, coaching_type, payload, snapshot_date")
      .in("company_id", companyIds.slice(i, i + 25))
      .eq("source", "kpi")
      .eq("program_id", 0)
      .eq("window_key", "all")
      .gte("snapshot_date", addDays(today, -16))
      .lt("snapshot_date", today)
      .order("snapshot_date", { ascending: false })
      .limit(1000);
    if (error) throw new Error(`platform_snapshots read failed: ${error.message}`);
    for (const r of (data ?? []) as Array<{ company_id: number; coaching_type: string; payload: unknown }>) {
      const k = `${r.company_id}|${r.coaching_type}`;
      if (!out.has(k)) out.set(k, r.payload);
    }
  }
  return out;
}

/** Types de coaching d'une entreprise, d'après le dernier appel nocturne. Inconnu = human. */
export function companyTypes(c: Pick<PlatformCompanyRow, "has_human" | "has_ai"> | undefined): CoachingType[] {
  if (!c || (!c.has_human && !c.has_ai)) return ["human"];
  const out: CoachingType[] = [];
  if (c.has_human) out.push("human");
  if (c.has_ai) out.push("ai");
  return out;
}

/** Purges de rétention (plan §7) : journal des appels à 90 jours. */
export async function purgeOldCalls(today: string): Promise<void> {
  const { error } = await db.from("platform_api_calls").delete().lt("at", `${addDays(today, -90)}T00:00:00Z`);
  if (error) console.warn("[platform/store] purge failed:", error.message);
}

/**
 * Rétention des snapshots (plan §7) : les snapshots nocturnes (fenêtre "all",
 * niveau entreprise) sont gardés 180 jours, puis un par semaine (le lundi).
 * Balaye les 30 jours qui précèdent la limite, pour rattraper une nuit manquée.
 * Les snapshots hebdo (fenêtres, ratings, programmes) sont gardés.
 */
export async function purgeOldSnapshots(today: string): Promise<void> {
  const dates: string[] = [];
  for (let i = 181; i <= 210; i++) {
    const d = addDays(today, -i);
    if (new Date(`${d}T12:00:00Z`).getUTCDay() !== 1) dates.push(d);
  }
  const { error } = await db
    .from("platform_snapshots")
    .delete()
    .eq("source", "kpi")
    .eq("program_id", 0)
    .eq("window_key", "all")
    .in("snapshot_date", dates);
  if (error) console.warn("[platform/store] snapshot purge failed:", error.message);
}
