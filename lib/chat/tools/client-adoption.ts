/**
 * get_client_adoption : l'usage plateforme d'un client (onglet Usage de la
 * fiche), ou du portefeuille entier pour un admin. Lit le calcul stocké
 * (clients.adoption, refait par lib/platform/sync.ts : chiffres la nuit, scores le lundi) et les
 * alertes ouvertes (client_alerts) : mêmes chiffres que l'écran, jamais
 * d'appel à l'API plateforme.
 *
 * Accès : même règle que l'écran (réglage platform_adoption) : off = personne,
 * shadow = admins seulement, on = tous. Le portefeuille est réservé aux admins
 * (règle de lib/chat/tools/viewer.ts). Source agents : "clients".
 */

import type Anthropic from "@anthropic-ai/sdk";
import { db } from "@/lib/db";
import { normalizeCompany, pickBestFuzzy } from "@/lib/fuzzy-match";
import { SEVERITY_LABEL, bySeverity, isSnoozed, type ClientAdoption, type ClientAlertRow, type ScoreComponent, type ThemeScore } from "@/lib/clients/adoption-types";
import { relationshipOf } from "@/lib/clients/health";
import { accountPrograms, resolveProgramLinks, isActiveProgram, stoppedAfterOne } from "@/lib/clients/platform-programs";
import type { ClientProgram, Health } from "@/lib/clients/types";
import { billingMode } from "@/lib/platform/billing";
import { adoptionVisible, loadAdoptionMode } from "@/lib/platform/mode";
import { DEFAULT_PERIOD, isPeriodKey, parisToday, windowLabel, type PeriodKey } from "@/lib/platform/windows";
import { completedOf, type CoachingType, type UsageCounts } from "@/lib/platform/normalize";
import type { ToolModule } from "./types";
import { viewer } from "./viewer";
import { loadPortfolio } from "@/lib/clients/portfolio-load";

const SOURCE =
  "CoachelloHQ, données de la plateforme Coachello (API CSM) stockées : chiffres d'usage relus chaque nuit (03:00 Paris), notes, programmes et SCORES (usage, satisfaction, health) recalculés chaque lundi seulement. Un chiffre peut donc avoir bougé depuis le score. Aucun appel live.";
const NOT_COVERED =
  "Pas couvert : crédits et satisfaction par programme (niveau entreprise seulement), split role-play / AI coach, activité récente réelle (users actifs sur 30 jours, dernière session, complétion : champs demandés à la plateforme, pas encore livrés), drop-off par numéro de session, commentaires des notes, impact (objectifs, skills), découpage par division ou label.";

function appUrl(path: string): string {
  const base = (process.env.NEXT_PUBLIC_APP_URL || "").replace(/\/$/, "");
  return base ? `${base}${path}` : path;
}

function slimComponent(c: ScoreComponent) {
  return {
    label: c.label,
    measure: c.value_text,
    score: c.status === "scored" ? c.score : null,
    status: c.status,
    weight: c.weight,
    rule: c.target_text,
    window: c.window_text || null,
    note: c.reason ?? null,
  };
}

function slimTheme(t: ThemeScore) {
  return { score: t.score, not_scored_because: t.skipped ?? null, measures_available: t.coverage ?? null, components: t.components.map(slimComponent) };
}

// allTime = false : fenêtre d30 / d90 / contract, où les statuts plateforme
// ne suivent pas la cohorte d'inscription (cf. completedOf) : non rendus.
function slimUsage(u: UsageCounts | null | undefined, allTime = true) {
  if (!u) return null;
  return {
    enrolled: u.enrolled,
    // 0 alors que des users ont démarré = onboarding pas suivi (AI pur), pas un vrai 0.
    onboarding: u.started > 0 && !u.onboarding.started ? null : { opened: u.onboarding.started, finished: u.onboarding.completed },
    started: u.started,
    left_to_start: Math.max(0, u.enrolled - u.started),
    start_rate_pct: u.enrolled ? Math.round((u.started / u.enrolled) * 1000) / 10 : null,
    started_within_30d_of_enrollment: u.engaged_30d,
    stopped_after_one_session: u.single_session,
    came_back_after_first_session: Math.max(0, u.started - (u.single_session ?? 0)),
    avg_days_to_first_session: u.avg_days_to_first,
    avg_sessions_per_started_user: u.avg_sessions_per_started,
    sessions_held_estimated: u.avg_sessions_per_started !== null ? Math.round(u.started * u.avg_sessions_per_started) : null,
    coaching_status: allTime ? coachingStatus(u) : undefined,
    // Facturé à l'usage (license_used, post_billing) : pas de total mais un
    // utilisé, à garder (avant : coupé dès que le total manquait).
    credits: u.credits.total || u.credits.used ? u.credits : null,
    subscription_method: u.subscription_method,
    billing: billingMode(u.subscription_method),
    active_30d: u.active_30d,
    last_session_at: u.last_session_at,
    sessions: u.sessions.allocated !== null || u.sessions.completed !== null ? u.sessions : null,
  };
}

/** Statuts du parcours (All time) : Completed = coaching terminé, taux sur la population des statuts. */
function coachingStatus(u: UsageCounts) {
  const d = completedOf(u);
  return d ? { completed: d.completed, completed_pct: Math.round((d.completed / d.of) * 1000) / 10, ongoing: d.ongoing, paused: d.paused, users_with_a_status: d.of } : null;
}

function periodBlock(a: ClientAdoption, type: CoachingType, period: PeriodKey) {
  const w = a.usage[type]?.[period];
  return w ? { window: windowLabel(w.window, a.today), fetched_at: w.fetched_at, ...slimUsage(w.usage, period === "all") } : null;
}

function healthBlock(h: Health | null) {
  if (!h) return null;
  return {
    score: h.score,
    label: h.label,
    model: h.model ?? "relationship",
    relationship_score: h.relationship_score ?? h.score,
    score_with_usage_shadow: h.model === "shadow" ? h.blended_score ?? null : undefined,
    pillars: (h.pillars ?? []).map((p) => ({ pillar: p.label, score: p.score, weight: p.weight, effective_weight: p.effective_weight, contribution: p.contribution, not_scored_because: p.skipped ?? null })),
    formula: "Health = 40% Relationship + 40% Usage + 20% Satisfaction (poids redistribués si un pilier n'a pas de donnée). En mode shadow, le score affiché reste la relation seule.",
  };
}

function alertsBlock(alerts: ClientAlertRow[]) {
  return [...alerts].sort(bySeverity).map((a) => ({
    alert: a.payload?.label ?? a.kind,
    theme: a.theme,
    severity: a.severity,
    level: SEVERITY_LABEL[a.severity] ?? a.severity,
    detail: a.payload?.detail ?? null,
    what_to_do: a.payload?.advice ?? null,
    condition: a.payload?.condition ?? null,
    first_seen_at: a.first_seen_at,
    snoozed_until: isSnoozed(a) ? a.snoozed_until : null,
    snoozed_by: isSnoozed(a) ? a.snoozed_by : null,
  }));
}

function detail(a: ClientAdoption, health: Health | null, alerts: ClientAlertRow[], period: PeriodKey, clientId: string, name: string, clientPrograms: ClientProgram[] | null) {
  const other: CoachingType = a.primary_type === "human" ? "ai" : "human";
  // Mêmes programmes, noms et santé que la liste /clients et l'onglet Usage.
  const scored = new Map(
    accountPrograms({ programs: a.programs, clientPrograms, companyName: name, relationship: health ? relationshipOf(health).score : null, today: parisToday() }).map((x) => [x.p.program_id, x]),
  );
  const programs = resolveProgramLinks(a.programs, clientPrograms, name);
  return {
    client: name,
    client_url: appUrl(`/clients/${clientId}?tab=usage`),
    platform_accounts: a.companies.map((c) => ({ id: c.company_id, name: c.name, expired_on_platform: c.missing_runs >= 2 })),
    scored_on: a.primary_type === "human" ? "human coaching" : "AI coaching",
    health: healthBlock(health),
    usage_score: a.usage_score,
    satisfaction_score: a.satisfaction_score,
    themes: { activation: slimTheme(a.themes.activation), retention: slimTheme(a.themes.retention), satisfaction: slimTheme(a.themes.satisfaction) },
    period,
    usage_in_period: periodBlock(a, a.primary_type, period),
    usage_in_period_other_type: a.types[other] ? periodBlock(a, other, period) : undefined,
    usage_current: slimUsage(a.usage[a.primary_type]?.all?.usage),
    ratings_in_period: a.ratings[period] ? { window: windowLabel(a.ratings[period]!.window, a.today), ...a.ratings[period]!.ratings } : null,
    ratings_previous_90_days: a.ratings.d90_prev?.ratings ?? null,
    consumption: a.consumption,
    open_alerts: alertsBlock(alerts),
    all_checks: a.criteria.map((c) => ({ check: c.check ?? c.label, status: c.status === "triggered" ? SEVERITY_LABEL[c.severity] : c.status === "ok" ? "fine" : "not checked", today: c.today ?? c.detail ?? null, thresholds: c.condition })),
    potential: a.potential,
    programs: programs.map((p) => ({
      name: scored.get(p.program_id)?.name ?? p.name,
      shown_on_screen: isActiveProgram(p),
      program_health: scored.get(p.program_id)?.score.health ?? null,
      program_usage_score: scored.get(p.program_id)?.score.usage ?? null,
      not_scored_because: scored.get(p.program_id)?.score.reason ?? undefined,
      // null en AI : pas mesuré par la plateforme.
      stopped_after_one_session: p.usage ? stoppedAfterOne(p.coaching_type, p.usage) : null,
      type: p.coaching_type,
      launched: p.launched,
      archived: p.is_archived,
      start_date: p.start_date,
      matching_program_from_conversations: p.orphan_link ? "Unmapped (program removed)" : p.client_program_name,
      enrolled: p.usage?.enrolled ?? null,
      started: p.usage?.started ?? null,
      avg_days_to_first_session: p.usage?.avg_days_to_first ?? null,
      avg_sessions_per_started_user: p.usage?.avg_sessions_per_started ?? null,
      coaching_status: p.usage ? coachingStatus(p.usage) : null,
    })),
    freshness: a.freshness,
    data_gaps: a.data_gaps.length ? a.data_gaps : undefined,
    anomalies: a.anomalies.length ? a.anomalies : undefined,
  };
}

type Row = { id: string; company_name: string; owner_email: string | null; am_email: string | null; cs_email: string | null; health: Health | null; adoption: ClientAdoption | null; programs?: ClientProgram[] | null };

async function resolveClient(input: Record<string, unknown>): Promise<Row | null | "ambiguous"> {
  const cols = "id, company_name, owner_email, am_email, cs_email, health, adoption, programs";
  if (typeof input.client_id === "string" && input.client_id) {
    const { data } = await db.from("clients").select(cols).eq("id", input.client_id).maybeSingle();
    return (data as Row | null) ?? null;
  }
  const q = typeof input.query === "string" ? input.query.trim() : "";
  if (!q) return null;
  const { data } = await db.from("clients").select(cols).ilike("company_name", `%${q}%`).limit(5);
  const hits = (data as Row[] | null) ?? [];
  if (hits.length === 1) return hits[0];
  if (hits.length > 1) {
    const exact = hits.find((h) => normalizeCompany(h.company_name) === normalizeCompany(q));
    return exact ?? hits[0];
  }
  const { data: all } = await db.from("clients").select("id, company_name");
  const best = pickBestFuzzy((all as Array<{ id: string; company_name: string }> | null) ?? [], normalizeCompany(q), (c) => normalizeCompany(c.company_name), 0.85);
  if (!best) return null;
  const { data: row } = await db.from("clients").select(cols).eq("id", best.item.id).maybeSingle();
  return (row as Row | null) ?? null;
}

const defs: Anthropic.Tool[] = [
  {
    name: "get_client_adoption",
    description:
      "Usage de la PLATEFORME Coachello par un client, tel que l'onglet Usage de sa fiche CoachelloHQ : inscrits, onboarding ouvert et terminé, démarrés, délai avant 1re session, arrêts après 1 session, sessions par user, coaching TERMINÉ (coaching_status.completed = statut Completed de la plateforme, avec ongoing et paused ; taux sur la population des statuts ; rendu seulement en period all et par programme, car sur une période les statuts ne suivent pas la cohorte), crédits et rythme de consommation du contrat (projection à la fin), mode de facturation de la plateforme (champ 'billing' : License = licences achetées d'avance, License used et Post billing = facturé à l'usage sans total ni plafond, Credit et Credit lock = pack de crédits, Mixed = plusieurs comptes plateforme ; null en AI seul), notes des sessions / plateforme / AI (et coachs Coachello vs coachs du client), programmes de la PLATEFORME avec leurs inscrits, leur santé (program_health = 50 % relation du compte + 50 % usage du programme) et le programme des échanges qui leur correspond (ceux des échanges, avec statut, objectif et risque, sont dans get_client, section program_scope). Rend aussi les scores : Activation, Retention et Usage (= moyenne des deux), Satisfaction, chacun avec ses mesures, sa fenêtre et sa règle, le health composé (40 % Relationship + 40 % Usage + 20 % Satisfaction), les ALERTES ouvertes (To handle = à traiter, To watch = à surveiller) avec quoi faire et leur snooze, toutes les vérifications avec leurs seuils (all_checks), et le score Potentiel, hors health, en beta (sur 100 : relation avec le client 50, lue par IA dans ses meetings et emails des 6 derniers mois, détail dans 'parts' : envie d'aller plus loin, ouvertures hors du périmètre actuel, conviction, initiative, budget et décideur, moins un éventuel frein, chacun avec un extrait du client vérifié mot pour mot ; usage 30 = crédits utilisés vs achetés, users démarrés, sessions par user démarré, avec des replis si une mesure manque ; notes des sessions 10 ; inscrits vs effectif 10 ; 'Quick read, provisional' dans la note = lecture approfondie pas encore faite ; measured_points = points réellement mesurés, un score sur peu de points est fragile ; pas de score sans lecture de la relation). " +
      "Passe 'query' (nom de société, matching flou) ou 'client_id'. 'period' choisit la fenêtre des chiffres d'usage et des notes : d30 (30 derniers jours), d90, contract (depuis le début du contrat), all (défaut, comme l'écran). ATTENTION : sur d30 / d90 / contract, les inscrits sont ceux INSCRITS dans la période (cohorte), pas une activité récente. " +
      "'portfolio: true' (admins) : tous les clients reliés à la plateforme, triés par le score de priorité de /clients (même calcul que get_portfolio_priorities), avec leurs scores et alertes. " +
      "Un client non relié à la plateforme n'a pas d'usage : ce n'est pas une absence d'usage, dis-le. " +
      `Source : ${SOURCE} ${NOT_COVERED}`,
    input_schema: {
      type: "object" as const,
      properties: {
        query: { type: "string", description: "Nom de la société cliente (matching flou)." },
        client_id: { type: "string", description: "UUID de la fiche client, si connu (search_clients)." },
        period: { type: "string", enum: ["d30", "d90", "contract", "all"], description: "Fenêtre des chiffres d'usage et des notes. Défaut all." },
        portfolio: { type: "boolean", description: "Admins : tous les clients reliés, triés par priorité." },
        mine_only: { type: "boolean", description: "Avec portfolio : seulement les comptes de l'utilisateur (owner, AM ou CS)." },
      },
      required: [],
    },
  },
];

const handlers: ToolModule["handlers"] = {
  get_client_adoption: async (input, ctx) => {
    const v = await viewer(ctx);
    const mode = await loadAdoptionMode();
    if (!adoptionVisible(mode, v.isAdmin)) {
      return JSON.stringify({
        available: false,
        reason:
          mode === "off"
            ? "L'usage plateforme est désactivé dans CoachelloHQ (réglage platform_adoption = off)."
            : "L'usage plateforme est en test (mode shadow), visible des admins seulement. Dis-le à l'utilisateur sans inventer de chiffres d'usage.",
      });
    }
    const period: PeriodKey = isPeriodKey(input.period) ? input.period : DEFAULT_PERIOD;

    if (input.portfolio === true) {
      if (!v.isAdmin) return JSON.stringify({ error: "La vue portefeuille de l'usage est réservée aux admins. Demande un client précis." });
      ctx.onProgress("Reading platform usage of the portfolio…");
      let q = db.from("clients").select("id, company_name, owner_email, am_email, cs_email, health, adoption").not("adoption", "is", null);
      if (input.mine_only === true && ctx.userEmail) q = q.or(`owner_email.eq.${ctx.userEmail},am_email.eq.${ctx.userEmail},cs_email.eq.${ctx.userEmail}`);
      const { data, error } = await q;
      if (error) return JSON.stringify({ error: /adoption/i.test(error.message) ? "Usage plateforme pas encore installé (migration platform_adoption.sql)." : error.message });
      const rows = (data as Row[] | null) ?? [];
      const { data: alertRows } = rows.length
        ? await db.from("client_alerts").select("*").in("client_id", rows.map((r) => r.id)).is("resolved_at", null)
        : { data: [] };
      const byClient = new Map<string, ClientAlertRow[]>();
      for (const a of (alertRows ?? []) as ClientAlertRow[]) byClient.set(a.client_id, [...(byClient.get(a.client_id) ?? []), a]);
      // Même score de priorité que /clients (lib/clients/portfolio.ts).
      const portfolio = await loadPortfolio({ ownerEmail: input.mine_only === true ? ctx.userEmail : null, withHubspot: false, usageVisible: true });
      const priorityOf = new Map(portfolio.ok ? portfolio.clients.map((c) => [c.id, c]) : []);
      const list = rows
        .filter((r) => r.adoption)
        .map((r) => {
          const a = r.adoption as ClientAdoption;
          const open = (byClient.get(r.id) ?? []).filter((x) => !isSnoozed(x) && x.theme !== "potential");
          const health = r.health?.score ?? null;
          const item = priorityOf.get(r.id);
          const priority = item?.priority?.score ?? 0;
          return {
            client: r.company_name,
            client_url: appUrl(`/clients/${r.id}?tab=usage`),
            priority,
            priority_parts: item?.priority?.parts ?? null,
            churn_risk: item?.churn_risk ?? null,
            health,
            health_model: r.health?.model ?? "relationship",
            usage_score: a.usage_score,
            activation: a.themes.activation.score,
            retention: a.themes.retention.score,
            satisfaction: a.satisfaction_score,
            potential: a.potential.score,
            potential_level: a.potential.level,
            enrolled_current: a.usage[a.primary_type]?.all?.usage?.enrolled ?? null,
            credits_used: a.consumption?.credits_used ?? null,
            credits_used_pct: a.consumption?.used_pct ?? null,
            pace: a.consumption?.pace ?? null,
            open_alerts: open.map((x) => x.payload?.label ?? x.kind),
            freshness: a.freshness.nightly_at,
          };
        })
        .sort((x, y) => y.priority - x.priority);
      return JSON.stringify({ source: SOURCE, period_note: "Vue portefeuille : scores et alertes, sans fenêtre de période.", count: list.length, clients: list, not_covered: NOT_COVERED });
    }

    const row = await resolveClient(input);
    if (!row || row === "ambiguous") {
      return JSON.stringify({ matched: false, message: "Aucune fiche client trouvée pour cette société. Utilise search_clients pour trouver le bon compte, ou demande le nom exact." });
    }
    ctx.onProgress(`Reading platform usage of ${row.company_name}…`);
    ctx.onSource({ kind: "client", title: `${row.company_name} · Usage`, url: appUrl(`/clients/${row.id}?tab=usage`) });
    if (!row.adoption) {
      return JSON.stringify({
        client: row.company_name,
        linked_to_platform: false,
        message: "Cette fiche n'est reliée à aucun compte de la plateforme Coachello (ou l'usage n'a pas encore été calculé) : pas de chiffres d'usage. Ce n'est PAS une absence d'usage. Un admin peut relier le compte depuis l'onglet Usage de la fiche (Platform accounts).",
        health: healthBlock(row.health),
      });
    }
    const { data: alerts } = await db.from("client_alerts").select("*").eq("client_id", row.id).is("resolved_at", null);
    return JSON.stringify({ source: SOURCE, ...detail(row.adoption, row.health, (alerts ?? []) as ClientAlertRow[], period, row.id, row.company_name, row.programs ?? null), not_covered: NOT_COVERED });
  },
};

export const clientAdoptionTools: ToolModule = { defs, handlers };
