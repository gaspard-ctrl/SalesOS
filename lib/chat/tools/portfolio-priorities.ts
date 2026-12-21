/**
 * get_portfolio_priorities : les priorités du portefeuille client, comme la
 * liste et le Dashboard de /clients (même chargement :
 * lib/clients/portfolio-load.ts, même calcul : lib/clients/portfolio.ts).
 * Comptes triés par score de priorité avec sa décomposition et le risque de
 * churn, ou programmes tous comptes confondus triés par priorité de programme.
 * Rien n'est recalculé ni écrit.
 *
 * Accès : comme /clients, tout utilisateur voit tous les comptes (mine_only
 * pour les siens) ; alertes d'usage, usage par programme et note des 90 jours
 * seulement si l'usage plateforme est visible (réglage platform_adoption :
 * shadow = admins, on = tous). Source agents : "clients".
 */

import type Anthropic from "@anthropic-ai/sdk";
import { loadPortfolio } from "@/lib/clients/portfolio-load";
import { programPriority } from "@/lib/clients/portfolio";
import { PROGRAM_STATUS_LABELS } from "@/lib/clients/types";
import { adoptionVisible, loadAdoptionMode } from "@/lib/platform/mode";
import type { ToolModule } from "./types";
import { viewer } from "./viewer";

const COACHING: Record<string, string> = { humain: "Human", hybride: "Hybrid", ia: "AI" };

function appUrl(path: string): string {
  const base = (process.env.NEXT_PUBLIC_APP_URL || "").replace(/\/$/, "");
  return base ? `${base}${path}` : path;
}

const defs: Anthropic.Tool[] = [
  {
    name: "get_portfolio_priorities",
    description:
      "Priorités du portefeuille client de CoachelloHQ, comme la liste et le Dashboard de /clients. view='accounts' (défaut) : comptes triés par SCORE DE PRIORITÉ = (100 - health) + 15 par alerte d'usage ouverte (3 au plus) + 20 si renouvellement dans les 90 jours + 20 si un programme est à risque + jusqu'à 20 selon le facturé de l'année (part du plus gros compte), avec la décomposition, le RISQUE DE CHURN (high si health < 40, ou < 70 avec renouvellement dans les 90 jours), les jours avant la fin de contrat, et les programmes du compte (statut, risque, prochaine action, usage plateforme). " +
      "view='programs' : un programme par ligne, tous comptes confondus, trié par priorité de programme = priorité du compte + 25 s'il est à risque (10 en Watch) + 15 si sa prochaine action est pour cette semaine + 5 en set up ou POC, avec les raisons ('priorités de la semaine'). Programmes arrêtés exclus sauf include_turned_off. " +
      "Passe mine_only pour les comptes de l'utilisateur (owner, AM ou CS), limit pour le nombre de lignes (défaut 15). Source : fiches CoachelloHQ (santé, programmes, Next actions), sheet revenue (facturé), HubSpot (fin de contrat, lue en live), usage plateforme (alertes, usage par programme ; admins seulement en mode shadow). Le risque d'un programme est un jugement IA tiré des échanges, pas une mesure d'usage.",
    input_schema: {
      type: "object" as const,
      properties: {
        view: { type: "string", enum: ["accounts", "programs"], description: "accounts (défaut) ou programs." },
        mine_only: { type: "boolean", description: "Seulement les comptes de l'utilisateur (owner, AM ou CS)." },
        limit: { type: "number", description: "Nombre de lignes, défaut 15, max 60." },
        include_turned_off: { type: "boolean", description: "view=programs : inclure les programmes arrêtés." },
      },
      required: [],
    },
  },
];

const handlers: ToolModule["handlers"] = {
  get_portfolio_priorities: async (input, ctx) => {
    ctx.onProgress("Ranking the client portfolio…");
    const v = await viewer(ctx);
    const usageVisible = adoptionVisible(await loadAdoptionMode(), v.isAdmin);
    if (input.mine_only === true && !ctx.userEmail) return "Impossible d'appliquer mine_only : email de l'utilisateur inconnu. Relance sans mine_only.";
    const res = await loadPortfolio({ ownerEmail: input.mine_only === true ? ctx.userEmail : null, withHubspot: true, usageVisible });
    if (!res.ok) return `Erreur lecture du portefeuille : ${res.error}`;
    const limit = Math.max(1, Math.min(60, Number(input.limit) || 15));
    const note = [
      res.hubspotError ? `HubSpot illisible (${res.hubspotError}) : fins de contrat estimées depuis la santé, renouvellements possiblement incomplets.` : null,
      usageVisible ? null : "Usage plateforme non visible pour cet utilisateur : alertes d'usage et usage par programme non comptés.",
    ].filter(Boolean);

    if (input.view === "programs") {
      const rows = res.clients
        .flatMap((c) => (c.programs ?? []).map((p) => ({ p, c, ...programPriority(p, c) })))
        .filter((r) => input.include_turned_off === true || r.p.status !== "turned_off")
        .sort((a, b) => b.score - a.score);
      return JSON.stringify({
        source: "CoachelloHQ /clients, Dashboard (Priorities this week, All programs)",
        count: rows.length,
        programs: rows.slice(0, limit).map((r) => ({
          program: r.p.name,
          account: r.c.company_name,
          account_url: appUrl(`/clients/${r.c.id}?tab=knowledge#k-program`),
          priority: r.score,
          reasons: r.reasons,
          status: r.p.status ? PROGRAM_STATUS_LABELS[r.p.status] : null,
          type: r.p.type ? COACHING[r.p.type] ?? r.p.type : null,
          risk: r.p.risk,
          next_action: r.p.next_action,
          platform_usage: r.p.usage,
          account_health: r.c.health ? { score: r.c.health.score, label: r.c.health.label } : null,
        })),
        notes: note.length ? note : undefined,
      });
    }

    const accounts = [...res.clients].sort((a, b) => (b.priority?.score ?? 0) - (a.priority?.score ?? 0));
    return JSON.stringify({
      source: "CoachelloHQ /clients, liste (tri Priority)",
      count: accounts.length,
      accounts: accounts.slice(0, limit).map((c) => ({
        account: c.company_name,
        url: appUrl(`/clients/${c.id}`),
        tier: c.tier,
        priority: c.priority,
        churn_risk: c.churn_risk,
        health: c.health ? { score: c.health.score, label: c.health.label, model: c.health.model ?? "relationship" } : null,
        renewal_days: c.renewal_days,
        open_usage_alerts: c.open_alerts,
        session_rating_90d: c.session_rating,
        billed_current_year: c.billed_current_year,
        linked_to_platform: c.platform_linked,
        am: c.am_name ?? c.am_email,
        cs: c.cs_name ?? c.cs_email,
        programs: (c.programs ?? [])
          .filter((p) => p.status !== "turned_off")
          .map((p) => ({ name: p.name, status: p.status ? PROGRAM_STATUS_LABELS[p.status] : null, risk: p.risk, next_action: p.next_action?.title ?? null, platform_usage: p.usage })),
      })),
      notes: note.length ? note : undefined,
    });
  },
};

export const portfolioPrioritiesTools: ToolModule = { defs, handlers };
