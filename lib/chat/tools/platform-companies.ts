/**
 * get_platform_companies : les données plateforme brutes, une ligne par
 * entreprise de la plateforme, reliée ou non à une fiche client, ou une ligne
 * par programme (by_program, entreprises reliées seulement). Mêmes lignes
 * et mêmes chiffres que l'export CSV de l'onglet Usage (lib/platform/export.ts).
 * Complète get_client_adoption, qui ne connaît que les clients reliés.
 *
 * Accès : comme l'export. Un admin voit toutes les entreprises, un non-admin
 * celles reliées à une fiche ; réglage platform_adoption respecté (off =
 * personne, shadow = admins). Source agents : "clients".
 */

import type Anthropic from "@anthropic-ai/sdk";
import { listExportCompanies, listExportPrograms, loadPlatformExport, loadProgramExport, type ExportCompany, type PlatformExport } from "@/lib/platform/export";
import { adoptionVisible, loadAdoptionMode } from "@/lib/platform/mode";
import type { ToolModule } from "./types";
import { viewer } from "./viewer";

const DETAIL_MAX = 5;
const PROGRAM_DETAIL_MAX = 15;
const SUMMARY: Array<[key: string, name: string]> = [
  ["human.all.total_users", "human_enrolled"],
  ["human.all.users_with_atleast_a_session", "human_started"],
  ["ai.all.total_users", "ai_enrolled"],
  ["ai.all.users_with_atleast_a_session", "ai_started"],
  ["human.all.subscription_method", "subscription_method"],
  ["human.all.credits_total", "credits_purchased"],
  ["human.all.credits_used", "credits_used"],
  ["as_of", "as_of"],
];
const PROGRAM_SUMMARY: Array<[key: string, name: string]> = [
  ["total_users", "enrolled"],
  ["users_with_atleast_a_session", "started"],
  ["start_rate", "start_rate_pct"],
  ["avg_days_to_first_session", "avg_days_to_first_session"],
  ["avg_sessions_per_started_user", "sessions_per_started_user"],
  ["as_of", "as_of"],
];

const defs: Anthropic.Tool[] = [
  {
    name: "get_platform_companies",
    description:
      "Entreprises de la PLATEFORME Coachello, une ligne par entreprise, y compris, pour un admin, celles qui ne sont reliées à AUCUNE fiche client (un non-admin ne voit que les entreprises reliées ; la réponse le dit dans 'scope'). Mêmes données que l'export CSV de l'onglet Usage. Sert à : lister les entreprises de la plateforme, trouver celles non reliées, comparer leurs inscrits, démarrés et crédits, ou lire tous les chiffres bruts d'une entreprise. " +
      `Sans 'details' : résumé (inscrits, démarrés, crédits), trié par nombre d'inscrits. 'details: true' (${DETAIL_MAX} entreprises au plus, à cibler avec 'query') : toutes les colonnes de l'export (onboarding, statuts, délai avant 1re session, périodes 30 j / 90 j / contrat, notes, programmes). ` +
      `'by_program: true' : une ligne par PROGRAMME lancé avec des inscrits (mêmes données que l'export CSV par programme) : inscrits, démarrés, délai avant 1re session, sessions par user, depuis le début ; avec 'details' (${PROGRAM_DETAIL_MAX} programmes au plus) : onboarding, statuts, coachs, dates. Sert à comparer les programmes entre eux, tous clients confondus. Crédits, notes et périodes n'existent PAS par programme, et les programmes ne sont connus que pour les entreprises reliées. ` +
      "Pour les scores, les alertes et le rythme de consommation d'un client, utilise get_client_adoption. " +
      "Source : snapshots stockés de l'API plateforme (chiffres actuels chaque nuit ; notes et programmes le lundi), aucun appel live. Périodes, notes et programmes n'existent que pour les entreprises reliées à une fiche : ailleurs, leur absence n'est PAS un zéro. Sur une période, les inscrits sont ceux inscrits dans la période, pas une activité récente. Human et AI ne s'additionnent pas (une même personne peut utiliser les deux). Comptes de test possibles dans la liste.",
    input_schema: {
      type: "object" as const,
      properties: {
        query: { type: "string", description: "Nom (ou partie du nom) de l'entreprise plateforme ou du client relié, ou id plateforme. Avec 'by_program' : aussi le nom ou l'id du programme." },
        by_program: { type: "boolean", description: "Une ligne par programme au lieu d'une ligne par entreprise. 'linked' est alors ignoré." },
        linked: { type: "string", enum: ["all", "linked", "unlinked"], description: "Toutes (défaut), reliées à une fiche client, ou non reliées." },
        details: { type: "boolean", description: `Toutes les colonnes de l'export, ${DETAIL_MAX} entreprises (ou ${PROGRAM_DETAIL_MAX} programmes) au plus.` },
        limit: { type: "number", description: "Nombre de lignes du résumé, défaut 50, max 200." },
      },
      required: [],
    },
  },
];

const present = (x: unknown) => x !== null && x !== undefined;
/** Toutes les colonnes remplies d'une ligne, sous leur titre dans le CSV. */
const labelled = (columns: PlatformExport["columns"], cells: PlatformExport["rows"][number]["cells"]) =>
  Object.fromEntries(columns.filter((c) => present(cells[c.key])).map((c) => [c.label, cells[c.key]]));
const rowLimit = (raw: unknown) => Math.max(1, Math.min(200, Math.round(Number(raw)) || 50));

async function byProgram(input: Record<string, unknown>, q: string): Promise<string> {
  const scope = "Programmes lancés avec des inscrits, entreprises reliées à une fiche client. Chiffres depuis le début.";
  const { programs, without_users } = await listExportPrograms();
  const matches = programs
    .filter((p) => !q || [p.name, p.platform_name, p.company_name, p.linked_client.name].some((n) => n?.toLowerCase().includes(q)) || String(p.program_id) === q || String(p.company_id) === q)
    .sort((a, b) => b.users - a.users);
  if (matches.length === 0) return JSON.stringify({ count: 0, scope, message: "Aucun programme avec des inscrits ne correspond. Essaie une partie du nom du client ; une entreprise non reliée à une fiche n'a pas de programmes ici." });
  const details = input.details === true;
  const kept = matches.slice(0, details ? PROGRAM_DETAIL_MAX : rowLimit(input.limit));
  const { columns, rows } = await loadProgramExport(kept.map((p) => p.program_id));
  const rowOf = new Map(rows.map((r) => [r.id, r.cells]));
  const list = kept.map((p) => {
    const cells = rowOf.get(p.program_id) ?? {};
    if (details) return labelled(columns, cells);
    return { id: p.program_id, program: p.name, company: p.company_name, linked_client: p.linked_client.name, type: p.type, start_date: p.start_date, ...Object.fromEntries(PROGRAM_SUMMARY.map(([key, name]) => [name, cells[key] ?? null])) };
  });
  return JSON.stringify({ scope, programs_without_users_left_out: without_users, count: matches.length, returned: list.length, truncated: matches.length > list.length, programs: list });
}

const size = (c: ExportCompany) => Math.max(c.human_users ?? 0, c.ai_users ?? 0);

const handlers: ToolModule["handlers"] = {
  get_platform_companies: async (input, ctx) => {
    const v = await viewer(ctx);
    if (!adoptionVisible(await loadAdoptionMode(), v.isAdmin)) {
      return JSON.stringify({ error: "L'usage plateforme n'est pas visible pour cet utilisateur (réglage platform_adoption : désactivé, ou en test avec les admins)." });
    }
    const scope = v.isAdmin ? "Toutes les entreprises de la plateforme." : "Entreprises reliées à une fiche client seulement : les autres sont réservées aux admins.";
    ctx.onProgress("Reading platform companies…");
    try {
      const q = typeof input.query === "string" ? input.query.trim().toLowerCase() : "";
      if (input.by_program === true) return await byProgram(input, q);
      const matches = (await listExportCompanies({ linkedOnly: !v.isAdmin }))
        .filter((c) => !q || c.name.toLowerCase().includes(q) || !!c.linked_client?.name.toLowerCase().includes(q) || String(c.company_id) === q)
        .filter((c) => (input.linked === "linked" ? !!c.linked_client : input.linked === "unlinked" ? !c.linked_client : true))
        .sort((a, b) => size(b) - size(a));
      if (matches.length === 0) return JSON.stringify({ count: 0, scope, message: "Aucune entreprise plateforme ne correspond. Essaie une partie du nom : il diffère parfois de celui de HubSpot." });

      const details = input.details === true;
      const limit = details ? DETAIL_MAX : rowLimit(input.limit);
      const kept = matches.slice(0, limit);
      const { columns, rows } = await loadPlatformExport(kept.map((c) => c.company_id));
      const rowOf = new Map(rows.map((r) => [r.id, r.cells]));
      const companies = kept.map((c) => {
        const cells = rowOf.get(c.company_id) ?? {};
        if (details) return labelled(columns, cells);
        return {
          id: c.company_id,
          name: c.name,
          linked_client: c.linked_client?.name ?? null,
          status: c.status,
          ...Object.fromEntries(SUMMARY.map(([key, name]) => [name, cells[key] ?? null])),
        };
      });
      return JSON.stringify({ scope, count: matches.length, returned: companies.length, truncated: matches.length > companies.length, companies });
    } catch (e) {
      return JSON.stringify({ error: `Données plateforme illisibles : ${e instanceof Error ? e.message : String(e)}` });
    }
  },
};

export const platformCompaniesTools: ToolModule = { defs, handlers };
