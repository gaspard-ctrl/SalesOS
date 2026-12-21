// Liaison entreprises plateforme <-> fiches clients (plan §8) : suggestions
// par nom (lib/fuzzy-match.ts), toujours validées par un humain.

import { db } from "@/lib/db";
import { jaroWinkler, normalizeCompany } from "@/lib/fuzzy-match";
import { loadCompanies, loadLinks, type PlatformCompanyRow } from "./store";

export type PlatformCompanyOption = {
  company_id: number;
  name: string;
  human_users: number | null;
  ai_users: number | null;
  subscription_method: string | null;
  missing_runs: number;
  excluded: boolean;
  excluded_reason: string | null;
  linked_client: { id: string; name: string } | null;
  linked_here: boolean;
  match: number;
};

const SUGGEST_MIN = 0.85;

function similarity(a: string, b: string): number {
  const na = normalizeCompany(a);
  const nb = normalizeCompany(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  if (na.includes(nb) || nb.includes(na)) return 0.95;
  return Math.round(jaroWinkler(na, nb) * 100) / 100;
}

/** Toutes les entreprises plateforme, triées pour ce client : reliées, suggérées, puis le reste. */
export async function companyOptions(clientId: string): Promise<{ options: PlatformCompanyOption[]; suggested: number[] }> {
  const [companies, links, client] = await Promise.all([
    loadCompanies(),
    loadLinks(),
    db.from("clients").select("company_name, account_companies").eq("id", clientId).maybeSingle(),
  ]);
  const linkedIds = [...new Set(links.map((l) => l.client_id))];
  const { data: clientNames } = linkedIds.length
    ? await db.from("clients").select("id, company_name").in("id", linkedIds)
    : { data: [] as Array<{ id: string; company_name: string }> };
  const nameOf = new Map(((clientNames ?? []) as Array<{ id: string; company_name: string }>).map((c) => [c.id, c.company_name]));
  const linkOf = new Map(links.map((l) => [l.company_id, l.client_id]));
  const row = client.data as { company_name?: string; account_companies?: Array<{ name: string | null }> | null } | null;
  const names = [row?.company_name, ...((row?.account_companies ?? []).map((c) => c.name))].filter((n): n is string => !!n);

  const options = companies.map((c: PlatformCompanyRow) => {
    const owner = linkOf.get(c.company_id) ?? null;
    return {
      company_id: c.company_id,
      name: c.name,
      human_users: c.human_users,
      ai_users: c.ai_users,
      subscription_method: c.subscription_method,
      missing_runs: c.missing_runs,
      excluded: c.excluded,
      excluded_reason: c.excluded_reason,
      linked_client: owner ? { id: owner, name: nameOf.get(owner) ?? "Another client" } : null,
      linked_here: owner === clientId,
      match: Math.max(0, ...names.map((n) => similarity(n, c.name))),
    };
  });
  const suggested = options
    .filter((o) => !o.linked_client && !o.excluded && o.match >= SUGGEST_MIN)
    .sort((a, b) => b.match - a.match)
    .slice(0, 5)
    .map((o) => o.company_id);
  options.sort((a, b) => Number(b.linked_here) - Number(a.linked_here) || b.match - a.match || a.name.localeCompare(b.name));
  return { options, suggested };
}

export async function linkCompany(clientId: string, companyId: number, by: string): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  const { data: existing } = await db.from("client_platform_companies").select("client_id").eq("company_id", companyId).maybeSingle();
  if (existing && existing.client_id !== clientId) {
    return { ok: false, status: 409, error: "This platform account is already linked to another client. Unlink it there first." };
  }
  if (existing) return { ok: true };
  const { error } = await db.from("client_platform_companies").insert({ company_id: companyId, client_id: clientId, method: "manual", linked_by: by });
  if (error) return { ok: false, status: 500, error: error.message };
  return { ok: true };
}

export async function unlinkCompany(clientId: string, companyId: number): Promise<void> {
  await db.from("client_platform_companies").delete().eq("company_id", companyId).eq("client_id", clientId);
  // Les liens programme de cette entreprise pour ce client tombent avec.
  const { data: programs } = await db.from("platform_programs").select("program_id").eq("company_id", companyId);
  const ids = ((programs ?? []) as Array<{ program_id: number }>).map((p) => p.program_id);
  if (ids.length) await db.from("platform_program_links").delete().eq("client_id", clientId).in("program_id", ids);
}
