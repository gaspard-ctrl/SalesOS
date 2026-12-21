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
import { rankedPrograms, weeklyPriorities } from "@/lib/clients/portfolio";
import { PROGRAM_STATUS_LABELS } from "@/lib/clients/types";
import { adoptionVisible, loadAdoptionMode } from "@/lib/platform/mode";
import type { ToolModule } from "./types";
import { viewer } from "./viewer";

function appUrl(path: string): string {
  const base = (process.env.NEXT_PUBLIC_APP_URL || "").replace(/\/$/, "");
  return base ? `${base}${path}` : path;
}

const defs: Anthropic.Tool[] = [
  {
    name: "get_portfolio_priorities",
    description:
      "Priorités du portefeuille client de CoachelloHQ, comme la liste et le Dashboard de /clients. view='accounts' (défaut) : comptes triés par SCORE DE PRIORITÉ = (100 - health) + 15 par alerte d'usage ouverte (3 au plus) + 20 si renouvellement dans les 90 jours + 20 si un programme est à risque + jusqu'à 20 selon le facturé de l'année (part du plus gros compte), avec la décomposition, le RISQUE DE CHURN (high si health < 40, ou < 70 avec renouvellement dans les 90 jours), les jours avant la fin de contrat, et les programmes du compte : ceux de la plateforme (platform_programs, comme le dépliant de la liste : santé, inscrits, démarrés, sessions) et ceux des échanges (programs_from_conversations : statut, risque, prochaine action). " +
      "view='programs' : un programme de la PLATEFORME par ligne, tous comptes confondus (santé, inscrits, démarrés, sessions), trié par priorité de programme = priorité du compte + son risque lu dans les échanges (25 à risque, 10 en Watch ; le plus fort entre lui et les 20 points de risque déjà dans le score du compte, jamais les deux) + 15 si sa prochaine action est pour cette semaine, avec les raisons ; plus priorities_this_week (une ligne par COMPTE, avec sa santé, why = les raisons en clair, next_action = quoi faire, pourquoi, qui et quand ; program = son programme le plus urgent, seulement s'il est à risque, en Watch ou a une action cette semaine, sinon null ; sans les comptes aux meetings pas encore confirmés) et les comptes sans programme sur la plateforme. Un programme pas encore lancé n'est connu que des échanges : view='accounts' ou get_client. " +
      "Passe mine_only pour les comptes de l'utilisateur (owner, AM ou CS), limit pour le nombre de lignes (défaut 15). Source : fiches CoachelloHQ (santé, programmes, Next actions), sheet revenue (facturé), HubSpot (fin de contrat, lue en live), usage plateforme (alertes, usage par programme ; admins seulement en mode shadow). Le risque d'un programme est un jugement IA tiré des échanges, pas une mesure d'usage.",
    input_schema: {
      type: "object" as const,
      properties: {
        view: { type: "string", enum: ["accounts", "programs"], description: "accounts (défaut) ou programs." },
        mine_only: { type: "boolean", description: "Seulement les comptes de l'utilisateur (owner, AM ou CS)." },
        limit: { type: "number", description: "Nombre de lignes, défaut 15, max 60." },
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
      const rows = rankedPrograms(res.clients);
      return JSON.stringify({
        source: "CoachelloHQ /clients, Dashboard (All programs, triés par priorité)",
        count: rows.length,
        programs: rows.slice(0, limit).map((r) => ({
          program: r.p.name,
          account: r.c.company_name,
          account_url: appUrl(`/clients/${r.c.id}?tab=usage&program=${r.p.id}`),
          priority: r.priority,
          reasons: r.reasons,
          type: r.p.type,
          health: r.p.score.health,
          usage_score: r.p.score.usage,
          not_scored_because: r.p.score.reason ?? undefined,
          enrolled: r.p.enrolled,
          started: r.p.started,
          sessions_per_user: r.p.sessions_per_user,
          matching_program_from_conversations: r.p.scope_program,
          risk_from_conversations: r.p.risk,
          next_action: r.p.next_action,
          account_health: r.c.health ? { score: r.c.health.score, label: r.c.health.label } : null,
        })),
        // Bloc "Priorities this week" du Dashboard : une ligne par compte.
        priorities_this_week: weeklyPriorities(res.clients, 6).map((r) => ({ account: r.c.company_name, account_health: r.c.health?.score ?? null, priority: r.priority, why: r.why, program: r.p?.name ?? null, next_action: r.next_action })),
        accounts_without_platform_program: res.clients.filter((c) => !c.platform_programs?.length).map((c) => c.company_name),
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
        // Dépliant de la liste : programmes de la plateforme.
        platform_programs: (c.platform_programs ?? []).map((p) => ({
          name: p.name,
          type: p.type,
          health: p.score.health,
          usage_score: p.score.usage,
          not_scored_because: p.score.reason ?? undefined,
          enrolled: p.enrolled,
          started: p.started,
          sessions_per_user: p.sessions_per_user,
          stopped_after_one_session: p.stopped_after_one,
          next_action: p.next_action?.title ?? null,
        })),
        programs_from_conversations: (c.programs ?? [])
          .filter((p) => p.status !== "turned_off")
          .map((p) => ({ name: p.name, status: p.status ? PROGRAM_STATUS_LABELS[p.status] : null, risk: p.risk, next_action: p.next_action?.title ?? null, platform_usage: p.usage })),
      })),
      notes: note.length ? note : undefined,
    });
  },
};

export const portfolioPrioritiesTools: ToolModule = { defs, handlers };
