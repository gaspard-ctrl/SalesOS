// Client de l'API CSM de la plateforme Coachello (plan csm-metrics-adoption §3
// et §6.2). Seul point du code qui appelle la plateforme : les écrans et les
// agents lisent la base, jamais l'API.
//
// Garde-fous (engagement pris auprès du dev plateforme, "don't over use it") :
//   - appels séquentiels, 300 ms entre deux, timeout 30 s (45 s pour un appel
//     complet sans company_id), 1 retry sur timeout, erreur réseau ou 5xx ;
//   - disjoncteur : 3 échecs d'affilée, plus aucun appel dans ce run ;
//   - 401 / 403 : aucun retry, erreur dédiée (clé révoquée ou périmètre changé) ;
//   - plafond dur de 800 appels par jour (heure de Paris), vérifié avant chaque
//     appel à partir du journal platform_api_calls ;
//   - chaque appel est journalisé (endpoint, paramètres, statut, durée), sans
//     jamais la clé.
// Clé : env PLATFORM_KPI_API_KEY (+ PLATFORM_API_BASE_URL optionnelle).

import { db } from "@/lib/db";
import type { CoachingType, RawKpiRow, RawProgram, RawRatings } from "./normalize";
import { parisToday } from "./windows";

export const PLATFORM_DAILY_CAP = 800;
const TIMEOUT_MS = 30_000;
const FULL_TIMEOUT_MS = 45_000;
const PAUSE_MS = 300;
const RETRY_DELAY_MS = 2_000;
const BREAKER_THRESHOLD = 3;

export class PlatformAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PlatformAuthError";
  }
}
export class PlatformBreakerError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PlatformBreakerError";
  }
}
export class PlatformCapError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PlatformCapError";
  }
}

export function platformConfig(): { baseUrl: string; key: string } | null {
  const key = process.env.PLATFORM_KPI_API_KEY?.trim();
  if (!key) return null;
  const baseUrl = (process.env.PLATFORM_API_BASE_URL?.trim() || "https://api.coachello.io/api/super-admin/csm").replace(/\/+$/, "");
  return { baseUrl, key };
}

export type KpiParams = {
  coaching_type: CoachingType;
  company_id?: number;
  program_id?: number;
  start_date?: string | null;
  end_date?: string | null;
};

export type PlatformApi = {
  kpi(params: KpiParams): Promise<RawKpiRow[]>;
  programs(companyId: number): Promise<RawProgram[]>;
  ratings(companyId: number, range?: { start_date?: string | null; end_date?: string | null }): Promise<RawRatings>;
  /** Appels faits par ce client (succès et échecs). */
  calls(): number;
};

/** Début du jour à Paris, en ISO UTC (borne du plafond journalier). */
function parisDayStartIso(): string {
  const today = parisToday();
  // Minuit Paris = 23:00 ou 22:00 UTC la veille : on prend l'offset du moment.
  const probe = new Date(`${today}T12:00:00Z`);
  const parisNoon = new Date(probe.toLocaleString("en-US", { timeZone: "Europe/Paris" }));
  const offsetMs = parisNoon.getTime() - new Date(probe.toLocaleString("en-US", { timeZone: "UTC" })).getTime();
  return new Date(Date.parse(`${today}T00:00:00Z`) - offsetMs).toISOString();
}

export async function callsToday(): Promise<number> {
  const { count, error } = await db
    .from("platform_api_calls")
    .select("id", { count: "exact", head: true })
    .gte("at", parisDayStartIso());
  if (error) throw new Error(`platform_api_calls unreadable: ${error.message}`);
  return count ?? 0;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function query(params: Record<string, string | number | null | undefined>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === null || v === undefined || v === "") continue;
    sp.set(k, String(v));
  }
  const s = sp.toString();
  return s ? `?${s}` : "";
}

/**
 * Client API. `log: false` (scripts à blanc) : ni journal ni plafond en base,
 * seulement le plafond local `maxCalls`.
 */
export function createPlatformApi(opts: { runId?: string | null; log?: boolean; maxCalls?: number } = {}): PlatformApi {
  const cfg = platformConfig();
  const log = opts.log !== false;
  let calls = 0;
  let consecutiveFailures = 0;
  let lastCallAt = 0;
  // Compteur du jour relu en base tous les 50 appels (un autre run peut tourner).
  let todayBase: number | null = null;
  let sinceCheck = 0;

  async function checkCap() {
    if (opts.maxCalls !== undefined && calls >= opts.maxCalls) {
      throw new PlatformCapError(`Local cap reached (${opts.maxCalls} calls)`);
    }
    if (!log) return;
    if (todayBase === null || sinceCheck >= 50) {
      todayBase = await callsToday();
      sinceCheck = 0;
    }
    if (todayBase + sinceCheck >= PLATFORM_DAILY_CAP) {
      throw new PlatformCapError(`Daily cap reached (${PLATFORM_DAILY_CAP} platform API calls today)`);
    }
  }

  async function journal(endpoint: string, params: Record<string, unknown>, status: number | null, durationMs: number, error: string | null) {
    if (!log) return;
    const { error: e } = await db.from("platform_api_calls").insert({
      run_id: opts.runId ?? null,
      endpoint,
      params,
      status,
      duration_ms: durationMs,
      error: error ? error.slice(0, 500) : null,
    });
    if (e) console.warn("[platform/api] call not journaled:", e.message);
  }

  async function request<T>(endpoint: string, path: string, params: Record<string, string | number | null | undefined>, timeoutMs: number): Promise<T> {
    if (!cfg) throw new PlatformAuthError("PLATFORM_KPI_API_KEY is not set");
    if (consecutiveFailures >= BREAKER_THRESHOLD) {
      throw new PlatformBreakerError(`Stopped after ${BREAKER_THRESHOLD} failed calls in a row`);
    }
    const url = `${cfg.baseUrl}${path}${query(params)}`;
    const logged = Object.fromEntries(Object.entries(params).filter(([, v]) => v !== null && v !== undefined && v !== ""));

    for (let attempt = 0; attempt < 2; attempt++) {
      await checkCap();
      const wait = lastCallAt + PAUSE_MS - Date.now();
      if (wait > 0) await sleep(wait);
      const started = Date.now();
      lastCallAt = started;
      calls++;
      sinceCheck++;
      let status: number | null = null;
      try {
        const res = await fetch(url, {
          headers: { "X-API-Key": cfg.key, Accept: "application/json" },
          signal: AbortSignal.timeout(timeoutMs),
          cache: "no-store",
        });
        status = res.status;
        lastCallAt = Date.now();
        if (res.status === 401 || res.status === 403) {
          await journal(endpoint, logged, status, Date.now() - started, `HTTP ${res.status}`);
          consecutiveFailures = BREAKER_THRESHOLD;
          throw new PlatformAuthError(`Platform API refused the key (HTTP ${res.status}) on ${endpoint}`);
        }
        if (!res.ok) {
          const body = (await res.text().catch(() => "")).slice(0, 200);
          await journal(endpoint, logged, status, Date.now() - started, `HTTP ${res.status} ${body}`);
          if (res.status >= 500 && attempt === 0) {
            await sleep(RETRY_DELAY_MS);
            continue;
          }
          consecutiveFailures++;
          throw new Error(`Platform API ${endpoint}: HTTP ${res.status}${body ? ` ${body}` : ""}`);
        }
        const json = (await res.json()) as T;
        await journal(endpoint, logged, status, Date.now() - started, null);
        consecutiveFailures = 0;
        return json;
      } catch (e) {
        if (e instanceof PlatformAuthError || e instanceof PlatformCapError) throw e;
        const msg = e instanceof Error ? e.message : String(e);
        const isHttp = /^Platform API .*HTTP \d+/.test(msg);
        if (isHttp) throw e;
        // Timeout ou erreur réseau.
        lastCallAt = Date.now();
        await journal(endpoint, logged, status, Date.now() - started, msg);
        if (attempt === 0) {
          await sleep(RETRY_DELAY_MS);
          continue;
        }
        consecutiveFailures++;
        throw new Error(`Platform API ${endpoint}: ${msg}`);
      }
    }
    consecutiveFailures++;
    throw new Error(`Platform API ${endpoint}: failed after retry`);
  }

  return {
    async kpi(p) {
      const full = p.company_id === undefined;
      const res = await request<{ metrics?: RawKpiRow[] }>(
        "kpi-metrics",
        "/kpi-metrics",
        {
          coaching_type: p.coaching_type,
          company_id: p.company_id,
          program_id: p.program_id,
          start_date: p.start_date,
          end_date: p.end_date,
        },
        full ? FULL_TIMEOUT_MS : TIMEOUT_MS,
      );
      return Array.isArray(res.metrics) ? res.metrics : [];
    },
    async programs(companyId) {
      const res = await request<{ programs?: RawProgram[] }>("programs", `/company/${companyId}/programs`, {}, TIMEOUT_MS);
      return Array.isArray(res.programs) ? res.programs : [];
    },
    async ratings(companyId, range) {
      return request<RawRatings>("ratings", `/company/${companyId}/ratings`, { start_date: range?.start_date, end_date: range?.end_date }, TIMEOUT_MS);
    },
    calls: () => calls,
  };
}
