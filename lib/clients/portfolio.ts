import { programStatusOf, programTypeOf } from "./types";
import type { Billing, ClientFieldValue, ClientProgram, Health, HealthLabel, HealthPhase, HealthPillar, InsightAction, Insights, ProgramStatus, TypeCoaching } from "./types";
import type { AdoptionMode, AdoptionProgram, ClientAdoption, ConsumptionInfo, Potential, PotentialLevel, RatingsWindow } from "./adoption-types";
import { HEALTH_WEIGHTS } from "./adoption-types";
import { composeHealth, type AdoptionForHealth } from "./health-compose";
import { relationshipOf } from "./health";
import { resolveContractEnd, type ContractEnd } from "./lifecycle";
import { toClientTier, type ClientTier } from "./tier";

// Vue portefeuille (/clients) : une ligne compacte par fiche client, calculée
// côté serveur pour ne pas envoyer les jsonb complets (health, insights) au
// navigateur. Logique pure, sans I/O.

export type PortfolioAction = Pick<InsightAction, "title" | "owner" | "due" | "priority">;

// Un programme d'un compte (Knowledge > Program scope), pour le dépliant de la
// liste et la vue Programs : statut, type, risque IA, prochaine action taggée
// sur le programme, usage plateforme des programmes plateforme reliés.
export type PortfolioProgram = {
  id: string;
  name: string;
  status: ProgramStatus | null;
  type: TypeCoaching | null;
  risk: "watch" | "at_risk" | null;
  next_action: PortfolioAction | null;
  open_actions: number;
  usage: { enrolled: number; started: number; sessions_per_user: number | null; platform_programs: number } | null;
  // Santé du programme (plan §10, détail par programme) : 40 % relation du
  // compte + 40 % usage du programme (démarrés vs 80 %, sessions par user vs 4,8)
  // + 20 % satisfaction du compte. null sans programme plateforme relié.
  health: number | null;
  end_date: string | null;
};

// Score de priorité (plan csm-metrics-adoption §11, repris du Sheet CSM) :
// (100 - Health) + 15 par alerte d'usage ouverte (3 au plus) + 20 si
// renouvellement dans les 90 jours + 20 si un programme est à risque + jusqu'à
// 20 selon le facturé de l'année (part du plus gros compte du portefeuille).
export type PortfolioPriority = {
  score: number;
  parts: { health: number; alerts: number; renewal: number; program_risk: number; revenue: number };
};
export type ChurnRisk = "high" | "medium" | "low";

export type ClientPortfolioItem = {
  id: string;
  hubspot_deal_id: string;
  hubspot_company_id: string | null;
  company_name: string;
  owner_email: string | null;
  owner_name: string | null;
  am_email: string | null;
  am_name: string | null;
  cs_email: string | null;
  cs_name: string | null;
  closedwon_at: string;
  enrichment_status: "pending" | "awaiting_meetings" | "running" | "done" | "error";
  am_cs_notified_at: string | null;
  // Fin de contrat retenue (resolveContractEnd) : date HubSpot, sinon celle
  // trouvée dans les échanges. null = HubSpot non lu (cf. hubspotError de la réponse).
  contract_end: ContractEnd | null;
  // Facturé de l'année en cours (onglet "Historique" du sheet revenue).
  billed_current_year: number | null;
  // Facturé lifetime (colonne "Total" du même onglet).
  billed_lifetime: number | null;
  billing_matched: boolean;
  health: {
    score: number;
    label: HealthLabel;
    trend: Health["trend"] | null;
    phase: HealthPhase | null;
    // Usage plateforme visible pour l'utilisateur seulement (réglage
    // platform_adoption) : piliers du health composé, détail au survol.
    pillars?: HealthPillar[];
    model?: Health["model"];
    blended_score?: number | null;
    relationship_score?: number;
  } | null;
  // Score Potentiel (clients.adoption), même règle de visibilité.
  potential: { score: number | null; level: PotentialLevel | null } | null;
  programs: PortfolioProgram[] | null;
  // Rempli par withPriority (besoin du portefeuille entier pour la part revenu).
  priority: PortfolioPriority | null;
  // Élevé si Health < 40, ou < 70 avec un renouvellement dans les 90 jours.
  churn_risk: ChurnRisk | null;
  // Jours avant la fin de contrat (HubSpot live, sinon usage, sinon estimation de la santé).
  renewal_days: number | null;
  // Alertes d'usage ouvertes et non mises en pause (usage visible seulement).
  open_alerts: number | null;
  // Note des 90 derniers jours retenue pour la satisfaction (usage visible seulement).
  session_rating: { avg: number; count: number } | null;
  // Rythme de consommation du contrat (colonne Consumption pace de la maquette A1).
  // used : crédits ou licences utilisés, connu même sans total acheté.
  pace: { pace: number | null; used_pct: number | null; elapsed_pct: number | null; used: number | null; ai_only: boolean; note: string | null } | null;
  // Alertes d'usage ouvertes et non mises en pause, par type (tuiles Low
  // activation, Under-consuming, Upsell signal).
  alert_kinds: string[] | null;
  // Deals d'expansion ouverts (Prospection ou Sales) sur la société, lus le lundi.
  expansion: { count: number; amount: number } | null;
  // Fiche reliée à un compte de la plateforme Coachello : label "Not linked"
  // dans la colonne Status. null = usage pas visible pour l'utilisateur, ou
  // liens illisibles (migration platform_adoption.sql pas appliquée).
  platform_linked: boolean | null;
  top_risk: string | null;
  // Dernier contact connu (engagement HubSpot ou meeting Claap), calculé avec
  // la santé : colonne Last touch de la vue avancée. null si santé pas calculée
  // ou aucune activité datée.
  last_contact: { at: string; source: "hubspot" | "claap" | null } | null;
  next_action: PortfolioAction | null;
  open_actions: number;
  next_billing_date: string | null;
  next_billing_set_by: string | null;
  next_billing_set_at: string | null;
  // Importance du compte fixée par l'équipe (cf. lib/clients/tier.ts).
  tier: ClientTier | null;
  // Logo de la société (bucket client-logos, cf. lib/clients/logos.ts) ; null = initiales.
  logo_url: string | null;
};

// Pas de montant : la liste affiche le facturé du sheet revenue, pas le deal HubSpot.
export type DealContractInfo = { contractEnd: string | null };

// Sous-ensemble des colonnes `clients` lues par la route de liste.
export type PortfolioSourceRow = {
  id: string;
  hubspot_deal_id: string;
  hubspot_company_id: string | null;
  company_name: string;
  owner_email: string | null;
  owner_name: string | null;
  am_email: string | null;
  am_name: string | null;
  cs_email: string | null;
  cs_name: string | null;
  closedwon_at: string;
  billing: Billing | null;
  health: Health | null;
  insights: Insights | null;
  enrichment_status: ClientPortfolioItem["enrichment_status"];
  am_cs_notified_at: string | null;
  // fields_json.planning.fin_contrat_le, lu seul (cf. route de liste).
  contract_end_field?: ClientFieldValue | null;
  next_billing_date?: string | null;
  next_billing_set_by?: string | null;
  next_billing_set_at?: string | null;
  tier?: number | null;
  // clients.adoption->potential (migration platform_adoption.sql).
  adoption_potential?: Potential | null;
  adoption_programs?: AdoptionProgram[] | null;
  adoption_rating?: RatingsWindow | null;
  adoption_primary?: "human" | "ai" | null;
  adoption_contract_end?: string | null;
  adoption_consumption?: ConsumptionInfo | null;
  adoption_open_deals?: Array<{ amount: number | null }> | null;
  adoption_usage_score?: number | null;
  adoption_satisfaction_score?: number | null;
  adoption_themes?: ClientAdoption["themes"] | null;
  adoption_freshness?: ClientAdoption["freshness"] | null;
  adoption_computed_at?: string | null;
  programs?: ClientProgram[] | null;
};

// Anciennes fiches : drivers en texte seul, sans points. Même heuristique que
// la carte santé de la fiche (health-hero.tsx).
const NEGATIVE_LABEL = /silence|no |only one|limited|risk/i;

// Le signal qui pèse le plus contre le score : "où est le risque" en un coup d'œil.
// Health composé (usage compté) : un pilier Usage ou Satisfaction sous 40 passe
// avant les signaux de la relation.
export function topRisk(health: Health | null, usageVisible = false): string | null {
  if (!health) return null;
  if (usageVisible && health.model === "blended") {
    const weak = (health.pillars ?? [])
      .filter((p) => p.key !== "relationship" && p.score !== null && p.score < 40)
      .sort((a, b) => (a.score ?? 0) - (b.score ?? 0))[0];
    if (weak) return `Low ${weak.label.toLowerCase()} (${weak.score}/100)`;
  }
  const detailed = health.breakdown?.length ? health.breakdown : health.drivers_detail;
  if (detailed?.length) {
    const worst = detailed
      .filter((d) => d.impact === "negative" && (d.points ?? -1) < 0)
      .sort((a, b) => (a.points ?? -1) - (b.points ?? -1))[0];
    // Le ton (30 % de la relation) ne donne pas de points : négatif, il passe en tête.
    const tone = detailed.find((d) => d.signal === "tone" && d.impact === "negative" && (d.points ?? 0) === 0);
    return tone?.label ?? worst?.label ?? null;
  }
  return (health.drivers ?? []).find((l) => NEGATIVE_LABEL.test(l)) ?? null;
}

// Même ordre que la carte Next actions de la fiche (ordre de génération), pour
// que le "next step" de la liste soit la première action affichée sur la fiche.
export function openActions(insights: Insights | null): InsightAction[] {
  return (insights?.actions ?? []).filter((a) => !a.done_at);
}

export function toPortfolioItem(
  sourceRow: PortfolioSourceRow,
  deal: DealContractInfo | null,
  opts: {
    usageVisible?: boolean;
    linkedClientIds?: Set<string> | null;
    openAlerts?: Map<string, string[]> | null;
    // Réglage platform_adoption : le score affiché est recomposé à la lecture,
    // comme sur la fiche (même formule partout), avec les scores d'usage du lundi.
    mode?: AdoptionMode;
    logos?: Map<string, string>;
  } = {},
): ClientPortfolioItem {
  let row = sourceRow;
  const usage = !!opts.usageVisible;
  const adoptionLight: AdoptionForHealth | null =
    row.adoption_themes && row.adoption_freshness
      ? {
          usage_score: row.adoption_usage_score ?? null,
          satisfaction_score: row.adoption_satisfaction_score ?? null,
          themes: row.adoption_themes,
          freshness: row.adoption_freshness,
          computed_at: row.adoption_computed_at ?? new Date().toISOString(),
        }
      : null;
  if (opts.mode && row.health && typeof row.health.score === "number") row = { ...row, health: composeHealth(row.health, adoptionLight, opts.mode, null) };
  const contractEnd = deal
    ? resolveContractEnd({ contractEndDate: deal.contractEnd, closedwonAt: row.closedwon_at, conversationsField: row.contract_end_field })
    : null;
  const ratingKey = row.adoption_primary === "ai" ? "ai" : "session";
  const rating = row.adoption_rating?.ratings?.[ratingKey];
  const open = openActions(row.insights);
  const first = open[0];
  const h = row.health;
  const kinds = usage && opts.openAlerts ? opts.openAlerts.get(row.id) ?? [] : null;
  const cons = usage ? row.adoption_consumption ?? null : null;
  return {
    id: row.id,
    hubspot_deal_id: row.hubspot_deal_id,
    hubspot_company_id: row.hubspot_company_id,
    company_name: row.company_name,
    logo_url: opts.logos?.get(row.id) ?? null,
    owner_email: row.owner_email,
    owner_name: row.owner_name,
    am_email: row.am_email,
    am_name: row.am_name,
    cs_email: row.cs_email,
    cs_name: row.cs_name,
    closedwon_at: row.closedwon_at,
    enrichment_status: row.enrichment_status,
    am_cs_notified_at: row.am_cs_notified_at,
    contract_end: contractEnd,
    billed_current_year: row.billing?.matched ? row.billing.current_year_revenue ?? null : null,
    billed_lifetime: row.billing?.matched ? row.billing.total_contract_value ?? null : null,
    billing_matched: !!row.billing?.matched,
    health:
      h && typeof h.score === "number"
        ? {
            score: h.score,
            label: h.label,
            trend: h.trend ?? null,
            phase: h.phase ?? null,
            ...(usage && h.pillars?.length
              ? { pillars: h.pillars, model: h.model, blended_score: h.blended_score ?? null, relationship_score: h.relationship_score }
              : {}),
          }
        : null,
    potential: usage && row.adoption_potential ? { score: row.adoption_potential.score, level: row.adoption_potential.level } : null,
    platform_linked: usage && opts.linkedClientIds ? opts.linkedClientIds.has(row.id) : null,
    programs: portfolioPrograms(row, usage),
    priority: null,
    churn_risk: null,
    renewal_days: renewalDays(contractEnd?.date ?? null, usage ? row.adoption_contract_end ?? null : null, h),
    open_alerts: kinds ? kinds.filter((k) => k !== "upsell_signal").length : null,
    alert_kinds: kinds,
    expansion: usage && Array.isArray(row.adoption_open_deals) ? { count: row.adoption_open_deals.length, amount: row.adoption_open_deals.reduce((s, d) => s + (d.amount ?? 0), 0) } : null,
    pace: cons
      ? {
          pace: cons.credits_total ? cons.pace : null,
          used_pct: cons.credits_total ? cons.used_pct : null,
          elapsed_pct: cons.credits_total ? cons.elapsed_pct : null,
          used: cons.credits_used,
          ai_only: row.adoption_primary === "ai",
          note: cons.note ?? null,
        }
      : null,
    session_rating: usage && rating && rating.avg !== null && rating.count > 0 ? { avg: rating.avg, count: rating.count } : null,
    top_risk: topRisk(h, usage),
    last_contact: h?.last_contact_at ? { at: h.last_contact_at, source: h.last_contact_source ?? null } : null,
    next_action: first ? { title: first.title, owner: first.owner ?? null, due: first.due ?? null, priority: first.priority } : null,
    open_actions: open.length,
    next_billing_date: row.next_billing_date ?? null,
    next_billing_set_by: row.next_billing_set_by ?? null,
    next_billing_set_at: row.next_billing_set_at ?? null,
    tier: toClientTier(row.tier),
  };
}

const DAY = 86_400_000;

/** Jours avant la fin de contrat : HubSpot live, sinon le calcul d'usage, sinon l'estimation stockée avec la santé. */
function renewalDays(hubspotEnd: string | null, adoptionEnd: string | null, h: Health | null): number | null {
  const end = hubspotEnd ?? adoptionEnd;
  if (end) {
    const t = Date.parse(end);
    if (Number.isFinite(t)) return Math.ceil((t - Date.now()) / DAY);
  }
  const d = h?.phase?.days_to_contract_end;
  if (typeof d !== "number") return null;
  const since = h?.computed_at ? Math.floor((Date.now() - Date.parse(h.computed_at)) / DAY) : 0;
  return d - (Number.isFinite(since) ? since : 0);
}

function portfolioPrograms(row: PortfolioSourceRow, usageVisible: boolean): PortfolioProgram[] | null {
  if (!Array.isArray(row.programs)) return null;
  const open = openActions(row.insights);
  const platform = usageVisible ? row.adoption_programs ?? [] : [];
  const relScore = row.health && typeof row.health.score === "number" ? relationshipOf(row.health).score : null;
  const satScore = usageVisible ? row.adoption_satisfaction_score ?? null : null;
  return row.programs.map((p) => {
    const acts = open.filter((a) => a.program_id === p.id);
    const linked = platform.filter((x) => x.client_program_id === p.id && x.usage);
    const enrolled = linked.reduce((s, x) => s + (x.usage?.enrolled ?? 0), 0);
    const started = linked.reduce((s, x) => s + (x.usage?.started ?? 0), 0);
    const sessions = linked.reduce((s, x) => s + (x.usage?.avg_sessions_per_started ?? 0) * (x.usage?.started ?? 0), 0);
    const risk = p.fields.risk?.value;
    return {
      id: p.id,
      name: p.name,
      status: programStatusOf(p),
      type: programTypeOf(p.fields),
      risk: risk === "watch" || risk === "at_risk" ? risk : null,
      next_action: acts[0] ? { title: acts[0].title, owner: acts[0].owner ?? null, due: acts[0].due ?? null, priority: acts[0].priority } : null,
      open_actions: acts.length,
      usage: linked.length ? { enrolled, started, sessions_per_user: started ? Math.round((sessions / started) * 10) / 10 : null, platform_programs: linked.length } : null,
      health: linked.length && enrolled >= 5 ? programHealth(relScore, started / enrolled, started ? sessions / started : null, satScore) : null,
      end_date: typeof p.fields.end_date?.value === "string" ? (p.fields.end_date.value as string) : null,
    };
  });
}

/** Santé d'un programme : même formule que le compte, l'usage étant celui du programme. */
function programHealth(rel: number | null, startRate: number, sessionsPerUser: number | null, sat: number | null): number | null {
  const activation = Math.round(Math.min(100, (startRate / 0.8) * 100));
  const depth = sessionsPerUser !== null ? Math.round(Math.min(100, (sessionsPerUser / 4.8) * 100)) : null;
  const usageScore = depth !== null ? Math.round((activation + depth) / 2) : activation;
  const parts: Array<[number | null, number]> = [
    [rel, HEALTH_WEIGHTS.relationship],
    [usageScore, HEALTH_WEIGHTS.usage],
    [sat, HEALTH_WEIGHTS.satisfaction],
  ];
  const w = parts.reduce((s, [v, k]) => s + (v !== null ? k : 0), 0);
  if (!w) return null;
  return Math.round(parts.reduce((s, [v, k]) => s + (v !== null ? v * k : 0), 0) / w);
}

export function churnRiskOf(health: number | null, renewalDays: number | null): ChurnRisk | null {
  if (health === null) return null;
  const renewalSoon = renewalDays !== null && renewalDays >= 0 && renewalDays <= 90;
  if (health < 40 || (health < 70 && renewalSoon)) return "high";
  if (health < 70) return "medium";
  return "low";
}

/** Priorité et risque de churn de chaque compte (la part revenu se rapporte au plus gros compte de la liste). */
export function withPriority(items: ClientPortfolioItem[]): ClientPortfolioItem[] {
  const maxBilled = Math.max(0, ...items.map((c) => c.billed_current_year ?? 0));
  return items.map((c) => {
    const health = c.health?.score ?? null;
    const renewalSoon = c.renewal_days !== null && c.renewal_days >= 0 && c.renewal_days <= 90;
    const parts = {
      health: 100 - (health ?? 50),
      alerts: 15 * Math.min(3, c.open_alerts ?? 0),
      renewal: renewalSoon ? 20 : 0,
      program_risk: (c.programs ?? []).some((p) => p.risk === "at_risk" && p.status !== "turned_off") ? 20 : 0,
      revenue: maxBilled > 0 ? Math.round(((c.billed_current_year ?? 0) / maxBilled) * 20) : 0,
    };
    const score = parts.health + parts.alerts + parts.renewal + parts.program_risk + parts.revenue;
    return { ...c, priority: { score, parts }, churn_risk: churnRiskOf(health, c.renewal_days) };
  });
}

/**
 * Priorité d'un programme (vue Programs, outil get_portfolio_priorities) :
 * priorité de son compte + 25 s'il est à risque (10 en Watch) + 15 si sa
 * prochaine action est pour cette semaine + 5 en set up ou POC, avec les
 * raisons affichées.
 */
export function programPriority(p: PortfolioProgram, c: ClientPortfolioItem): { score: number; reasons: string[] } {
  const reasons: string[] = [];
  let score = c.priority?.score ?? 0;
  if (p.risk === "at_risk") {
    score += 25;
    reasons.push("Program at risk");
  } else if (p.risk === "watch") {
    score += 10;
    reasons.push("Program on watch");
  }
  if (p.next_action?.due === "this_week") {
    score += 15;
    reasons.push("Action due this week");
  }
  if (p.status === "set_up" || p.status === "poc") {
    score += 5;
    reasons.push(p.status === "poc" ? "In POC" : "Being set up");
  }
  if (c.churn_risk === "high") reasons.push("Account churn risk");
  else if (c.health?.label === "red") reasons.push("Account at risk");
  if (c.renewal_days !== null && c.renewal_days >= 0 && c.renewal_days <= 90) reasons.push(`Renewal in ${c.renewal_days} days`);
  if ((c.open_alerts ?? 0) > 0) reasons.push(`${c.open_alerts} usage alert${(c.open_alerts ?? 0) > 1 ? "s" : ""}`);
  return { score, reasons };
}
