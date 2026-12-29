import { randomUUID } from "node:crypto";
import { db } from "../db";
import { logUsage } from "../log-usage";
import { withAnthropicRetry } from "../anthropic-retry";
import { fetchDealContext } from "../hubspot";
import { getClientBilling } from "./billing-link";
import { contextDealIds, loadClientContext, loadClaapMeetingsForDeals, renderClientContextForPrompt } from "./context";
import { discoverClaapMeetingCandidates } from "./claap-discovery";
import { discoverAccountCompanies } from "./account-discovery";
import {
  CLIENT_EXTRACTION_MODEL,
  CLIENT_EXTRACTION_SYSTEM_PROMPT,
  CLIENT_FIELDS_TOOL,
  CLIENT_REFRESH_PROMPT_ADDENDUM,
} from "./prompt";
import { getModelPreference } from "../models/get-model-preference";
import { NO_EM_DASH_RULE } from "@/lib/no-em-dash";
import { parseClientFieldsFromClaude } from "./parse-output";
import { mergeExtractedFields } from "./merge-fields";
import { fetchClientNews, mergeNewsHistory, rememberJudged, splitUnseenNews } from "./news";
import { rankClientNews } from "./rank-news";
import { computeHealth, computeInsights } from "./health";
import { composeHealth } from "./health-compose";
import {
  INCREMENTAL_FIELDS_ADDENDUM,
  buildDeltaContext,
  fullReadDue,
  isTriggeringEngagement,
  mergeIncrementalLists,
  renderDeltaPrompt,
  renderIncrementalFieldsPrompt,
} from "./refresh-delta";
import { getCutoverSetting } from "../hubspot/cutover";
import type { ClientAdoption } from "./adoption-types";
import { loadAdoptionMode } from "../platform/mode";
import { generateHealthSummary, judgeRecentTone } from "./health-summary";
import { readRelationship } from "./relationship-read";
import { refreshPotential } from "@/lib/platform/sync";
import { generateInsightsAI, keepOrFallbackInsights } from "./insights-ai";
import { resolveContractEnd } from "./lifecycle";
import { generateCoachBrief } from "./coach-brief";
import { generateDealRecap } from "./deal-recap";
import { generateHubspotSuggestions } from "./hubspot-suggestions";
import { fetchHubspotDealFields } from "./hubspot-fields";
import { fetchClientSlackActivity, type ClientSlackActivity } from "./slack-context";
import { assignProgramIds, detectClientPrograms, loadLatestPrograms, mergePrograms, programChangesTouchBrief, type DetectedProgram } from "./programs";
import { summarizePrograms } from "./program-summary";
import { getMissingHubspotFields } from "./types";
import type {
  AccountCompany,
  ClientFields,
  ClientProgram,
  ClientSlackChannel,
  CoachBrief,
  ConfirmedRecording,
  DealRecap,
  Health,
  HealthSnapshot,
  HubspotFieldSuggestions,
  Insights,
  MergedClient,
  News,
  ProgramChange,
  RefreshReport,
} from "./types";
import { mergedDealIdsOf } from "./merge";
import { anthropicClient } from "@/lib/anthropic-client";
import { withForcedTool } from "../models/compat";

// Refresh incrémental d'un client déjà 'done' (bouton Refresh + cron hebdo du
// lundi). Lit les nouvelles activités depuis le dernier passage :
//   - Claap : nouveaux meetings détectés (domaine / titre) RETENUS
//     AUTOMATIQUEMENT, plus de popup de confirmation. Ils sont listés dans le
//     report (auto_added_meetings) avec un "Not this account" pour les retirer ;
//   - Companies du compte : détection des companies HubSpot du même compte
//     (account-discovery.ts), ajoutées en "pending" et confirmées ou retirées
//     depuis le panneau de la fiche ;
//   - HubSpot : engagements deal + deals liés + companies du compte ;
//   - Slack : canaux dédiés reliés à la fiche (le refresh relie ceux trouvés où
//     l'app CoachelloHQ est membre) + #12-everything-clients + mentions
//     ailleurs (slack-context.ts) ;
//   - News : Tavily + Google News, triées "important pour le compte".
// Règle (décision d'Arthur du 2026-12-21) : l'IA ne lit que ce qui est nouveau,
// et rien de nouveau = AUCUN appel IA. Le report liste les étapes lancées
// (ai_steps). S'il y a du nouveau, les fields sont extraits des seules
// nouveautés (refresh-delta.ts) et fusionnés (merge-fields.ts : une édition
// manuelle n'est remplacée que par une source plus récente), et les programmes
// redétectés en parallèle (programs.ts, même règle de fusion).
// Les programmes jamais détectés (programs_detected_at null) le sont même sans
// activité nouvelle, comme sur demande (detectPrograms, bouton "Detect programs").
// Toujours : relecture des sources (HubSpot, Claap, Slack, news) et calcul du
// health, par règles, sans IA. Seulement s'il y a lieu : ton (un échange pas
// encore lu), tri des news (articles jamais jugés), Next actions et phrase du
// score (nouveauté, ou statut / phase / next step HubSpot changé), coach brief
// si le périmètre a changé (sauf retouche manuelle), suggestions HubSpot.
// Resynchronise le billing (sauf en cron, où il est synchronisé en lot).
// Ne régénère pas le deal recap (histoire de la signature), sauf son pain quand
// il manque (recaps d'avant le 2026-10-29) : seul ce champ est ajouté. Ne touche
// jamais enrichment_status.
//
// removedRecordingIds : refresh lancé après le retrait à la main d'un meeting
// Claap (decline-meeting). Les fields sont ré-extraits même sans activité
// nouvelle, ceux qui s'appuyaient sur ce meeting prennent la nouvelle valeur
// (ou se vident), et ses étapes sortent de la timeline du deal recap.
// reextract : refresh lancé après une fusion de fiches (merge.ts). L'historique
// de la fiche absorbée n'a jamais été lu avec ce compte : fields ré-extraits
// même sans activité nouvelle. Les deals des fiches absorbées
// (merged_deal_ids) sont lus à chaque refresh, comme des deals liés.

export type RunRefreshResult =
  | { ok: true; report: RefreshReport }
  | { ok: true; skipped: true; reason: "not_done" }
  | { ok: false; error: string };

type ClientRefreshRow = {
  id: string;
  hubspot_deal_id: string;
  company_name: string;
  closedwon_at: string | null;
  enrichment_status: string;
  fields_json: Partial<ClientFields> | null;
  health: Partial<Health> | null;
  health_history: HealthSnapshot[] | null;
  insights: Insights | null;
  news: News | null;
  last_enriched_at: string | null;
  last_refreshed_at: string | null;
  confirmed_claap_recordings: ConfirmedRecording[] | null;
  discovered_claap_recordings: Array<{
    recording_id: string;
    meeting_title: string | null;
    meeting_started_at: string | null;
    claap_url: string | null;
    discovered_at: string;
  }> | null;
  declined_claap_recording_ids: string[] | null;
  last_refresh_report: RefreshReport | null;
  deal_recap: DealRecap | null;
  coach_brief: CoachBrief | null;
  coach_brief_generated_at: string | null;
  coach_brief_edited_at?: string | null;
  // undefined tant que la migration clients_account_companies.sql n'est pas
  // appliquée (select("*") ne renvoie pas la colonne).
  account_companies?: AccountCompany[] | null;
  declined_company_ids?: string[] | null;
  // Idem, migration clients_merge.sql.
  merged_deal_ids?: string[] | null;
  merged_clients?: MergedClient[] | null;
  // Idem, migration clients_billing_link.sql.
  billing_sheet_rows?: string[] | null;
  // Idem, migration clients_programs.sql.
  programs?: ClientProgram[] | null;
  declined_program_names?: string[] | null;
  programs_detected_at?: string | null;
  // Idem, migration clients_slack_channels.sql.
  slack_channels?: ClientSlackChannel[] | null;
  declined_slack_channel_ids?: string[] | null;
  // Idem, migration platform_adoption.sql.
  adoption?: ClientAdoption | null;
  // Idem, migration clients_incremental_refresh.sql (refresh incrémental).
  fields_extracted_at?: string | null;
  full_extracted_at?: string | null;
  hubspot_field_suggestions?: HubspotFieldSuggestions | null;
};

// Sections dont un changement rend le coach brief obsolète (les programmes :
// cf. programChangesTouchBrief).
const BRIEF_SENSITIVE: Array<{ section: string; key?: string }> = [
  { section: "planning" },
  { section: "general_info", key: "langues_requises" },
  { section: "general_info", key: "zones_geographiques" },
];

// Écart de score à partir duquel la phrase du health est réécrite sans nouveauté.
const SUMMARY_SCORE_DRIFT = 5;

function after(iso: string | null | undefined, sinceTs: number | null): boolean {
  if (!iso) return false;
  if (sinceTs === null) return true;
  const t = new Date(iso).getTime();
  return Number.isFinite(t) && t > sinceTs;
}

export async function runClientRefresh(
  clientId: string,
  userId: string | null = null,
  opts?: {
    trigger?: "manual" | "cron";
    skipBilling?: boolean;
    removedRecordingIds?: string[];
    reextract?: boolean;
    detectPrograms?: boolean;
  },
): Promise<RunRefreshResult> {
  const trigger = opts?.trigger ?? "manual";
  let removedIds = new Set(opts?.removedRecordingIds ?? []);

  // select("*") plutôt qu'une liste : la colonne coach_brief_edited_at (migration
  // clients_v2_tabs_refresh.sql) peut ne pas exister encore, elle arrive alors
  // undefined et le refresh tourne quand même.
  const { data: row, error: rowErr } = await db
    .from("clients")
    .select("*")
    .eq("id", clientId)
    .single<ClientRefreshRow>();

  if (rowErr || !row) return { ok: false, error: rowErr?.message ?? "Client not found" };

  // Le refresh ne tourne que sur un client déjà enrichi. Un client pending/
  // running/error doit d'abord passer par l'enrichissement complet.
  if (row.enrichment_status !== "done") {
    return { ok: true, skipped: true, reason: "not_done" };
  }

  try {
    if (!process.env.ANTHROPIC_API_KEY) throw new Error("ANTHROPIC_API_KEY missing");

    const declinedIds = row.declined_claap_recording_ids ?? [];
    const notes: string[] = [];
    // Parties laissées dans leur version précédente parce que l'IA a échoué.
    const aiErrors: NonNullable<RefreshReport["ai_errors"]> = [];
    const aiFailed = (part: string, e: unknown) => {
      const error = e instanceof Error ? e.message : String(e);
      console.warn(`[clients/refresh/${clientId}] ${part} failed:`, error);
      aiErrors.push({ part, error });
    };
    // Extraction ratée au passage précédent : à refaire, y compris pour un
    // meeting retiré entre-temps (ses fields doivent se vider). Un retrait impose
    // une lecture complète : une lecture incrémentale ratée n'en cachait aucun.
    const pendingExtraction = !!row.last_refresh_report?.pending_extraction;
    const failedReadMode = pendingExtraction ? row.last_refresh_report?.extraction?.mode : undefined;
    if (pendingExtraction && failedReadMode !== "incremental" && removedIds.size === 0) removedIds = new Set(declinedIds);

    // ── Nouveaux meetings Claap : retenus automatiquement ─────────────────────
    // "Connu" = indexé sous ce deal ou un de ses deals liés (deal Customer
    // Success), déjà confirmé, déjà découvert ou retiré à la main. Tout recording
    // qui matche par domaine/titre en dehors de cet ensemble est nouveau, quelle
    // que soit sa date (ex. meeting lié à un autre deal).
    const declinedCompanyIds = new Set(row.declined_company_ids ?? []);
    const accountCompanies: AccountCompany[] = (row.account_companies ?? []).filter((c) => !declinedCompanyIds.has(c.id));
    const mergedDealIds = mergedDealIdsOf(row);
    const dealForDiscovery = await fetchDealContext(row.hubspot_deal_id, {
      includeLinkedDeals: true,
      accountCompanyIds: accountCompanies.map((c) => c.id),
      extraDealIds: mergedDealIds,
      withEngagements: false,
    }).catch((e) => {
      console.warn(`[clients/refresh/${clientId}] deal fetch for meeting discovery failed:`, e instanceof Error ? e.message : e);
      return null;
    });

    // ── Companies du compte : détection des autres companies HubSpot du client ──
    // Ajoutées tout de suite (leur activité compte dès ce refresh) en "pending",
    // confirmées ou retirées depuis le panneau de la fiche. Ignoré tant que la
    // migration clients_account_companies.sql n'est pas appliquée.
    let addedCompanies: AccountCompany[] = [];
    if (row.account_companies !== undefined && dealForDiscovery) {
      const known = new Set([
        ...(dealForDiscovery.company ? [dealForDiscovery.company.id] : []),
        ...accountCompanies.map((c) => c.id),
        ...declinedCompanyIds,
      ]);
      const res = await discoverAccountCompanies(dealForDiscovery, known);
      if (res.error) {
        console.warn(`[clients/refresh/${clientId}] account check failed:`, res.error);
        notes.push(`The check for other HubSpot companies of this account failed: ${res.error}.`);
      }
      addedCompanies = res.companies;
      accountCompanies.push(...addedCompanies);
    }
    const indexedMeetings = await loadClaapMeetingsForDeals([
      ...new Set([...contextDealIds(row.hubspot_deal_id, dealForDiscovery), ...mergedDealIds]),
    ]);
    const knownIds = new Set([
      ...indexedMeetings.map((m) => m.recording_id),
      ...(row.confirmed_claap_recordings ?? []).map((r) => r.recording_id),
      ...(row.discovered_claap_recordings ?? []).map((r) => r.recording_id),
      ...declinedIds,
    ]);
    let claapError: string | null = null;
    const newCandidates = await discoverClaapMeetingCandidates(dealForDiscovery, knownIds, accountCompanies.map((c) => c.domain)).catch((e) => {
      claapError = e instanceof Error ? e.message : String(e);
      console.warn(`[clients/refresh/${clientId}] new-meeting discovery failed:`, claapError);
      return [];
    });
    const autoConfirmed: ConfirmedRecording[] = newCandidates.map((c) => ({
      recording_id: c.recording_id,
      meeting_title: c.meeting_title,
      meeting_started_at: c.meeting_started_at,
      claap_url: c.claap_url,
      added_manually: false,
    }));

    const clientsModel = await getModelPreference("clients", CLIENT_EXTRACTION_MODEL);

    const ctx = await loadClientContext(row.hubspot_deal_id, {
      excludeRecordingIds: declinedIds.length > 0 ? declinedIds : undefined,
      accountCompanyIds: accountCompanies.map((c) => c.id),
      accountDomains: accountCompanies.map((c) => c.domain),
      extraDealIds: mergedDealIds,
    });
    const companyName = ctx.deal?.company?.name ?? ctx.deal?.name ?? row.company_name ?? "";

    const since = [row.last_refreshed_at, row.last_enriched_at]
      .filter((d): d is string => !!d)
      .sort((a, b) => new Date(b).getTime() - new Date(a).getTime())[0] ?? null;
    const sinceTs = since ? new Date(since).getTime() : null;

    // ── Slack + champs HubSpot live (next step, fin de contrat) ───────────────
    const [slack, dealFields] = await Promise.all([
      fetchClientSlackActivity({
        companyName,
        // Refresh incrémental : la fenêtre part de la dernière extraction (un
        // message arrivé une semaine sans extraction est lu à la suivante).
        lastReadAt: row.fields_extracted_at && row.last_refreshed_at && row.fields_extracted_at < row.last_refreshed_at ? row.fields_extracted_at : row.last_refreshed_at,
        // undefined sans la migration clients_slack_channels.sql : canaux lus, pas reliés.
        linked: row.slack_channels === undefined ? undefined : (row.slack_channels ?? []),
        declinedIds: row.declined_slack_channel_ids ?? [],
      }).catch((e): ClientSlackActivity => ({
        channels: [],
        added: [],
        firstRead: [],
        unjoined: [],
        messages: [],
        errors: [`Slack failed (${e instanceof Error ? e.message : e})`],
      })),
      fetchHubspotDealFields(row.hubspot_deal_id),
    ]);
    ctx.slack = slack.messages;

    // ── Compteurs "nouveau depuis le dernier passage" ─────────────────────────
    const priorDiscoveredIds = new Set((row.discovered_claap_recordings ?? []).map((d) => d.recording_id));
    const newlyDiscoveredCount = ctx.meetings.filter((m) => m.is_discovered && !priorDiscoveredIds.has(m.recording_id)).length;
    const newClaap = ctx.meetings.filter((m) => after(m.meeting_started_at, sinceTs)).length;
    const claapNew = Math.max(newClaap, newlyDiscoveredCount);
    // Déclencheur (levier L4, décision d'Arthur du 2026-12-11) : emails
    // entrants, appels et meetings HubSpot. Un email sortant ou une note
    // interne ne relance plus l'extraction (ils sont lus avec la prochaine).
    const hubspotNew = (ctx.deal?.engagements ?? []).filter((e) => after(e.date, sinceTs) && isTriggeringEngagement(e)).length;
    // Un canal relié depuis le dernier passage n'a jamais été lu : tout son
    // historique compte comme nouveau (sinon les fields ne seraient pas relus).
    const firstReadChannels = new Set(slack.firstRead);
    const slackNew = slack.messages.filter((m) => after(m.date, sinceTs) || firstReadChannels.has(m.channel)).length;
    const newActivityCount = claapNew + hubspotNew + slackNew;

    // Score du dernier refresh : l'historique d'abord, car la collecte d'usage du
    // lundi a pu recomposer row.health une heure plus tôt (sinon le "avant /
    // après" du report cacherait l'effet de l'usage).
    const lastSnapshot = Array.isArray(row.health_history) ? row.health_history[row.health_history.length - 1] : null;
    const prevScore = typeof lastSnapshot?.score === "number" ? lastSnapshot.score : typeof row.health?.score === "number" ? row.health.score : null;
    const aiSteps: string[] = [];
    const updatePayload: Record<string, unknown> = {};
    let changedFields: RefreshReport["changed_fields"] = [];

    // Trace des recordings retenus ce cycle (discovered_at préservé), sinon un
    // futur refresh reflaguerait indéfiniment les mêmes meetings comme nouveaux.
    const priorDiscoveredById = new Map((row.discovered_claap_recordings ?? []).map((d) => [d.recording_id, d]));
    updatePayload.discovered_claap_recordings = ctx.meetings
      .filter((m) => m.is_discovered)
      .map((m) => ({
        recording_id: m.recording_id,
        meeting_title: m.meeting_title,
        meeting_started_at: m.meeting_started_at,
        claap_url: m.claap_url ?? null,
        discovered_at: priorDiscoveredById.get(m.recording_id)?.discovered_at ?? new Date().toISOString(),
      }));
    if (autoConfirmed.length > 0) {
      updatePayload.confirmed_claap_recordings = [...(row.confirmed_claap_recordings ?? []), ...autoConfirmed];
    }
    // Ancien flux de confirmation : on purge les candidats restés en attente.
    updatePayload.pending_refresh_meeting_candidates = null;
    if (addedCompanies.length > 0) {
      // Relu juste avant l'écriture : un Keep / Remove cliqué pendant le refresh
      // ne doit pas être écrasé par la liste lue au départ.
      const { data: latest } = await db.from("clients").select("account_companies, declined_company_ids").eq("id", clientId).single();
      const latestList = (latest?.account_companies as AccountCompany[] | null) ?? [];
      const latestDeclined = new Set((latest?.declined_company_ids as string[] | null) ?? []);
      const latestIds = new Set(latestList.map((c) => c.id));
      updatePayload.account_companies = [
        ...latestList,
        ...addedCompanies.filter((c) => !latestIds.has(c.id) && !latestDeclined.has(c.id)),
      ];
    }

    // ── Fields (tous) : ré-extraction seulement s'il y a du nouveau ───────────
    // Une company ajoutée au compte compte comme du nouveau : son historique
    // (antérieur au dernier refresh) n'a jamais été lu. Un meeting retiré aussi :
    // les fields qu'il appuyait doivent être relus sans lui. Une fusion aussi.
    // Programmes : mêmes déclencheurs, plus "jamais détectés" et la demande
    // explicite. Ignorés tant que la migration clients_programs.sql manque.
    // ── Lecture complète ou incrémentale (levier L1) ───────────────────────
    // Incrémentale seulement si le réglage le permet, que la migration est là
    // et que la fiche a déjà une extraction datée ; complète pour tout ce qui
    // change ce qui doit être relu (company ajoutée, meeting retiré, fusion,
    // "Detect programs", programmes jamais détectés) et une fois par trimestre.
    const refreshMode = await getCutoverSetting("client_refresh_mode").catch(() => "full" as const);
    const programsSupported = row.programs !== undefined;
    // Jamais détectés par l'IA (même si un programme a été ajouté à la main).
    const neverDetected = !row.programs_detected_at;
    const incrementalColumns = row.fields_extracted_at !== undefined;
    // Fiche jamais passée par le refresh incrémental : l'ancien refresh relisait
    // tout le compte à chaque nouveauté, son dernier passage vaut donc lecture
    // complète. Sans ce repli, le premier lundi relirait toutes les fiches en entier.
    const extractedAt = row.fields_extracted_at ?? since;
    const fullExtractedAt = row.full_extracted_at ?? since;
    const quarterlyDue = incrementalColumns && fullReadDue(clientId, fullExtractedAt);
    const forceFullReason =
      addedCompanies.length > 0 ? "new company on the account"
      : removedIds.size > 0 ? "meeting removed"
      : opts?.reextract ? "accounts merged"
      : opts?.detectPrograms ? "Detect programs"
      : failedReadMode === "full" ? "previous full read failed"
      : programsSupported && neverDetected ? "programs never detected"
      : null;
    // Une extraction ratée au passage précédent compte aussi : ses nouveautés
    // n'ont jamais été lues.
    const triggered = newActivityCount > 0 || addedCompanies.length > 0 || removedIds.size > 0 || !!opts?.reextract || pendingExtraction;
    // La relecture trimestrielle (filet) attend elle aussi une nouveauté :
    // relire les mêmes échanges n'apprendrait rien.
    const needFields = triggered;
    const needPrograms = programsSupported && (needFields || neverDetected || !!opts?.detectPrograms);
    const canIncrement = refreshMode === "incremental" && incrementalColumns && !!extractedAt && !!fullExtractedAt;
    const fullRead = !canIncrement || quarterlyDue || !!forceFullReason;
    const extractionReason = !needFields && !needPrograms
      ? null
      : refreshMode === "full" ? "setting client_refresh_mode = full"
      : !incrementalColumns ? "migration clients_incremental_refresh.sql not applied"
      : forceFullReason ?? (quarterlyDue ? "quarterly full re-read" : !canIncrement ? "first extraction since the incremental refresh" : null);
    const deltaSince = fullRead ? null : extractedAt;
    const newRecordingIds = new Set<string>([
      ...autoConfirmed.map((m) => m.recording_id),
      ...ctx.meetings.filter((m) => m.is_discovered && !priorDiscoveredIds.has(m.recording_id)).map((m) => m.recording_id),
    ]);
    const delta = deltaSince ? buildDeltaContext(ctx, deltaSince, { newRecordingIds, firstReadChannels }) : null;
    const contextPrompt = needFields || needPrograms ? renderClientContextForPrompt(ctx) : null;
    // Prompts envoyés : complets (lecture complète) ou réduits aux nouveautés.
    const fieldsPrompt = !needFields ? null : delta && deltaSince ? renderIncrementalFieldsPrompt(row.fields_json ?? {}, delta.ctx, deltaSince) : contextPrompt;
    const programsPrompt = !needPrograms ? null : delta && deltaSince ? renderDeltaPrompt(delta.ctx, deltaSince) : contextPrompt;

    const fieldsTask = async () => {
      if (!fieldsPrompt || !needFields) return;
      const client = anthropicClient({ timeout: 600_000 });
      const msg = await withAnthropicRetry(
        () =>
          client.messages.create(withForcedTool({
            model: clientsModel,
            max_tokens: 10000,
            system: `${CLIENT_EXTRACTION_SYSTEM_PROMPT}\n\n${CLIENT_REFRESH_PROMPT_ADDENDUM}${delta ? `\n\n${INCREMENTAL_FIELDS_ADDENDUM}` : ""}\n\n${NO_EM_DASH_RULE}`,
            messages: [{ role: "user", content: fieldsPrompt }],
            tools: [CLIENT_FIELDS_TOOL],
          }, "client_fields")),
        { label: `clients/refresh/${clientId}` },
      );
      logUsage(userId, clientsModel, msg.usage.input_tokens, msg.usage.output_tokens, "clients_refresh_fields");

      const toolBlock = msg.content.find((b) => b.type === "tool_use");
      if (toolBlock && "input" in toolBlock) {
        const raw = parseClientFieldsFromClaude(toolBlock.input);
        // Incrémental : une liste renvoyée complète celle de la fiche au lieu de la remplacer.
        const parsed = delta ? mergeIncrementalLists(row.fields_json ?? {}, raw) : raw;
        const { merged, changed } = mergeExtractedFields(row.fields_json ?? {}, parsed, { purgeRecordingIds: removedIds });
        changedFields = changed;
        if (changed.length > 0) updatePayload.fields_json = merged;
      }
    };

    // Détection des programmes, best-effort : un échec est signalé en note, le
    // reste du refresh continue avec les programmes déjà sur la fiche.
    const programsTask = async (): Promise<DetectedProgram[] | null> => {
      if (!programsPrompt || !needPrograms) return null;
      try {
        const detected = await detectClientPrograms({
          contextPrompt: programsPrompt,
          incremental: !!delta,
          prompt: {
            existing: row.programs ?? [],
            declined: row.declined_program_names ?? [],
            deal: ctx.deal,
            coachBrief: row.coach_brief,
            legacyScope: row.fields_json?.program_scope ?? null,
          },
          model: clientsModel,
          userId,
          label: `clients/refresh/${clientId}/programs`,
          refresh: true,
        });
        return assignProgramIds(detected, new Set((row.programs ?? []).map((p) => p.id)));
      } catch (e) {
        aiFailed("Programs", e);
        return null;
      }
    };

    if (needFields) aiSteps.push("fields");
    if (needPrograms) aiSteps.push("programs");
    // Une extraction ratée n'arrête plus le refresh : le score se calcule sans
    // IA, il doit rester à jour même quand elle est indisponible. Les nouveautés
    // restent "à lire" (pending_extraction).
    const [, detectedPrograms] = await Promise.all([fieldsTask().catch((e) => aiFailed("Account fields", e)), programsTask()]);
    const extractionFailed = aiErrors.length > 0;
    const fieldsNow = (updatePayload.fields_json as Partial<ClientFields>) ?? row.fields_json ?? {};

    // Fusion des programmes détectés (refaite sur la version fraîche juste avant
    // l'écriture, cf. plus bas). seedId : le programme tiré de l'ancien bloc
    // garde le même id d'une fusion à l'autre.
    const programSeedId = randomUUID();
    const mergeDetected = (prevPrograms: ClientProgram[] | null, declined: string[]) =>
      mergePrograms(prevPrograms, detectedPrograms ?? [], {
        declined,
        legacyScope: row.fields_json?.program_scope ?? null,
        seedId: programSeedId,
        purgeRecordingIds: removedIds,
      });
    let programChanges: ProgramChange[] = [];
    let programsNow: ClientProgram[] | null = row.programs ?? null;
    if (detectedPrograms) {
      const res = mergeDetected(row.programs ?? null, row.declined_program_names ?? []);
      programsNow = res.programs;
      programChanges = res.changes;
    }

    // Le deal recap n'est pas régénéré : on retire seulement les étapes de sa
    // timeline sourcées par un meeting retiré.
    const recapTimeline = row.deal_recap?.timeline;
    if (row.deal_recap && recapTimeline && removedIds.size > 0) {
      const kept = recapTimeline.filter((t) => !(t.source?.kind === "claap" && t.source.recordingId && removedIds.has(t.source.recordingId)));
      if (kept.length !== recapTimeline.length) updatePayload.deal_recap = { ...row.deal_recap, timeline: kept };
    }

    // ── En parallèle : news, billing, suggestions HubSpot, coach brief ────────
    // Coach brief (levier L2) : refait seulement quand le cadrage change
    // vraiment (champ sensible changé, programme ajouté, type, population,
    // sessions, dates ou statut changés). Les reformulations ne comptent plus
    // comme des changements (merge-fields.ts), et le refresh incrémental n'en
    // produit plus.
    const briefOutdated =
      changedFields.some((c) => BRIEF_SENSITIVE.some((b) => b.section === c.section && (!b.key || b.key === c.key))) ||
      programChangesTouchBrief(programChanges) ||
      programChanges.some((c) => c.key === "status") ||
      // Raté au passage précédent : les changements qui le demandaient sont déjà
      // sur la fiche, ils ne se reverront pas.
      !!row.last_refresh_report?.ai_errors?.some((x) => x.part === "Coach brief");
    const briefEditedByHand =
      !!row.coach_brief_edited_at &&
      (!row.coach_brief_generated_at || row.coach_brief_edited_at > row.coach_brief_generated_at);

    const newsPromise = fetchClientNews({ companyName, industry: ctx.deal?.company?.industry ?? null }).catch((e) => {
      console.warn(`[clients/refresh/${clientId}] news fetch failed:`, e instanceof Error ? e.message : e);
      return null;
    });
    const billingPromise =
      trigger === "cron" || opts?.skipBilling
        ? Promise.resolve(null)
        : getClientBilling(row, companyName).catch(() => null);
    // Suggestions HubSpot (levier L3) : seulement après un nouveau meeting ou
    // un email entrant (ou une relecture complète), et sur les nouveautés en
    // incrémental ; fusionnées avec les suggestions déjà faites (une suggestion
    // reste tant que son champ HubSpot est vide). Sans champ vide sur le deal,
    // la fonction ne fait aucun appel IA.
    const incomingNew = (ctx.deal?.engagements ?? []).some((e) => after(e.date, sinceTs) && e.type === "email" && e.direction === "in");
    const suggestionsWanted = needFields && (claapNew > 0 || incomingNew || fullRead);
    const suggestionsPrompt = !suggestionsWanted ? null : delta && deltaSince ? renderDeltaPrompt(delta.ctx, deltaSince) : contextPrompt;
    const suggestionsPromise = suggestionsPrompt
      ? generateHubspotSuggestions(row.hubspot_deal_id, suggestionsPrompt, userId)
          .then((res) => {
            if (!delta) return res;
            const missingNow = new Set(getMissingHubspotFields(res.dealFields ?? {}).map((f) => f.property));
            const byProp = new Map((row.hubspot_field_suggestions?.fields ?? []).filter((x) => missingNow.has(x.property)).map((x) => [x.property, x]));
            for (const x of res.suggestions.fields) byProp.set(x.property, x);
            return { ...res, suggestions: { ...res.suggestions, fields: [...byProp.values()] } };
          })
          .catch((e) => {
            console.warn(`[clients/refresh/${clientId}] hubspot suggestions failed:`, e instanceof Error ? e.message : e);
            return null;
          })
      : Promise.resolve(null);
    const briefPromise =
      briefOutdated && !briefEditedByHand
        ? generateCoachBrief(ctx, userId).catch((e) => {
            aiFailed("Coach brief", e);
            return null;
          })
        : Promise.resolve(null);
    if (briefOutdated && briefEditedByHand) {
      notes.push("The program changed but the coach brief was edited by hand, so it was not regenerated. Check it before sharing.");
    }
    // Recap d'avant le pain : on le génère avec le prompt du recap et on n'en
    // garde que le pain, le reste du recap (et ses retouches) ne bouge pas.
    // Seulement avec du nouveau : sinon un recap où rien n'est trouvé relirait
    // tout le compte chaque lundi.
    const painPromise =
      triggered && row.deal_recap && !row.deal_recap.pain
        ? generateDealRecap(ctx, userId, dealFields)
            .then((r) => r?.pain ?? null)
            .catch((e) => {
              console.warn(`[clients/refresh/${clientId}] recap pain failed:`, e instanceof Error ? e.message : e);
              return null;
            })
        : Promise.resolve(null);

    // Ton des derniers meetings (signal du health). Un échec n'arrête rien :
    // le signal n'est pas noté et la carte le signale.
    // Rejugé seulement si un échange n'a pas encore été lu, ou si un meeting lu
    // vient d'être retiré.
    const previousTone = removedIds.size > 0 ? null : row.health?.tone ?? null;
    const tonePromise = judgeRecentTone(ctx, userId, previousTone).then(
      (tone) => ({ tone, error: null as string | null }),
      (e) => {
        console.warn(`[clients/refresh/${clientId}] tone judge failed:`, e instanceof Error ? e.message : e);
        return { tone: null, error: e instanceof Error ? e.message : String(e) };
      },
    );

    const previousRead = removedIds.size > 0 ? null : row.health?.relationship_read ?? null;
    // Lecture approfondie de la relation (moitié du Potentiel, hors health). Un
    // échec n'arrête rien : la lecture précédente reste.
    const relationshipPromise = readRelationship(ctx, userId, previousRead).catch((e) => {
      console.warn(`[clients/refresh/${clientId}] relationship read failed:`, e instanceof Error ? e.message : e);
      return previousRead;
    });

    const [freshNews, billing, suggestions, coachBrief, toneRes, recapPain, relationshipRead] = await Promise.all([
      newsPromise,
      billingPromise,
      suggestionsPromise,
      briefPromise,
      tonePromise,
      painPromise,
      relationshipPromise,
    ]);
    if (suggestionsPrompt) aiSteps.push("hubspot_suggestions");
    if (briefOutdated && !briefEditedByHand) aiSteps.push("coach_brief");
    if (toneRes.error || (toneRes.tone && toneRes.tone !== previousTone)) aiSteps.push("tone");
    if (relationshipRead && relationshipRead !== previousRead) aiSteps.push("relationship");
    if (triggered && row.deal_recap && !row.deal_recap.pain) aiSteps.push("recap_pain");
    if (recapPain && row.deal_recap) {
      // Part de la timeline déjà filtrée plus haut (meeting retiré), s'il y en a une.
      const baseRecap = (updatePayload.deal_recap as DealRecap | undefined) ?? row.deal_recap;
      updatePayload.deal_recap = { ...baseRecap, pain: recapPain };
    }

    let newsNew = 0;
    let newsError: string | null = null;
    if (freshNews) {
      // Seuls les articles jamais jugés passent par l'IA ; les autres gardent
      // leur tri (mergeNewsHistory reprend ceux de la fiche).
      const { unseen, knownIgnored } = splitUnseenNews(row.news, freshNews);
      freshNews.items = unseen;
      freshNews.ignored_count = knownIgnored;
      if (unseen.length > 0) {
        aiSteps.push("news");
        const ranked = await rankClientNews(unseen, {
          companyName,
          knownTitles: (row.news?.items ?? []).slice(0, 15).map((n) => n.title),
          userId,
          feature: "clients_refresh_news_rank",
          programContext:
            summarizePrograms({ fields_json: fieldsNow, programs: programsNow })
              .active.map((p) => [p.name, p.population].filter(Boolean).join(", "))
              .join("; ") || null,
        });
        if (ranked.error) {
          // Non triées, elles effaceraient l'importance des news déjà connues
          // (et le signal "news à risque" du score) : on garde l'historique. Pas
          // mémorisées non plus : ces articles repassent au prochain refresh.
          aiFailed("Company news", ranked.error);
          freshNews.items = [];
        } else {
          freshNews.items = ranked.items;
          freshNews.ignored_count = knownIgnored + ranked.ignored;
          if (ranked.ranked) freshNews.judged_keys = rememberJudged(row.news, unseen);
        }
      }
      const { news, newImportantCount } = mergeNewsHistory(row.news, freshNews);
      newsNew = newImportantCount;
      // Deux sources (web + Google News) : les deux KO = news injoignables ;
      // une seule KO = résultat partiel, signalé en note.
      const errs = freshNews.errors ?? [];
      if (errs.length >= 2) newsError = errs.join(" · ");
      else if (errs.length === 1) notes.push(`News are partial: ${errs[0]}.`);
      updatePayload.news = news;
      updatePayload.last_news_run_at = new Date().toISOString();
    } else {
      newsError = "News could not be loaded";
    }

    // Lien manuel dont les lignes ont disparu du sheet : écrit aussi, la fiche
    // doit le dire au lieu d'afficher l'ancien montant.
    if (billing?.matched || billing?.match_source === "manual") {
      updatePayload.billing = billing;
      updatePayload.billing_refreshed_at = new Date().toISOString();
    }
    if (suggestions) updatePayload.hubspot_field_suggestions = suggestions.suggestions;
    if (coachBrief) {
      updatePayload.coach_brief = coachBrief;
      updatePayload.coach_brief_generated_at = new Date().toISOString();
    }

    // ── Health : toujours recalculé, par règles (sans IA) ─────────────────────
    const newsForInsights = (updatePayload.news as News | undefined) ?? row.news ?? null;
    const kickoff = fieldsNow.planning?.kickoff_envisage_le?.value;
    // Relation (6 signaux) puis composition avec les scores d'usage calculés le
    // lundi (health-compose.ts, réglage platform_adoption).
    const adoptionMode = await loadAdoptionMode();
    const health = composeHealth(
      computeHealth(ctx, prevScore, {
        closedwonAt: row.closedwon_at,
        kickoffDate: typeof kickoff === "string" ? kickoff : null,
        contractEndDate: dealFields?.contract_end_date ?? null,
        contractEndField: fieldsNow.planning?.fin_contrat_le,
        news: newsForInsights,
        tone: toneRes.tone,
        toneError: toneRes.error,
        relationshipRead,
      }),
      row.adoption ?? null,
      adoptionMode,
      prevScore,
    );

    // ── Next actions : refaites seulement s'il y a du nouveau ─────────────────
    // Nouveau = activité (mêmes déclencheurs que les fields), news importante,
    // programme détecté, action cochée par l'équipe, ou situation changée
    // (statut du health, phase du compte, next step HubSpot). Sinon les actions
    // de la fiche restent telles quelles.
    const prevInsights = row.insights;
    const hubspotNextStep = dealFields?.hs_next_step ?? null;
    // Écrites par le repli par règles (IA en échec) : lui seul ne met jamais de
    // watch_points. Refaites au prochain refresh, même vides et sans nouveauté.
    const ruleBased = !!prevInsights && prevInsights.watch_points === undefined;
    const somethingNew = triggered || newsNew > 0 || changedFields.length > 0 || programChanges.length > 0;
    // Textes écrits avant leur contrôle en code (exchanges.ts, 2026-12-21) : refaits
    // une fois, sinon une phrase fausse resterait tant que rien n'est nouveau.
    const uncheckedTexts = !!row.health && !row.health.summary_source;
    const insightsWanted =
      somethingNew ||
      uncheckedTexts ||
      !prevInsights?.generated_at ||
      !!prevInsights.retry ||
      ruleBased ||
      health.label !== row.health?.label ||
      health.phase?.key !== row.health?.phase?.key ||
      (prevInsights.hubspot_next_step !== undefined && prevInsights.hubspot_next_step !== hubspotNextStep) ||
      prevInsights.actions.some((a) => !!a.done_at && a.done_at > prevInsights.generated_at);
    if (insightsWanted) aiSteps.push("next_actions");
    // IA en échec : les Next actions et watch points précédents restent, datés,
    // la fiche le dit et ils sont refaits au prochain refresh (retry). Les règles
    // ne servent que si rien n'a jamais été écrit.
    let insights: Insights;
    if (!insightsWanted && prevInsights) {
      insights = prevInsights;
    } else {
      try {
        const fresh = await generateInsightsAI({
          ctx,
          health,
          fields: fieldsNow,
          programs: programsNow,
          news: newsForInsights,
          closedwonAt: row.closedwon_at,
          hubspotNextStep,
          contractEndDate: dealFields?.contract_end_date ?? null,
          previous: prevInsights,
          userId,
        });
        insights = { ...fresh, hubspot_next_step: hubspotNextStep };
      } catch (e) {
        aiFailed("Next actions and watch points", e);
        const res = keepOrFallbackInsights(prevInsights, computeInsights(ctx, health));
        insights = res.kept ? { ...res.insights, retry: true } : res.insights;
      }
    }
    // Phrase du score : gardée tant que rien n'est nouveau et que le score reste
    // proche de celui qu'elle explique.
    const prevSummary = row.health?.summary ?? null;
    const summaryScore = row.health?.summary_score ?? prevScore;
    // Écrite à partir des dates parce que l'IA ne répondait pas : à refaire.
    const summaryRetry = row.health?.summary_source === "facts" && typeof row.health.summary_score !== "number";
    const summaryWanted =
      somethingNew ||
      uncheckedTexts ||
      summaryRetry ||
      !prevSummary ||
      health.label !== row.health?.label ||
      summaryScore === null ||
      Math.abs(health.score - summaryScore) >= SUMMARY_SCORE_DRIFT;
    if (summaryWanted) {
      aiSteps.push("health_summary");
      // Toujours une phrase : sans IA, elle est écrite à partir des dates.
      const summary = await generateHealthSummary(ctx, health, {
        userId,
        contractEnd: resolveContractEnd({
          contractEndDate: dealFields?.contract_end_date ?? null,
          closedwonAt: row.closedwon_at,
          conversationsField: fieldsNow.planning?.fin_contrat_le,
        }).date,
      });
      health.summary = summary.text;
      health.summary_source = summary.source;
      health.summary_score = summary.error ? null : health.score;
    } else {
      health.summary = prevSummary;
      health.summary_source = row.health?.summary_source;
      health.summary_score = summaryScore;
    }

    const existingHistory = Array.isArray(row.health_history) ? row.health_history : [];
    const trimmedHistory = [
      ...existingHistory,
      { score: health.score, label: health.label, drivers: health.drivers, computed_at: health.computed_at },
    ].slice(-24);

    const report: RefreshReport = {
      refreshed_at: new Date().toISOString(),
      trigger,
      extraction: {
        mode: !needFields && !needPrograms ? "none" : delta ? "incremental" : "full",
        reason: extractionReason,
        since: deltaSince,
        prompt_chars: (fieldsPrompt ?? programsPrompt)?.length ?? null,
      },
      ai_steps: aiSteps,
      health_before: prevScore,
      health_after: health.score,
      new_activity_count: newActivityCount,
      changed_fields: changedFields,
      sources: {
        claap: { new: claapNew, error: claapError },
        hubspot: {
          new: hubspotNew,
          error: ctx.deal ? null : "HubSpot deal could not be read",
          deals: ctx.deal
            ? [
                { id: ctx.deal.id, name: ctx.deal.name, pipeline_label: ctx.deal.pipeline_label },
                ...(ctx.deal.linked_deals ?? []),
              ]
            : [],
          companies: [
            ...(ctx.deal?.company ? [{ id: ctx.deal.company.id, name: ctx.deal.company.name, domain: ctx.deal.company.domain }] : []),
            ...accountCompanies.map((c) => ({ id: c.id, name: c.name, domain: c.domain })),
          ],
        },
        slack: {
          new: slackNew,
          // Une erreur partielle (un canal illisible) n'invalide pas le reste : la
          // source n'est "KO" que si rien n'a pu être lu.
          error: slack.errors.length && slack.messages.length === 0 ? slack.errors.join(" · ") : null,
          channels: slack.channels.map((c) => ({ id: c.id, name: c.name, source: c.source })),
          added: slack.added.length ? slack.added.map((c) => c.name) : undefined,
          unjoined: slack.unjoined.length ? slack.unjoined.map((c) => c.name) : undefined,
        },
        news: { new: newsNew, error: newsError },
      },
      program_changes: programChanges.length > 0 ? programChanges : undefined,
      auto_added_meetings: autoConfirmed.map((m) => ({
        recording_id: m.recording_id,
        meeting_title: m.meeting_title,
        meeting_started_at: m.meeting_started_at,
      })),
      notes: [...notes, ...(slack.messages.length > 0 ? slack.errors : [])].length
        ? [...notes, ...(slack.messages.length > 0 ? slack.errors : [])]
        : undefined,
      // Fields non ré-analysés (rien de nouveau, ni company ajoutée, ni meeting retiré).
      skipped_no_activity: !needFields,
      ai_errors: aiErrors.length > 0 ? aiErrors : undefined,
      pending_extraction: extractionFailed || undefined,
    };

    // Programmes : refusion de la détection sur la version relue maintenant.
    if (detectedPrograms) {
      const latest = await loadLatestPrograms(clientId);
      const final = latest ? mergeDetected(latest.programs, latest.declined) : { programs: programsNow ?? [], changes: programChanges };
      updatePayload.programs = final.programs;
      updatePayload.programs_detected_at = new Date().toISOString();
      report.program_changes = final.changes.length > 0 ? final.changes : undefined;
      if (neverDetected && final.programs.length > 0) {
        report.notes = [...(report.notes ?? []), `Programs detected for the first time: ${final.programs.map((p) => p.name).join(", ")}.`];
      }
    }

    // Canaux Slack : nouveaux canaux reliés automatiquement, noms à jour.
    // Relu juste avant l'écriture : un Link / Unlink fait pendant le refresh ne
    // doit pas être écrasé par la liste lue au départ.
    if (row.slack_channels !== undefined) {
      const liveNames = new Map(slack.channels.map((c) => [c.id, c.name]));
      const renamed = (row.slack_channels ?? []).some((c) => liveNames.has(c.id) && liveNames.get(c.id) !== c.name);
      if (slack.added.length > 0 || renamed) {
        const { data: latest } = await db.from("clients").select("slack_channels, declined_slack_channel_ids").eq("id", clientId).single();
        const latestList = (latest?.slack_channels as ClientSlackChannel[] | null) ?? [];
        const latestDeclined = new Set((latest?.declined_slack_channel_ids as string[] | null) ?? []);
        const latestIds = new Set(latestList.map((c) => c.id));
        updatePayload.slack_channels = [
          ...latestList.map((c) => ({ ...c, name: liveNames.get(c.id) ?? c.name })),
          ...slack.added.filter((c) => !latestIds.has(c.id) && !latestDeclined.has(c.id)),
        ];
      }
    }

    // Dates d'extraction (migration clients_incremental_refresh.sql) : le
    // prochain refresh incrémental lit ce qui arrive après.
    // Sans extraction, les dates déduites de l'ancien refresh sont figées (sinon
    // elles avanceraient chaque semaine et un email sortant ne serait jamais lu).
    // Une extraction ratée ne les avance pas : la suivante doit relire la même période.
    if (incrementalColumns) {
      const extracted = (needFields || needPrograms) && !extractionFailed;
      if (extracted || !row.fields_extracted_at) updatePayload.fields_extracted_at = extracted ? report.refreshed_at : extractedAt;
      if ((extracted && fullRead) || !row.full_extracted_at) updatePayload.full_extracted_at = extracted && fullRead ? report.refreshed_at : fullExtractedAt;
    }

    updatePayload.health = health;
    updatePayload.health_history = trimmedHistory;
    updatePayload.insights = insights;
    updatePayload.last_health_run_at = new Date().toISOString();
    updatePayload.last_refresh_report = report;
    if (extractionFailed) {
      // Rien de ce qui marque une nouveauté comme lue n'est enregistré : le
      // prochain refresh la reverra comme nouvelle.
      for (const key of ["discovered_claap_recordings", "confirmed_claap_recordings", "account_companies", "slack_channels"]) delete updatePayload[key];
    } else {
      updatePayload.last_refreshed_at = report.refreshed_at;
    }
    updatePayload.updated_at = report.refreshed_at;

    const { error: updateErr } = await db.from("clients").update(updatePayload).eq("id", clientId);
    if (updateErr) throw new Error(`refresh update failed: ${updateErr.message}`);

    // Potentiel : relation relue, le score suit (usage stocké, sans appel).
    await refreshPotential(clientId).catch((e) => console.warn(`[clients/refresh/${clientId}] potential failed:`, e instanceof Error ? e.message : e));

    return { ok: true, report };
  } catch (e) {
    const errMsg = e instanceof Error ? e.message : String(e);
    console.error(`[clients/refresh/${clientId}] error:`, errMsg);
    // On NE bascule PAS enrichment_status en "error" : la dernière fiche valide
    // reste affichée. On note juste l'échec dans le report.
    await db
      .from("clients")
      .update({
        last_refresh_report: {
          refreshed_at: new Date().toISOString(),
          trigger,
          health_before: null,
          health_after: null,
          new_activity_count: 0,
          changed_fields: [],
          error: errMsg,
          pending_extraction: row.last_refresh_report?.pending_extraction,
          // Dit au prochain passage si la lecture ratée était complète.
          extraction: row.last_refresh_report?.pending_extraction ? row.last_refresh_report.extraction : undefined,
        } satisfies RefreshReport,
      })
      .eq("id", clientId);
    return { ok: false, error: errMsg };
  }
}
