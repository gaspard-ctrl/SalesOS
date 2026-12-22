import { withAnthropicRetry } from "../anthropic-retry";
import { logUsage } from "../log-usage";
import { getModelPreference } from "../models/get-model-preference";
import { NO_EM_DASH_RULE, stripEmDashes } from "@/lib/no-em-dash";
import type { ClientEnrichmentContext } from "./context";
import {
  describeExchange,
  exchangeFacts,
  findUnsupportedClaim,
  listClientExchanges,
  mentionedDays,
  renderExchanges,
  type ClientExchange,
  type ExchangeFacts,
} from "./exchanges";
import { TONE_BANDS, driverWithoutDays, meetingLink } from "./health";
import type { Health, HealthTone, ToneExpansion } from "./types";
import { proveInExchanges } from "@/lib/deals/loss-analysis";
import { anthropicClient } from "@/lib/anthropic-client";
import { withForcedTool } from "../models/compat";

// Textes IA de la carte Client health :
//  - la phrase qui explique le score (generateHealthSummary), écrite APRÈS le
//    calcul, à partir de ce qui s'est vraiment dit : les derniers échanges
//    (emails sans historique cité, calls, meetings avec recap ou transcript,
//    exchanges.ts) et les faits calculés (dates, meetings, fin de contrat) ;
//  - le juge de ton (judgeRecentTone), qui lui ENTRE dans le score.
//
// La phrase est lue par les CSM comme un fait : elle est contrôlée en code
// (durée, nombre ou date absents de la matière, silence annoncé alors que le
// client vient d'écrire). Rejetée deux fois, ou IA indisponible, elle est
// remplacée par une phrase écrite par le code (factualSummary) : jamais vide,
// jamais fausse.
//
// Sonnet pour la phrase (Haiku confondait la date d'un email et celle des faits
// qu'il raconte ; environ 1 centime par fiche) et pour le ton et l'expansion.

const HEALTH_SUMMARY_MODEL = "claude-sonnet-5-5";
// Sonnet depuis le 2026-12-22 (demande d'Arthur) : Haiku classait mal
// l'expansion (conditionnel pris pour une demande, ajout d'un coach, usage du
// périmètre actuel) et changeait d'avis d'un passage à l'autre.
const TONE_MODEL = "claude-sonnet-5-5";
const SUMMARY_EXCHANGES = 10;
const SUMMARY_MAX_WORDS = 60;
const DAY = 24 * 60 * 60 * 1000;

const SUMMARY_TOOL = {
  name: "health_sentence",
  description: "Rend la phrase affichée sur la fiche client.",
  input_schema: {
    type: "object" as const,
    properties: {
      sentence: { type: "string", description: "La phrase seule, telle qu'elle sera affichée au CSM : ni préambule, ni remarque sur la langue ou la consigne." },
    },
    required: ["sentence"],
  },
};

export type HealthSummaryResult = {
  text: string;
  source: "ai" | "facts";
  // Raison du repli sur les faits quand l'IA n'a pas répondu (null = texte IA,
  // ou texte IA rejeté par le contrôle : rien à signaler à l'utilisateur).
  error: string | null;
};

function fmtFactDay(day: string): string {
  return new Date(`${day}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

/** Phrase écrite par le code, à partir des seuls faits datés. */
export function factualSummary(facts: ExchangeFacts, health: Health, contractEnd: string | null): string {
  const parts: string[] = [];
  const gaps = health.data_gaps ?? [];
  if (facts.last) {
    const how =
      facts.last.kind === "email_in" ? `email from ${facts.last.who ?? "the client"}`
      : facts.last.kind === "email_out" ? "email from our team"
      : facts.last.kind === "email_third" ? `email from ${facts.last.who ?? "a partner"}`
      : facts.last.kind;
    parts.push(`Last exchange on ${fmtFactDay(facts.last.day)} (${how})`);
  } else {
    parts.push(gaps.length > 0 ? "No exchange found in the sources that could be read" : "No dated exchange with the client");
  }
  if (facts.lastMeeting && facts.lastMeeting !== facts.last) parts.push(`last meeting on ${fmtFactDay(facts.lastMeeting.day)}`);
  else if (!facts.lastMeeting) parts.push("no meeting found");
  if (contractEnd) parts.push(`contract ends on ${fmtFactDay(contractEnd)}`);
  return `${parts.join(", ")}.`;
}

// Ce que les contrôles génériques ne voient pas : une phrase qui contredit les
// faits, ou qui commente nos outils au lieu du compte.
function contradiction(text: string, facts: ExchangeFacts, exchanges: ClientExchange[], now: number): string | null {
  if (/recap|transcript|compte[- ]rendu|(?:non |un)?document[ée]/i.test(text)) {
    return "it comments on missing recaps or documentation, which says nothing about the client";
  }
  const recent = (x: { t: number } | null) => !!x && now - x.t <= 30 * DAY;
  if (recent(facts.last) && /silen(?:ce|t|cieux)|sans (?:aucun )?(?:échange|contact|nouvelle)|(?:aucun|plus d')\s?(?:échange|contact)|no (?:recent |further )?(?:contact|exchange)|gone quiet/i.test(text)) {
    return `it announces a silence, but the last exchange is dated ${facts.last?.day}`;
  }
  if (recent(facts.lastFromClient) && /sans réponse|aucune réponse|ne répond (?:pas|plus)|no (?:reply|response)|unresponsive|unanswered/i.test(text)) {
    return `it says the client does not reply, but the client wrote on ${facts.lastFromClient?.day}`;
  }
  if (recent(facts.lastMeeting) && /aucun (?:meeting|rendez-vous|point)|no (?:recent )?meeting/i.test(text)) {
    return `it says there is no meeting, but the last one is dated ${facts.lastMeeting?.day}`;
  }
  // Une date où seul un email de notre équipe est parti ne peut pas dater un
  // signal du client ("intérêt maintenu le 21 décembre" pour notre relance).
  const ours = /\b(?:notre|nos|nous|our|we|coachello|relanc\w*|outreach|follow[- ]?up|message envoyé|email envoyé|sent)\b/i;
  for (const d of mentionedDays(text)) {
    const that = exchanges.filter((x) => x.day.slice(5) === d);
    if (that.length > 0 && that.every((x) => x.kind === "email_out") && !ours.test(text)) {
      return `on ${that[0].day} only our own team wrote, it is not a signal from the client`;
    }
  }
  if (text.split(/\s+/).length > SUMMARY_MAX_WORDS) return "it is too long";
  return null;
}

export async function generateHealthSummary(
  ctx: ClientEnrichmentContext,
  health: Health,
  opts: { userId?: string | null; contractEnd?: string | null } = {},
): Promise<HealthSummaryResult> {
  const now = Date.now();
  const userId = opts.userId ?? null;
  const contractEnd = opts.contractEnd?.slice(0, 10) ?? null;
  const exchanges = listClientExchanges(ctx, now);
  const facts = exchangeFacts(exchanges, now);
  const fallback = (error: string | null): HealthSummaryResult => ({ text: factualSummary(facts, health, contractEnd), source: "facts", error });

  // Aucun échange lisible : rien à raconter, les faits suffisent.
  if (exchanges.length === 0) return fallback(null);
  if (!process.env.ANTHROPIC_API_KEY) return fallback("ANTHROPIC_API_KEY missing");

  const labelFr =
    health.label === "green" ? "vert (sain)" : health.label === "yellow" ? "orange (à surveiller)" : "rouge (à risque)";
  const drivers = (health.breakdown ?? health.drivers_detail ?? []).filter((d) => (d.points ?? 0) !== 0);
  const list = (impact: "positive" | "negative") =>
    drivers.filter((d) => d.impact === impact).map((d) => driverWithoutDays(d.label)).join(" ; ") || "(rien)";

  const material = `FAITS CALCULÉS (ils font foi)
- Aujourd'hui : ${new Date(now).toISOString().slice(0, 10)}
- Score : ${health.score}/100, ${labelFr}
- Tire le score vers le haut : ${list("positive")}
- Tire le score vers le bas : ${list("negative")}
- Dernier échange : ${facts.last ? describeExchange(facts.last) : "aucun"}
- Dernier email du client : ${facts.lastFromClient ? describeExchange(facts.lastFromClient) : "aucun"}
- Dernier meeting : ${facts.lastMeeting ? describeExchange(facts.lastMeeting) : "aucun"}
- Fin de contrat : ${contractEnd ?? "inconnue"}${health.data_gaps?.length ? `\n- Sources illisibles aujourd'hui (ne conclus rien de leur absence) : ${health.data_gaps.join(" ; ")}` : ""}

DERNIERS ÉCHANGES AVEC LE CLIENT (du plus récent au plus ancien)
${renderExchanges(exchanges, SUMMARY_EXCHANGES)}`;

  const prompt = `Tu écris la phrase qui explique le health score d'un compte client de Coachello (coaching en entreprise, contrat déjà signé). Un CSM la lit en ouvrant la fiche et s'appuie dessus pour agir : une phrase fausse est pire que pas de phrase.

${material}

Écris UNE seule phrase (35 mots maximum), dans la langue des derniers échanges avec le client (anglais si elle est mixte ou incertaine). Elle dit où en est la relation, à partir de ce qui s'est réellement dit dans les échanges les plus récents, et ce qui explique le niveau du score.

Règles :
- N'écris que ce qui figure ci-dessus. Aucune déduction sur ce que tu ne vois pas.
- Jamais de durée ni de temps écoulé ("depuis six mois", "68 jours") : cite la date de l'échange ("depuis le 9 septembre").
- Un email de notre équipe ne dit rien de l'état d'esprit du client : intérêt, satisfaction, accord ou engagement ne se tirent que d'un email du client ou d'un meeting, à sa date.
- La date d'un email n'est pas celle des faits qu'il raconte : un bilan envoyé le 14 décembre ne veut pas dire "depuis le 14 décembre".
- Un chiffre vient d'un échange, et du plus récent s'il a changé d'un échange à l'autre.
- Ne commente jamais nos outils (recaps, notes, documentation, contenu non disponible) : ils ne disent rien du client.
- Ne répète pas le score ni sa couleur : ils sont affichés juste au-dessus de la phrase.
- Dates en toutes lettres ("9 septembre", "9 Sep"), jamais au format 2026-09-09.
- Pas de préambule, pas de guillemets, juste la phrase.

${NO_EM_DASH_RULE}`;

  try {
    const model = await getModelPreference("clients", HEALTH_SUMMARY_MODEL);
    const client = anthropicClient({ timeout: 120_000 });
    let rejected = "";
    for (let attempt = 1; attempt <= 2; attempt++) {
      const msg = await withAnthropicRetry(
        () =>
          client.messages.create(withForcedTool({
            model,
            max_tokens: 400,
            messages: [{ role: "user", content: prompt + rejected }],
            tools: [SUMMARY_TOOL],
          }, SUMMARY_TOOL.name)),
        { label: "clients/health-summary" },
      );
      logUsage(userId, model, msg.usage.input_tokens, msg.usage.output_tokens, "clients_health_summary");
      const block = msg.content.find((b) => b.type === "tool_use");
      const raw = block && "input" in block ? (block.input as { sentence?: unknown }).sentence : null;
      const text = typeof raw === "string" ? stripEmDashes(raw.trim()) : "";
      if (!text) break;
      const problem = contradiction(text, facts, exchanges, now) ?? findUnsupportedClaim(text, material);
      if (!problem) return { text, source: "ai", error: null };
      console.warn(`[clients/health-summary] rejected (attempt ${attempt}): ${problem} | ${text}`);
      rejected = `\n\nTa phrase précédente a été refusée : "${text}"\nRaison : ${problem}. Réécris-la en suivant toutes les règles.`;
    }
    return fallback(null);
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    console.warn("[clients/health-summary] failed:", error);
    return fallback(error);
  }
}

// ── Ton des échanges (30 % de Relationship depuis le 2026-12-11) ───────────
// Lit les 3 derniers meetings Claap des 90 derniers jours (recap, sinon extrait
// de transcript) et les 4 derniers emails entrants du client (HubSpot), et
// classe le ton du client : positive / neutral / negative, avec une note sur
// 100 dans la bande du label et une phrase de justification affichée dans le
// détail du score.
// Le même appel relève les passages d'expansion (2026-12-22, signal du
// Potentiel, pas du health) ; le code ne garde que ceux du client, d'un vrai
// type d'expansion, retrouvés mot pour mot (relance une fois, sinon non noté).
// null = aucun échange récent à lire (pas une erreur). Throw = échec : l'appelant
// passe toneError, le ton n'est pas noté et la carte le signale.

const TONE_DAYS = 90;
const TONE_MAX_MEETINGS = 3;
const TONE_MAX_EMAILS = 4;
const OWN_DOMAIN = /@coachello\./i;
const NOREPLY = /no-?reply|notifications?@|mailer-daemon|postmaster/i;

const TONE_TOOL = {
  name: "meeting_tone",
  description: "Classe le ton du client dans les derniers échanges, et relève les passages d'expansion.",
  input_schema: {
    type: "object" as const,
    properties: {
      label: {
        type: "string",
        enum: ["positive", "neutral", "negative"],
        description:
          "positive : client satisfait, engagé, projette la suite. negative : insatisfaction, frustration, doute sur la valeur, gel ou baisse de budget, sponsor qui part, menace de ne pas renouveler. neutral : opérationnel sans signal net, ou signaux mixtes.",
      },
      score: {
        type: "integer",
        description:
          "Note du ton de 0 à 100, cohérente avec le label. positive : 70 à 100 (100 = enthousiaste, parle d'étendre le programme). neutral : 45 à 69 (69 = plutôt content mais sans signal fort, 45 = mitigé). negative : 0 à 44 (44 = une préoccupation sérieuse, 0 = menace claire de ne pas renouveler).",
      },
      reason: {
        type: "string",
        description:
          "UNE phrase en anglais (max 30 mots) qui cite le signal concret le plus parlant (ce que le client a dit ou fait). Pas de guillemets.",
      },
      expansion: {
        type: "array",
        maxItems: 3,
        description:
          "Passages où il est question d'ÉTENDRE ce que le client achète à Coachello (3 au plus, les plus forts d'abord). Liste vide si rien. N'y mets PAS l'usage ou l'adoption du périmètre actuel, un renouvellement à l'identique, l'ajout d'un coach, ni une question de Coachello restée sans réponse.",
        items: {
          type: "object",
          properties: {
            quote: {
              type: "string",
              description: "Le passage recopié MOT POUR MOT dans sa langue d'origine (8 à 25 mots, sans reformuler ni traduire ; coupe avec ... si besoin).",
            },
            speaker: { type: "string", enum: ["client", "coachello", "unclear"], description: "Qui prononce ou écrit ce passage." },
            kind: {
              type: "string",
              enum: ["more_seats", "new_population", "new_program", "proposal_request", "not_expansion"],
              description:
                "more_seats : plus de licences, places ou crédits pour des coachés. new_population : faire venir une population, équipe, direction, BU, entité, filiale ou un pays qui n'utilise pas encore le programme (même si le contrat actuel le permet, ex. le sponsor veut présenter Coachello aux DRH des autres BU pour les enrôler). new_program : une nouvelle cohorte, édition ou un nouveau type de programme au-delà de ce qui tourne. proposal_request : demande de proposition ou de devis pour un périmètre plus large. not_expansion : tout le reste, notamment relancer les coachés déjà inscrits ou prévus pour qu'ils utilisent leurs sessions (\"100% use\"), ce qui est déjà acheté ou lancé, un renouvellement à l'identique ou sa durée, ajouter un coach (même interne), un webinar ou une session d'onboarding, la logistique.",
            },
            firm: {
              type: "boolean",
              description:
                "true : demande, décision ou recommandation chiffrée du client, sans conditionnel (\"we go with 100 licenses\", \"pouvez-vous nous faire une proposition pour les managers\"). false : piste au conditionnel, lointaine ou vague (\"peut-être\", \"on pourrait\", \"tout est possible\", \"d'autres besoins l'an prochain\"), ou simple intérêt.",
            },
            summary: { type: "string", description: "UNE phrase en anglais (max 20 mots) : ce qui serait étendu, et à qui." },
          },
          required: ["quote", "speaker", "kind", "firm", "summary"],
        },
      },
    },
    required: ["label", "score", "reason", "expansion"],
  },
};

type ToneSource = { kind: "meeting" | "email"; date: string | null; title: string | null; url: string | null; text: string };

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");

const EXPANSION_KINDS = new Set(["more_seats", "new_population", "new_program", "proposal_request"]);
// Un passage au conditionnel n'est jamais une demande ferme, quoi qu'en dise l'IA.
const CONDITIONAL = /\b(peut-?[eê]tre|pourr(?:ait|aient|ions|iez|a|ons)|on verra|[ée]ventuellement|potentiellement|si besoin|maybe|might|could|would|possibly|potentially|perhaps|if needed)\b/i;
const isFirm = (x: Record<string, unknown>) => x.firm === true && !CONDITIONAL.test(str(x.quote));

/**
 * Expansion lue par l'IA, décidée en code : seuls comptent les passages dits par
 * le client, d'un type d'expansion, et retrouvés mot pour mot dans un échange
 * lu. explicit si l'un est ferme, hint sinon. "unproven" : un passage retenu
 * par l'IA est introuvable tel quel (l'appelant la relance une fois).
 */
function readExpansion(input: Record<string, unknown> | null, sources: ToneSource[]): ToneExpansion | "unproven" {
  const raw = Array.isArray(input?.expansion) ? (input.expansion as Array<Record<string, unknown>>) : [];
  const candidates = raw.filter((x) => x && x.speaker === "client" && EXPANSION_KINDS.has(str(x.kind)));
  const proven = candidates
    .map((x) => ({ x, src: sources.find((s) => proveInExchanges(str(x.quote), s.text)) }))
    .filter((r): r is { x: Record<string, unknown>; src: ToneSource } => !!r.src);
  if (candidates.length > 0 && proven.length === 0) return "unproven";
  const best = proven.find((r) => isFirm(r.x)) ?? proven[0];
  if (!best) return { level: "none", summary: null, quote: null, source: null };
  return {
    level: isFirm(best.x) ? "explicit" : "hint",
    summary: stripEmDashes(str(best.x.summary)) || null,
    quote: str(best.x.quote),
    source: { kind: best.src.kind, date: best.src.date, title: best.src.title, url: best.src.url },
  };
}

// `previous` (refresh) : jugement stocké, rendu tel quel, sans appel IA, quand
// tous les échanges à lire l'ont déjà été.
const emailKey = (date: string | null | undefined, subject: string | null | undefined) => `${date ?? ""}|${subject ?? ""}`;

export async function judgeRecentTone(
  ctx: ClientEnrichmentContext,
  userId: string | null = null,
  previous: HealthTone | null = null,
): Promise<HealthTone | null> {
  const now = Date.now();
  const recent = (ctx.meetings ?? [])
    .map((m) => ({ m, t: m.meeting_started_at ? new Date(m.meeting_started_at).getTime() : NaN }))
    .filter((r) => Number.isFinite(r.t) && r.t <= now && now - r.t <= TONE_DAYS * 86_400_000)
    .filter((r) => r.m.meeting_recap_summary || r.m.transcript_text)
    .sort((a, b) => b.t - a.t)
    .slice(0, TONE_MAX_MEETINGS)
    .map((r) => r.m);
  // Emails entrants du client (pas les nôtres, pas les notifications).
  const emails = (ctx.deal?.engagements ?? [])
    .map((e) => ({ e, t: e.date ? new Date(e.date).getTime() : NaN }))
    .filter(
      (r) =>
        r.e.type === "email" &&
        r.e.direction === "in" &&
        Number.isFinite(r.t) &&
        r.t <= now &&
        now - r.t <= TONE_DAYS * 86_400_000 &&
        !!r.e.body?.trim() &&
        !(r.e.from_email && (OWN_DOMAIN.test(r.e.from_email) || NOREPLY.test(r.e.from_email))),
    )
    .sort((a, b) => b.t - a.t)
    .slice(0, TONE_MAX_EMAILS)
    .map((r) => r.e);
  if (recent.length === 0 && emails.length === 0) return null;
  // Tout est déjà lu : le jugement stocké reste. Sans note (d'avant la note sur
  // 100) il est refait ; sans expansion (d'avant le 2026-12-22), seule
  // l'expansion est relue et le ton garde sa valeur (le health ne bouge pas).
  let keepTone: HealthTone | null = null;
  if (previous && typeof previous.score === "number") {
    const readMeetings = new Set(previous.meetings.map((m) => m.recording_id));
    const readEmails = new Set((previous.emails ?? []).map((e) => emailKey(e.date, e.subject)));
    if (recent.every((m) => readMeetings.has(m.recording_id)) && emails.every((e) => readEmails.has(emailKey(e.date, e.title)))) {
      if (previous.expansion !== undefined) return previous;
      keepTone = previous;
    }
  }
  if (!process.env.ANTHROPIC_API_KEY) throw new Error("ANTHROPIC_API_KEY missing");

  const model = await getModelPreference("clients", TONE_MODEL);
  // Textes exacts montrés à l'IA : les passages d'expansion y sont cherchés.
  const sources: ToneSource[] = [
    ...recent.map((m): ToneSource => ({
      kind: "meeting",
      date: m.meeting_started_at,
      title: m.meeting_title,
      url: meetingLink(m),
      text: m.meeting_recap_summary ? m.meeting_recap_summary.slice(0, 1500) : `(extrait de transcript) ${m.transcript_text?.slice(-4000) ?? ""}`,
    })),
    ...emails.map((e): ToneSource => ({ kind: "email", date: e.date, title: e.title, url: null, text: e.body.slice(0, 800) })),
  ];
  const material = sources
    .map((x) =>
      x.kind === "meeting"
        ? `### Meeting ${x.date?.slice(0, 10) ?? "?"} - ${x.title ?? "Meeting"}\n${x.text}`
        : `### Email du client ${x.date?.slice(0, 10) ?? "?"} - ${x.title ?? "(sans objet)"}\n${x.text}`,
    )
    .join("\n\n");

  const prompt = `Tu évalues le ton d'un client Coachello (programme de coaching déjà signé) dans ses derniers échanges avec nous (meetings, puis emails qu'il nous a envoyés). Juge le CLIENT, pas l'équipe Coachello. Le plus récent compte le plus ; un meeting pèse plus qu'un email court ou purement logistique.

Relève aussi les passages où il est question d'étendre ce que le client achète (expansion), avec qui parle : on ne retient que ce que dit le client.

${material}

${NO_EM_DASH_RULE}`;

  const client = anthropicClient({ timeout: 120_000 });
  const judge = async (): Promise<HealthTone> => {
    let rejected = "";
    for (let attempt = 1; attempt <= 2; attempt++) {
      const msg = await withAnthropicRetry(
        () =>
          client.messages.create(withForcedTool({
            model,
            max_tokens: 800,
            messages: [{ role: "user", content: prompt + rejected }],
            tools: [TONE_TOOL],
          }, TONE_TOOL.name)),
        { label: "clients/health-tone" },
      );
      logUsage(userId, model, msg.usage.input_tokens, msg.usage.output_tokens, "clients_health_tone");

      const toolBlock = msg.content.find((b) => b.type === "tool_use");
      const input = toolBlock && "input" in toolBlock ? (toolBlock.input as Record<string, unknown>) : null;
      const read = readExpansion(input, sources);
      if (read === "unproven" && attempt === 1) {
        rejected = `\n\nTa réponse précédente a été refusée : les passages d'expansion que tu as cités ne figurent pas mot pour mot dans les échanges ci-dessus. Recopie-les exactement (sans traduire ni reformuler), ou laisse la liste vide.`;
        console.warn(`[clients/health-tone] expansion quote not found, retrying: ${JSON.stringify(input?.expansion)}`);
        continue;
      }
      const expansion = read === "unproven" ? null : read;
      if (keepTone) return { ...keepTone, expansion };

      const label = input?.label;
      if (label !== "positive" && label !== "neutral" && label !== "negative") {
        throw new Error("Tone judge returned no usable label");
      }
      const [lo, hi] = TONE_BANDS[label];
      const raw = Number(input?.score);
      const score = Number.isFinite(raw) ? Math.round(Math.max(lo, Math.min(hi, raw))) : null;
      return {
        label,
        score,
        reason: stripEmDashes(str(input?.reason)),
        emails: emails.length ? emails.map((e) => ({ date: e.date, subject: e.title })) : undefined,
        meetings: recent.map((m) => ({
          recording_id: m.recording_id,
          title: m.meeting_title,
          date: m.meeting_started_at,
          url: meetingLink(m),
        })),
        expansion,
      };
    }
    throw new Error("Tone judge returned nothing");
  };

  // Relecture de l'expansion seule (ancien jugement) : un échec ne doit pas
  // retirer le ton du health. Le jugement reste tel quel, relu au prochain refresh.
  if (keepTone) {
    const kept = keepTone;
    return judge().catch((e) => {
      console.warn("[clients/health-tone] expansion read failed, tone kept:", e instanceof Error ? e.message : e);
      return kept;
    });
  }
  return judge();
}
