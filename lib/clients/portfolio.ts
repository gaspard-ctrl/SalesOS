import { programStatusOf, programTypeOf } from "./types";
import type { Billing, ClientFieldValue, ClientProgram, Health, HealthLabel, HealthPhase, HealthPillar, InsightAction, Insights, ProgramStatus, TypeCoaching } from "./types";
import type { AdoptionMode, AdoptionProgram, ClientAdoption, ConsumptionInfo, Potential, PotentialLevel, RatingsWindow } from "./adoption-types";
import { accountPrograms, programActions, stoppedAfterOne, type ProgramScore } from "./platform-programs";
import { composeHealth, type AdoptionForHealth } from "./health-compose";
import { relationshipOf } from "./health";
import { resolveContractEnd, type ContractEnd } from "./lifecycle";
import { toClientTier, type ClientTier } from "./tier";
import { sumUsage, type CoachingType, type UsageCounts } from "@/lib/platform/normalize";
import { parisToday } from "@/lib/platform/windows";

// Vue portefeuille (/clients) : une ligne compacte par fiche client, calculée
// côté serveur pour ne pas envoyer les jsonb complets (health, insights) au
// navigateur. Logique pure, sans I/O.

export type PortfolioAction = Pick<InsightAction, "title" | "why" | "owner" | "due" | "priority">;

// Un programme des échanges (Knowledge > Program scope), pour le score de
// priorité du compte (risque IA), la recherche et l'outil agent : statut, type,
// risque, prochaine action taggée sur le programme, usage des programmes
// plateforme qui lui correspondent. Aucun écran de /clients ne le liste.
export type PortfolioProgram = {
  id: string;
  name: string;
  status: ProgramStatus | null;
  type: TypeCoaching | null;
  risk: "watch" | "at_risk" | null;
  next_action: PortfolioAction | null;
  open_actions: number;
  usage: { enrolled: number; started: number; sessions_per_user: number | null; platform_programs: number } | null;
};

// Un programme de la PLATEFORME, pour le dépliant de la liste et le Dashboard
// (décision d'Arthur du 2026-12-21) : santé, trois chiffres et la prochaine
// action si elle est propre au programme.
export type PortfolioPlatformProgram = {
  id: number;
  name: string;
  type: CoachingType;
  start_date: string | null;
  enrolled: number;
  started: number;
  sessions_per_user: number | null;
  // Arrêtés après une seule session, parmi les démarrés. null en AI (pas mesuré).
  stopped_after_one: number | null;
  score: ProgramScore;
  // Programme des échanges qui lui correspond (Knowledge > Program scope).
  scope_program: string | null;
  // Risque lu par l'IA dans les échanges sur ce programme.
  risk: "watch" | "at_risk" | null;
  next_action: PortfolioAction | null;
  open_actions: number;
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
  // Programmes de la plateforme avec des inscrits, le plus d'inscrits d'abord.
  // null = usage pas visible, ou compte pas relié à la plateforme.
  platform_programs: PortfolioPlatformProgram[] | null;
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
  // billing = subscription_method de la plateforme (license, credit...), le (i) de la colonne.
  pace: { pace: number | null; used_pct: number | null; elapsed_pct: number | null; used: number | null; ai_only: boolean; note: string | null; billing: string | null } | null;
  // Alertes d'usage ouvertes et non mises en pause, par type (tuiles Low
  // activation, Under-consuming, Upsell signal).
  alert_kinds: string[] | null;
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
    ...portfolioPrograms(row, usage),
    priority: null,
    churn_risk: null,
    renewal_days: renewalDays(contractEnd?.date ?? null, usage ? row.adoption_contract_end ?? null : null, h),
    open_alerts: kinds ? kinds.filter((k) => k !== "upsell_signal").length : null,
    alert_kinds: kinds,
    pace: cons
      ? {
          pace: cons.credits_total ? cons.pace : null,
          used_pct: cons.credits_total ? cons.used_pct : null,
          elapsed_pct: cons.credits_total ? cons.elapsed_pct : null,
          used: cons.credits_used,
          ai_only: row.adoption_primary === "ai",
          note: cons.note ?? null,
          billing: cons.subscription_method ?? null,
        }
      : null,
    session_rating: usage && rating && rating.avg !== null && rating.count > 0 ? { avg: rating.avg, count: rating.count } : null,
    top_risk: topRisk(h, usage),
    last_contact: h?.last_contact_at ? { at: h.last_contact_at, source: h.last_contact_source ?? null } : null,
    next_action: toAction(first),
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

function toAction(a: InsightAction | undefined): PortfolioAction | null {
  return a ? { title: a.title, why: a.why, owner: a.owner ?? null, due: a.due ?? null, priority: a.priority } : null;
}

function portfolioPrograms(row: PortfolioSourceRow, usageVisible: boolean): Pick<ClientPortfolioItem, "programs" | "platform_programs"> {
  const open = openActions(row.insights);
  const relationship = row.health && typeof row.health.score === "number" ? relationshipOf(row.health).score : null;
  const today = parisToday();
  const scored = usageVisible && row.adoption_programs ? accountPrograms({ programs: row.adoption_programs, clientPrograms: row.programs, companyName: row.company_name, relationship, today }) : null;
  const siblings = (scored ?? []).map((x) => x.p);
  return {
    platform_programs:
      scored?.map(({ p, name, score }) => {
        const u = p.usage as UsageCounts;
        const acts = programActions(p, siblings, open, row.company_name);
        return {
          id: p.program_id,
          name,
          type: p.coaching_type,
          start_date: p.start_date,
          enrolled: u.enrolled,
          started: u.started,
          sessions_per_user: u.avg_sessions_per_started,
          stopped_after_one: stoppedAfterOne(p.coaching_type, u),
          score,
          scope_program: p.client_program_name,
          risk: riskOf((row.programs ?? []).find((c) => c.id === p.client_program_id)),
          next_action: toAction(acts[0]),
          open_actions: acts.length,
        };
      }) ?? null,
    programs: Array.isArray(row.programs) ? row.programs.map((p) => scopeProgram(p, open, siblings)) : null,
  };
}

function riskOf(p: ClientProgram | undefined): "watch" | "at_risk" | null {
  const risk = p?.fields.risk?.value;
  return risk === "watch" || risk === "at_risk" ? risk : null;
}

function scopeProgram(p: ClientProgram, open: InsightAction[], platform: AdoptionProgram[]): PortfolioProgram {
  const acts = open.filter((a) => a.program_id === p.id);
  const linked = platform.filter((x) => x.client_program_id === p.id);
  const u = sumUsage(linked.map((x) => x.usage as UsageCounts));
  return {
    id: p.id,
    name: p.name,
    status: programStatusOf(p),
    type: programTypeOf(p.fields),
    risk: riskOf(p),
    next_action: toAction(acts[0]),
    open_actions: acts.length,
    usage: u ? { enrolled: u.enrolled, started: u.started, sessions_per_user: u.avg_sessions_per_started, platform_programs: linked.length } : null,
  };
}

export function churnRiskOf(health: number | null, renewalDays: number | null): ChurnRisk | null {
  if (health === null) return null;
  const renewalSoon = renewalDays !== null && renewalDays >= 0 && renewalDays <= 90;
  if (health < 40 || (health < 70 && renewalSoon)) return "high";
  if (health < 70) return "medium";
  return "low";
}

const isAtRisk = (p: PortfolioProgram) => p.risk === "at_risk" && p.status !== "turned_off";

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
      program_risk: (c.programs ?? []).some(isAtRisk) ? 20 : 0,
      revenue: maxBilled > 0 ? Math.round(((c.billed_current_year ?? 0) / maxBilled) * 20) : 0,
    };
    const score = parts.health + parts.alerts + parts.renewal + parts.program_risk + parts.revenue;
    return { ...c, priority: { score, parts }, churn_risk: churnRiskOf(health, c.renewal_days) };
  });
}

/**
 * Priorité d'un programme de la plateforme (Dashboard, outil
 * get_portfolio_priorities) : priorité de son compte, son propre risque lu dans
 * les échanges (25 à risque, 10 en Watch), + 15 si sa prochaine action est pour
 * cette semaine, avec les raisons affichées. `p` null = le compte entier.
 * Le risque ne compte qu'une fois : le plus fort entre celui du programme et les
 * 20 points déjà dans le score du compte (demande d'Arthur du 2026-12-21, un
 * programme à risque en rapportait 45). Le maximum, et pas "25 sans les 20" :
 * sinon un programme en Watch du même compte (20 + 10) passerait devant lui.
 */
export function programPriority(p: PortfolioPlatformProgram | null, c: ClientPortfolioItem): { score: number; reasons: string[] } {
  const reasons: string[] = [];
  const accountRisk = c.priority?.parts.program_risk ?? 0;
  const ownRisk = p?.risk === "at_risk" ? 25 : p?.risk === "watch" ? 10 : 0;
  let score = (c.priority?.score ?? 0) - accountRisk + Math.max(accountRisk, ownRisk);
  if (p && p.score.health !== null && p.score.health < 70) reasons.push(`${Math.round((p.started / p.enrolled) * 100)}% started`);
  if (p?.risk === "at_risk") reasons.push("Program at risk");
  else if (p?.risk === "watch") reasons.push("Program on watch");
  if (p?.next_action?.due === "this_week") {
    score += 15;
    reasons.push("Action due this week");
  }
  if (c.churn_risk === "high") reasons.push("Account churn risk");
  else if (c.health?.label === "red") reasons.push("Account at risk");
  if (c.renewal_days !== null && c.renewal_days >= 0 && c.renewal_days <= 90) reasons.push(`Renewal in ${c.renewal_days} days`);
  if ((c.open_alerts ?? 0) > 0) reasons.push(`${c.open_alerts} usage alert${(c.open_alerts ?? 0) > 1 ? "s" : ""}`);
  return { score, reasons };
}

export type ProgramRow = { p: PortfolioPlatformProgram; c: ClientPortfolioItem; priority: number; reasons: string[] };

/** Programmes de la plateforme, tous comptes confondus, par priorité (à égalité, la santé la plus basse d'abord). */
export function rankedPrograms(clients: ClientPortfolioItem[]): ProgramRow[] {
  return clients
    .flatMap((c) =>
      (c.platform_programs ?? []).map((p) => {
        const { score, reasons } = programPriority(p, c);
        return { p, c, priority: score, reasons };
      }),
    )
    .sort((a, b) => b.priority - a.priority || (a.p.score.health ?? 101) - (b.p.score.health ?? 101) || b.p.enrolled - a.p.enrolled);
}

const shortDay = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" });

// Alertes d'usage sans chiffre au niveau du compte, dites en clair.
const ALERT_FACT: Record<string, string> = {
  slow_start: "Users wait too long before their first session",
  low_recent_activity: "Few users active lately",
  no_session_21d: "No session for 21 days",
  paused_rising: "More and more paused users",
  low_rating: "Low ratings",
  rating_drop: "Ratings are dropping",
  credits_expiring: "Unused credits expire soon",
  expired_on_platform: "Account no longer on the platform",
};

/**
 * Pourquoi ce compte est une priorité, en faits lisibles sans connaître le
 * score (Arthur, 2026-12-21 : "on comprend pas les infos" devant "On watch ·
 * Under-consuming"). Trois au plus : contact, contrat, programme à risque,
 * usage, puis la raison principale de la santé. Des dates plutôt que des
 * compteurs de jours : ceux des textes IA et de la santé datent de leur calcul.
 */
function priorityFacts(c: ClientPortfolioItem, p: PortfolioPlatformProgram | null): string[] {
  const facts: string[] = [];
  const lastAt = c.last_contact ? Date.parse(c.last_contact.at) : NaN;
  const silent = Number.isFinite(lastAt) && Date.now() - lastAt > 30 * DAY;
  if (silent && c.last_contact) facts.push(`No contact since ${shortDay(c.last_contact.at)}`);
  if (c.renewal_days !== null && c.renewal_days >= 0 && c.renewal_days <= 90) {
    const left = c.renewal_days === 0 ? "today" : `in ${c.renewal_days} day${c.renewal_days > 1 ? "s" : ""}`;
    facts.push(c.contract_end?.date ? `Contract ends ${shortDay(c.contract_end.date)}, ${left}` : `Contract ends ${left}`);
  }
  const atRisk = p?.risk === "at_risk" ? p.name : (c.programs ?? []).find(isAtRisk)?.name;
  if (atRisk) facts.push(`Program at risk: ${atRisk}`);

  const kinds = new Set(c.alert_kinds ?? []);
  if (kinds.has("under_consumption")) {
    const { used_pct: used, elapsed_pct: elapsed } = c.pace ?? {};
    facts.push(used != null && elapsed != null ? `${Math.round(used)}% of credits used, ${Math.round(elapsed)}% of the contract elapsed` : "Credits used too slowly");
  }
  if (kinds.has("low_activation")) {
    const enrolled = (c.platform_programs ?? []).reduce((n, x) => n + x.enrolled, 0);
    const started = (c.platform_programs ?? []).reduce((n, x) => n + x.started, 0);
    // L'alerte porte sur les inscrits récents : le total du compte peut être bon.
    facts.push(enrolled > 0 && started / enrolled <= 0.5 ? `${started} of ${enrolled} users started` : "Few recent sign-ups have started");
  }
  for (const [kind, fact] of Object.entries(ALERT_FACT)) if (kinds.has(kind)) facts.push(fact);

  // Déjà dit plus haut, avec une date ou un chiffre.
  const said = !c.top_risk || /without contact|silence/i.test(c.top_risk) || (/^Low usage/.test(c.top_risk) && facts.length > 0);
  if (!said && c.top_risk) facts.push(c.top_risk);
  return facts.slice(0, 3);
}

export type AccountPriorityRow = {
  c: ClientPortfolioItem;
  // Programme le plus urgent du compte, s'il a une raison à lui (à risque, en
  // Watch, action de la semaine). Sert au score et au choix de l'action.
  p: PortfolioPlatformProgram | null;
  priority: number;
  why: string[];
  next_action: PortfolioAction | null;
};

/**
 * Priorités de la semaine : une par COMPTE (Arthur, 2026-12-21). Le score est
 * celui de son programme le plus urgent, ou du compte si aucun programme n'a de
 * raison propre (même score alors). L'action est la première du compte, sauf si
 * seule celle du programme est pour cette semaine. À égalité, la santé la plus
 * basse d'abord. Un compte aux meetings pas encore confirmés n'y entre pas : rien
 * n'est analysé, son score ne reposerait que sur la santé par défaut (50).
 */
export function weeklyPriorities(clients: ClientPortfolioItem[], limit: number): AccountPriorityRow[] {
  return clients
    .filter((c) => c.enrichment_status !== "awaiting_meetings")
    .map((c): AccountPriorityRow => {
      const p = rankedPrograms([c]).find((r) => r.p.risk || r.p.next_action?.due === "this_week")?.p ?? null;
      const own = p?.next_action?.due === "this_week" && c.next_action?.due !== "this_week" ? p.next_action : null;
      return { c, p, priority: programPriority(p, c).score, why: priorityFacts(c, p), next_action: own ?? c.next_action };
    })
    .sort((a, b) => b.priority - a.priority || (a.c.health?.score ?? 50) - (b.c.health?.score ?? 50))
    .slice(0, limit);
}
