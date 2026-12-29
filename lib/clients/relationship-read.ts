import { withAnthropicRetry } from "../anthropic-retry";
import { logUsage } from "../log-usage";
import { getModelPreference } from "../models/get-model-preference";
import { withForcedTool } from "../models/compat";
import { NO_EM_DASH_RULE, stripEmDashes } from "@/lib/no-em-dash";
import { anthropicClient } from "@/lib/anthropic-client";
import { proveInExchanges } from "@/lib/deals/loss-analysis";
import { isCoachelloEmail } from "../internal-email";
import type { ClaapMeetingForClient, ClientEnrichmentContext } from "./context";
import { listClientExchanges } from "./exchanges";
import { meetingLink } from "./health";
import type { RelationshipCriterion, RelationshipCriterionKey, RelationshipRead } from "./types";

// Lecture approfondie de la relation, la moitié du Potentiel (demande d'Arthur
// du 2026-12-28). Appel à part du juge de ton (health-summary.ts), qui lui entre
// dans le health et ne lit que la fin de 3 meetings : une ouverture vers une
// autre équipe se dit souvent au milieu d'un call.
//
// Matière : les meetings des 6 derniers mois en transcript entier (dans un
// budget), les emails du client, et les nôtres pour le contexte. L'IA note cinq
// critères de 0 à 4 avec une preuve ; le CODE décide :
//  - une note au-dessus de 0 exige un extrait retrouvé mot pour mot, et pas dit
//    par quelqu'un de Coachello ;
//  - un extrait au conditionnel plafonne l'expansion à 2 ;
//  - relance une fois si des extraits manquent, puis critère non mesuré.
// Les points se calculent ailleurs (POTENTIAL_RULES, adoption-types.ts) : changer
// un poids ne demande pas de relire les échanges.
//
// Rien de nouveau depuis la dernière lecture = résultat rendu tel quel, sans appel.

const READ_MODEL = "claude-sonnet-5-5";
const READ_DAYS = 180;
const MAX_MEETINGS = 6;
const MEETING_CHARS = 36_000;
const TOTAL_MEETING_CHARS = 110_000;
const MAX_CLIENT_EMAILS = 12;
// Expéditeurs hors du domaine du deal : filiales et marques du client (souvent
// une ouverture), mais aussi coachs et partenaires. L'IA voit l'adresse et trie.
const MAX_OTHER_EMAILS = 6;
const MAX_OUR_EMAILS = 5;
const EMAIL_CHARS = 2000;
const DAY = 86_400_000;
const NOREPLY = /no-?reply|notifications?@|mailer-daemon|postmaster/i;

// À augmenter quand les critères changent : les comptes sont alors relus une fois.
const READ_VERSION = 1;

const CRITERIA: Record<RelationshipCriterionKey, string> = {
  expansion:
    "Le client veut-il acheter PLUS que son périmètre actuel (places, population, pays, entité, nouveau programme ou produit) ? 0 : rien. 1 : allusion vague. 2 : piste réelle mais au conditionnel ou lointaine. 3 : besoin précis (qui, combien ou quand). 4 : demande ferme, proposition demandée ou décision prise. Ne compte PAS : un renouvellement à l'identique, l'usage de ce qui est déjà acheté, l'ajout d'un coach, la logistique.",
  openings:
    "Y a-t-il des touches en dehors du cercle actuel ? D'autres équipes, BU, filiales, pays, décideurs ou entreprises entrent dans la conversation. 0 : toujours les mêmes personnes, sur le même périmètre. 1 : une autre entité est citée sans suite. 2 : le client dit qu'il en parle en interne ou qu'une autre équipe s'y intéresse. 3 : il propose une mise en relation, ou une personne nouvelle hors périmètre a participé. 4 : plusieurs ouvertures actives, ou un sponsor qui nous vend en interne ou nous recommande dehors.",
  value:
    "Le client est-il convaincu de la valeur ? 0 : doute, ou rien n'en est dit. 1 : politesse, remerciement, \"ça se passe bien\". 2 : satisfaction motivée (il dit ce qui lui plaît). 3 : bénéfice concret cité (retours de coachés, comportement, chiffre). 4 : résultats concrets ET il les défend auprès des siens.",
  momentum:
    "Qui porte la relation ? 0 : le client subit, reporte ou ne répond pas. 1 : il répond, sans plus. 2 : échanges réguliers et constructifs. 3 : il prend des initiatives et propose des étapes. 4 : il se projette avec nous sur les prochains mois avec des étapes datées.",
  means:
    "Peut-il acheter davantage à COACHELLO ? Un budget pour un autre prestataire, ou la façon de choisir les coachés, ne compte pas. 0 : rien, ou budget fermé. 1 : budget évoqué sans précision. 2 : on sait qui décide de l'achat ou quand le budget se décide. 3 : le décideur est dans l'échange, ou un budget est identifié. 4 : budget confirmé pour aller plus loin.",
};
export const RELATIONSHIP_KEYS = Object.keys(CRITERIA) as RelationshipCriterionKey[];

const evidence = {
  quote: { type: "string", description: "Extrait du CLIENT recopié MOT POUR MOT dans sa langue (8 à 30 mots d'une même prise de parole, sans l'horodatage ni le nom, sans traduire ni corriger ; coupe avec ... si besoin). Vide seulement si la note est 0." },
};
const READ_TOOL = {
  name: "relationship_read",
  description: "Rend l'appréciation de la relation et du potentiel du compte.",
  input_schema: {
    type: "object" as const,
    properties: {
      ...Object.fromEntries(
        RELATIONSHIP_KEYS.map((k) => [
          k,
          {
            type: "object",
            description: CRITERIA[k],
            properties: {
              ...evidence,
              reason: { type: "string", description: "UNE phrase en anglais (max 25 mots) : le fait concret qui justifie la note, avec qui et quoi." },
              level: { type: "integer", enum: [0, 1, 2, 3, 4] },
            },
            required: ["quote", "reason", "level"],
          },
        ]),
      ),
      blocker: {
        type: "object",
        description:
          "Ce qui empêcherait le client d'ACHETER plus, dit par lui. none : rien, ou de simples lenteurs (inscriptions, contrat, technique, agenda, coachés peu actifs). soft : frein réel mais surmontable (budget serré, priorité ailleurs, internalisation, sponsor qui part mais remplacé, insatisfaction corrigeable). hard : budget gelé ou coupé, réduction ou arrêt annoncé, sponsor qui part sans relais, choix d'un concurrent.",
        properties: {
          ...evidence,
          reason: { type: "string", description: "UNE phrase en anglais (max 25 mots), vide si none." },
          level: { type: "string", enum: ["none", "soft", "hard"] },
        },
        required: ["quote", "reason", "level"],
      },
      summary: {
        type: "string",
        description: "UNE ou DEUX phrases en anglais (max 40 mots) pour le CSM : où est le potentiel sur ce compte et ce qui le retient. Seulement ce qui est dans les échanges.",
      },
    },
    required: [...RELATIONSHIP_KEYS, "blocker", "summary"],
  },
};

type Source = { kind: "meeting" | "email"; date: string | null; title: string | null; url: string | null; text: string; internal: string[] };
type Selected = { meetings: ClaapMeetingForClient[]; emails: ReturnType<typeof listClientExchanges>; ours: ReturnType<typeof listClientExchanges> };

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const plain = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const CONDITIONAL = /(?<!\p{L})(peut-?[eê]tre|pourr(?:ait|aient|ions|iez|a|ons)|on verra|[ée]ventuellement|potentiellement|si besoin|maybe|might|could|would|possibly|potentially|perhaps|if needed)(?!\p{L})/iu;

function select(ctx: ClientEnrichmentContext, now: number): Selected {
  const meetings = (ctx.meetings ?? [])
    .filter((m) => {
      const t = m.meeting_started_at ? new Date(m.meeting_started_at).getTime() : NaN;
      return Number.isFinite(t) && t <= now && now - t <= READ_DAYS * DAY && !!(m.transcript_text?.trim() || m.meeting_recap_summary?.trim());
    })
    .sort((a, b) => (b.meeting_started_at ?? "").localeCompare(a.meeting_started_at ?? ""))
    .slice(0, MAX_MEETINGS);
  const written = listClientExchanges(ctx, now, EMAIL_CHARS).filter((x) => now - x.t <= READ_DAYS * DAY && !!x.content && !NOREPLY.test(x.from ?? x.who ?? ""));
  const own = written.filter((x) => x.kind === "email_in").slice(0, MAX_CLIENT_EMAILS);
  const others = written.filter((x) => x.kind === "email_third").slice(0, Math.max(MAX_OTHER_EMAILS, MAX_CLIENT_EMAILS - own.length));
  return {
    meetings,
    emails: [...own, ...others].sort((a, b) => b.t - a.t),
    ours: written.filter((x) => x.kind === "email_out").slice(0, MAX_OUR_EMAILS),
  };
}

const emailKey = (x: { t: number; title: string | null }) => `${x.t}|${x.title ?? ""}`;

/** Début et fin gardés : le contexte se pose au début, la suite se décide à la fin. */
function cut(text: string, max: number): string {
  if (text.length <= max) return text;
  const head = Math.floor(max * 0.45);
  return `${text.slice(0, head)}\n[... middle of the meeting not shown ...]\n${text.slice(-(max - head))}`;
}

function meetingSources(meetings: ClaapMeetingForClient[]): Source[] {
  let left = TOTAL_MEETING_CHARS;
  return meetings.map((m) => {
    const recap = m.meeting_recap_summary?.trim() ?? "";
    const transcript = m.transcript_text?.trim() ?? "";
    // Budget épuisé : la fin du meeting reste lue (2 500 caractères au moins).
    const body = cut(transcript, Math.max(2500, Math.min(MEETING_CHARS, left)));
    left -= body.length;
    return {
      kind: "meeting" as const,
      date: m.meeting_started_at,
      title: m.meeting_title,
      url: meetingLink(m),
      text: transcript ? body : recap,
      internal: (m.participants ?? []).filter((p) => isCoachelloEmail(p.email)).map((p) => plain(p.name || p.email.split("@")[0])).filter(Boolean),
    };
  });
}

/** Qui prononce l'extrait, d'après la ligne "02:13 Nom : ..." du transcript. */
function speakerOf(quote: string, src: Source): string | null {
  if (src.kind !== "meeting") return null;
  const start = plain(quote.split(/\[?(?:\.{3}|…)\]?/).find((p) => p.trim()) ?? "").slice(0, 40).trim();
  if (!start) return null;
  let speaker: string | null = null;
  for (const line of src.text.split("\n")) {
    const m = line.match(/^\s*(?:\d{1,2}:)?\d{1,2}:\d{2}\s+([^:]{1,80}):\s*(.*)$/);
    if (m) speaker = m[1].trim();
    if (plain(m ? m[2] : line).includes(start)) return speaker;
  }
  return null;
}

function prove(quote: string, sources: Source[]): { quote: string; source: RelationshipCriterion["source"] } | null {
  for (const s of sources) {
    if (!proveInExchanges(quote, s.text)) continue;
    const speaker = speakerOf(quote, s);
    if (speaker && s.internal.includes(plain(speaker))) continue;
    return { quote, source: { kind: s.kind, date: s.date, title: s.title, url: s.url } };
  }
  return null;
}

type Raw = Record<string, unknown>;
const obj = (v: unknown): Raw => (v && typeof v === "object" ? (v as Raw) : {});

/** Notes de l'IA ramenées à ce que les extraits prouvent. `missing` : à redemander. */
export function settleRead(input: Raw, sources: Source[]): { criteria: RelationshipCriterion[]; blocker: RelationshipRead["blocker"]; missing: string[] } {
  const missing: string[] = [];
  const criteria = RELATIONSHIP_KEYS.map((key): RelationshipCriterion => {
    const c = obj(input[key]);
    const n = Number(c.level);
    const reason = stripEmDashes(str(c.reason));
    const valid = c.level !== undefined && c.level !== null && Number.isInteger(n) && n >= 0 && n <= 4;
    if (valid && n === 0) return { key, level: 0, reason, quote: null, source: null };
    const proof = valid ? prove(str(c.quote), sources) : null;
    if (!proof) {
      missing.push(key);
      return { key, level: null, reason: "No client quote could be verified word for word.", quote: null, source: null };
    }
    return { key, level: key === "expansion" && CONDITIONAL.test(proof.quote) ? Math.min(n, 2) : n, reason, ...proof };
  });
  const b = obj(input.blocker);
  let blocker: RelationshipRead["blocker"] = null;
  if (b.level === "soft" || b.level === "hard") {
    const proof = prove(str(b.quote), sources);
    if (proof) blocker = { level: b.level, reason: stripEmDashes(str(b.reason)), ...proof };
    else missing.push("blocker");
  }
  return { criteria, blocker, missing };
}

/**
 * null = aucun échange lisible du client en 6 mois. Throw = échec de l'IA :
 * l'appelant garde la lecture précédente.
 */
export async function readRelationship(
  ctx: ClientEnrichmentContext,
  userId: string | null = null,
  previous: RelationshipRead | null = null,
): Promise<RelationshipRead | null> {
  const now = Date.now();
  const { meetings, emails, ours } = select(ctx, now);
  // Une source en panne ne doit pas effacer ni appauvrir une lecture récente.
  if (previous && now - new Date(previous.read_at).getTime() < 30 * DAY && (ctx.sourceErrors?.hubspot || ctx.sourceErrors?.claap)) return previous;
  if (meetings.length === 0 && emails.length === 0) return null;
  if (previous && previous.version === READ_VERSION) {
    const m = new Set(previous.meetings);
    const e = new Set(previous.emails);
    if (meetings.every((x) => m.has(x.recording_id)) && emails.every((x) => e.has(emailKey(x)))) return previous;
  }
  if (!process.env.ANTHROPIC_API_KEY) throw new Error("ANTHROPIC_API_KEY missing");

  const sources: Source[] = [
    ...meetingSources(meetings),
    ...emails.map((x): Source => ({ kind: "email", date: new Date(x.t).toISOString(), title: x.title, url: null, text: x.content, internal: [] })),
  ];
  const material = [
    ...sources.map((s, i) => {
      const people = i < meetings.length ? (meetings[i].participants ?? []).filter((p) => p.attended !== false).map((p) => `${p.name || p.email}${isCoachelloEmail(p.email) ? " (Coachello)" : ""}`) : [];
      return s.kind === "meeting"
        ? `### MEETING ${s.date?.slice(0, 10) ?? "?"} - ${s.title ?? "Meeting"}${people.length ? `\nParticipants : ${people.join(", ")}` : ""}\n${s.text}`
        : `### ${emails[i - meetings.length].kind === "email_in" ? "EMAIL DU CLIENT" : "EMAIL D'UN AUTRE DOMAINE"} ${s.date?.slice(0, 10) ?? "?"} (${[...new Set([emails[i - meetings.length].who, emails[i - meetings.length].from])].filter(Boolean).join(", ")}) - ${s.title ?? "(sans objet)"}\n${s.text}`;
    }),
    ...ours.map((x) => `### NOTRE EMAIL (contexte, jamais une preuve) ${x.day} - ${x.title ?? "(sans objet)"}\n${x.content.slice(0, 700)}`),
  ].join("\n\n");

  const prompt = `Tu apprécies le potentiel de développement d'un compte déjà client de Coachello (coaching en entreprise, humain et AI Role-Play), à partir de ses échanges avec nous. Un CSM s'en sert pour choisir les comptes où ouvrir une discussion d'expansion : un compte surnoté lui fait perdre du temps, une ouverture manquée lui coûte une vente.

Compte : ${ctx.deal?.company?.name ?? ctx.deal?.name ?? "?"}
Aujourd'hui : ${new Date(now).toISOString().slice(0, 10)}

${material}

Méthode :
1. Lis tout, milieu des meetings compris : une ouverture se glisse souvent en passant.
2. Pour chaque critère, cherche d'abord la meilleure preuve dite par le CLIENT, puis note ce qu'elle prouve, pas l'impression générale.
3. Le plus récent l'emporte : une piste refermée depuis ne compte plus, une piste ancienne jamais reprise perd un niveau.
4. Lis entre les lignes sans inventer : distingue la politesse de l'intérêt réel, une question précise (prix, délai, population) d'un "pourquoi pas", un client qui demande d'un client à qui on propose.
5. L'extrait doit prouver la note à lui seul, pour quelqu'un qui n'a pas lu l'échange. Sinon choisis-en un autre, ou baisse la note.
6. Entre deux notes, prends la plus basse. Utilise toute l'échelle. 4 est rare, 0 est normal quand rien n'est dit.

Ce que dit ou propose Coachello ne prouve rien tant que le client ne l'a pas repris à son compte.
Un EMAIL D'UN AUTRE DOMAINE compte comme le client seulement si l'expéditeur travaille pour lui (filiale, marque, entité du groupe) : c'est alors souvent une ouverture. Un coach, un partenaire ou un prestataire n'est jamais une preuve.

${NO_EM_DASH_RULE}`;

  const model = await getModelPreference("clients", READ_MODEL);
  const client = anthropicClient({ timeout: 180_000 });
  let best: { settled: ReturnType<typeof settleRead>; summary: string } | null = null;
  let retry = "";
  for (let attempt = 1; attempt <= 2; attempt++) {
    const msg = await withAnthropicRetry(
      () =>
        client.messages.create(
          withForcedTool(
            {
              model,
              max_tokens: 2500,
              // Le prompt en cache : la relance ne repaie pas la lecture.
              messages: [{ role: "user", content: [{ type: "text", text: prompt, cache_control: { type: "ephemeral" } }, ...(retry ? [{ type: "text" as const, text: retry }] : [])] }],
              tools: [READ_TOOL],
            },
            READ_TOOL.name,
          ),
        ),
      { label: "clients/relationship-read" },
    );
    const u = msg.usage;
    logUsage(userId, model, u.input_tokens, u.output_tokens, "clients_relationship_read", { read: u.cache_read_input_tokens, write: u.cache_creation_input_tokens });
    const block = msg.content.find((b) => b.type === "tool_use");
    if (!block || !("input" in block)) continue;
    const input = obj(block.input);
    const settled = settleRead(input, sources);
    // Relance : ce qu'elle ne prouve pas garde la preuve du premier passage.
    if (best) {
      const first = best.settled;
      settled.criteria = settled.criteria.map((c, i) => (c.level === null ? first.criteria[i] : c));
      if (settled.missing.includes("blocker")) settled.blocker = first.blocker;
    }
    best = { settled, summary: stripEmDashes(str(input.summary)) };
    if (settled.missing.length === 0) break;
    console.warn(`[clients/relationship-read] unproven (attempt ${attempt}): ${settled.missing.join(", ")}`);
    retry = `Ta réponse précédente a été refusée pour : ${settled.missing.join(", ")}. L'extrait est introuvable mot pour mot dans les échanges, ou il est dit par Coachello. Refais toute l'appréciation : recopie exactement des extraits du client (une seule prise de parole), ou mets 0 (none pour blocker) s'il n'y a pas de preuve.`;
  }
  if (!best || best.settled.criteria.every((c) => c.level === null)) throw new Error("Relationship read returned nothing usable");
  return {
    version: READ_VERSION,
    read_at: new Date(now).toISOString(),
    summary: best.summary,
    criteria: best.settled.criteria,
    blocker: best.settled.blocker,
    meetings: meetings.map((m) => m.recording_id),
    emails: emails.map(emailKey),
  };
}
