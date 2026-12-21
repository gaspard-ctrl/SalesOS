"use client";

import useSWR from "swr";
import type { AdoptionMode, ClientAdoption, ClientAlertRow } from "@/lib/clients/adoption-types";
import { accountPrograms, type ScoredProgram } from "@/lib/clients/platform-programs";
import type { ClientRow } from "@/lib/clients/types";
import { parisToday } from "@/lib/platform/windows";

// Données et actions de l'usage plateforme côté navigateur (onglet Usage,
// carte santé, points de vigilance). Une seule clé SWR par fiche : toutes les
// vues se mettent à jour ensemble après un snooze ou une liaison.

export type PlatformLink = {
  company_id: number;
  name: string;
  method: "auto" | "manual";
  linked_by: string | null;
  linked_at: string;
  human_users: number | null;
  ai_users: number | null;
  missing_runs: number;
};

export type AdoptionResponse = {
  mode: AdoptionMode;
  visible: boolean;
  is_admin: boolean;
  key_configured: boolean;
  adoption: ClientAdoption | null;
  alerts: ClientAlertRow[];
  links: PlatformLink[];
  last_manual: { started_at: string; status: string } | null;
  cooldown_ms: number;
  setup_error: string | null;
};

export async function fetcher<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? `HTTP ${res.status}`);
  }
  return res.json() as Promise<T>;
}

export function adoptionKey(clientId: string): string {
  return `/api/clients/${clientId}/adoption`;
}

export function useClientAdoption(clientId: string, opts: { poll?: boolean } = {}) {
  return useSWR<AdoptionResponse>(adoptionKey(clientId), fetcher, {
    revalidateOnFocus: false,
    dedupingInterval: 10_000,
    refreshInterval: opts.poll ? 5_000 : 0,
  });
}

/**
 * Knowledge > Program scope : programmes de la plateforme avec des inscrits,
 * rapprochés de ceux des échanges. `platform` null = usage pas visible, ou compte
 * pas relié à la plateforme. `platformOnly` = sans équivalent dans les échanges.
 */
export function usePlatformPrograms(client: ClientRow): { platform: ScoredProgram[] | null; platformOnly: ScoredProgram[]; isAdmin: boolean; reload: () => void } {
  const { data, mutate } = useClientAdoption(client.id);
  const platform =
    data?.visible && data.links.length > 0 && data.adoption
      ? accountPrograms({ programs: data.adoption.programs, clientPrograms: client.programs, companyName: client.company_name, relationship: null, today: parisToday() })
      : null;
  return { platform, platformOnly: (platform ?? []).filter((x) => !x.p.client_program_id || x.p.orphan_link), isAdmin: !!data?.is_admin, reload: () => void mutate() };
}

async function send<T>(url: string, method: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(json.error ?? `HTTP ${res.status}`);
  return json;
}

export function snoozeAlert(clientId: string, alertId: string, days: number) {
  return send<{ ok: true }>(`/api/clients/${clientId}/alerts`, "POST", { alert_id: alertId, days });
}

export function refreshUsage(clientId: string) {
  return send<{ ok: true }>(`/api/clients/${clientId}/adoption/refresh`, "POST");
}

export function linkPlatformCompany(clientId: string, companyId: number) {
  return send<{ ok: true; collecting: boolean }>(`/api/clients/${clientId}/platform-links`, "POST", { company_id: companyId });
}

export function unlinkPlatformCompany(clientId: string, companyId: number) {
  return send<{ ok: true }>(`/api/clients/${clientId}/platform-links`, "DELETE", { company_id: companyId });
}

export function linkPlatformProgram(clientId: string, programId: number, clientProgramId: string | null) {
  return send<{ ok: true }>(`/api/clients/${clientId}/platform-programs`, "POST", { program_id: programId, client_program_id: clientProgramId });
}

/** Export CSV des entreprises ou des programmes choisis : le navigateur télécharge le fichier rendu par la route. */
export async function downloadPlatformExport(by: "company" | "program", ids: number[]): Promise<void> {
  const res = await fetch("/api/platform/export", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(by === "program" ? { program_ids: ids } : { company_ids: ids }),
  });
  if (!res.ok) {
    const json = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(json.error ?? `HTTP ${res.status}`);
  }
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement("a");
  a.href = url;
  a.download = /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") ?? "")?.[1] ?? "platform-data.csv";
  a.click();
  URL.revokeObjectURL(url);
}
