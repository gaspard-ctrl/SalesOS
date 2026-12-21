"use client";

import useSWR from "swr";
import type { AdoptionMode, ClientAdoption, ClientAlertRow } from "@/lib/clients/adoption-types";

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

/** Export CSV des entreprises choisies : le navigateur télécharge le fichier rendu par la route. */
export async function downloadPlatformExport(companyIds: number[]): Promise<void> {
  const res = await fetch("/api/platform/export", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ company_ids: companyIds }),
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
