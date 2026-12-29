import type { DealEngagementSnapshot } from "../hubspot";
import { stripQuotedReply } from "../deals/context-sources";
import { isCoachelloEmail } from "../internal-email";
import type { ClaapMeetingForClient, ClientEnrichmentContext } from "./context";
import { meetingNotHeld } from "./health";

// Derniers échanges avec le client, toutes sources réunies (emails, calls et
// meetings HubSpot, meetings Claap), avec leur contenu lisible. Source unique
// des textes IA de la fiche (résumé du health, Next actions) : ils lisent tous
// la même chose, datée, sans l'historique cité des emails.
//
// Le fichier porte aussi le contrôle des textes générés (findUnsupportedClaim) :
// une durée, un nombre ou une date absents de ce que l'IA a lu ne s'affiche pas.

const DAY = 24 * 60 * 60 * 1000;

export type ClientExchange = {
  t: number;
  day: string; // YYYY-MM-DD
  // email_third : reçu d'une adresse hors du domaine du client (coach,
  // partenaire, prestataire). Un échange sur le compte, pas la voix du client.
  kind: "email_in" | "email_third" | "email_out" | "call" | "meeting";
  title: string | null;
  // Côté client : expéditeur de l'email reçu, participants du meeting.
  who: string | null;
  // Adresse de l'expéditeur (emails) : filiale du client ou prestataire ?
  from?: string | null;
  content: string; // "" = rien de lisible
};

// Réponses d'agenda et messages d'absence : une trace automatique, rien à lire.
const AUTOMATIC_SUBJECT =
  /^(?:invitation|updated invitation|invitation mise à jour|accepted|accepté|declined|refusé|tentatively accepted|accepté provisoirement|cancell?ed|annulé|automatic reply|réponse automatique|out of office|absence du bureau)(?=[\s:]|$)/i;

const RECAP_CHARS = 1500;
const TRANSCRIPT_HEAD = 700;
const TRANSCRIPT_TAIL = 1800;

/** Contenu d'un meeting : le recap, sinon le début et la fin du transcript (la suite à donner se dit à la fin). */
export function meetingContent(m: ClaapMeetingForClient): string {
  if (m.meeting_recap_summary?.trim()) return m.meeting_recap_summary.trim().slice(0, RECAP_CHARS);
  const t = m.transcript_text?.trim();
  if (!t) return "";
  if (t.length <= TRANSCRIPT_HEAD + TRANSCRIPT_TAIL) return `(transcript) ${t}`;
  return `(transcript, start and end) ${t.slice(0, TRANSCRIPT_HEAD)}\n[...]\n${t.slice(-TRANSCRIPT_TAIL)}`;
}

/** Texte d'un email sans l'historique cité, d'une note ou d'un call tel quel. */
export function engagementContent(e: DealEngagementSnapshot, maxChars: number): string {
  const text = e.type === "email" ? stripQuotedReply(e.body ?? "") : (e.body ?? "");
  return (
    text
      .replace(/\s+/g, " ")
      // En-tête de citation coupé sur deux lignes par le client mail ("On Wed,
      // Dec 16, 2026 at 11:16 AM ... wrote:") : il reste seul en fin de texte.
      .replace(/ (?:On|Le) .{4,220}(?:wrote|a écrit) ?: ?$/i, "")
      .trim()
      .slice(0, maxChars)
  );
}

export function listClientExchanges(ctx: ClientEnrichmentContext, now = Date.now(), maxChars = 900): ClientExchange[] {
  const names = new Map<string, string>();
  for (const c of ctx.deal?.contacts ?? []) {
    const name = [c.firstname, c.lastname].filter(Boolean).join(" ").trim();
    if (c.email && name) names.set(c.email.trim().toLowerCase(), name);
  }
  const nameOf = (email: string | null | undefined, fallback?: string | null) => {
    const e = email?.trim().toLowerCase() ?? "";
    return names.get(e) || fallback?.trim() || e || null;
  };
  const time = (iso: string | null | undefined) => {
    const t = iso ? new Date(iso).getTime() : NaN;
    return Number.isFinite(t) && t <= now ? t : null;
  };

  // Domaines du client : company du deal, plus ceux de ses contacts qui portent
  // le même nom (mbda.fr / mbda-systems.com). Inconnu = on ne distingue pas.
  const companyDomain = ctx.deal?.company?.domain?.toLowerCase().replace(/^www\./, "") ?? null;
  const brand = companyDomain?.split(".")[0] ?? null;
  const isThirdParty = (email: string | null | undefined) => {
    const domain = email?.split("@")[1]?.toLowerCase();
    if (!companyDomain || !brand || !domain) return false;
    const base = domain.split(".").slice(-2)[0] ?? "";
    return domain !== companyDomain && !domain.endsWith(`.${companyDomain}`) && !base.includes(brand) && !(base.length >= 4 && brand.includes(base));
  };

  const out: ClientExchange[] = [];
  for (const m of ctx.meetings ?? []) {
    const t = time(m.meeting_started_at);
    if (t === null) continue;
    const people = (m.participants ?? []).filter((p) => p.attended !== false && !isCoachelloEmail(p.email)).map((p) => nameOf(p.email, p.name));
    out.push({
      t,
      day: new Date(t).toISOString().slice(0, 10),
      kind: "meeting",
      title: m.meeting_title,
      who: people.length ? [...new Set(people)].slice(0, 4).join(", ") : null,
      content: meetingContent(m),
    });
  }
  const claapMeetings = out.map((x) => x.t);
  for (const e of ctx.deal?.engagements ?? []) {
    const t = time(e.date);
    if (t === null || e.type === "note" || e.type === "engagement" || meetingNotHeld(e)) continue;
    if (e.type === "email" && AUTOMATIC_SUBJECT.test(e.title?.trim() ?? "")) continue;
    // Le même meeting est dans HubSpot et dans Claap : Claap a le contenu.
    if (e.type === "meeting" && claapMeetings.some((c) => Math.abs(c - t) < 2 * 60 * 60 * 1000)) continue;
    out.push({
      t,
      day: new Date(t).toISOString().slice(0, 10),
      kind: e.type !== "email" ? e.type : e.direction !== "in" ? "email_out" : isThirdParty(e.from_email) ? "email_third" : "email_in",
      title: e.title,
      who: e.type === "email" ? nameOf(e.from_email) : null,
      from: e.type === "email" ? e.from_email ?? null : null,
      content: engagementContent(e, maxChars),
    });
  }
  return out.sort((a, b) => b.t - a.t);
}

export type ExchangeFacts = {
  last: ClientExchange | null;
  lastFromClient: ClientExchange | null;
  lastMeeting: ClientExchange | null;
  // Échanges sur 90 jours.
  recentCount: number;
};

export function exchangeFacts(exchanges: ClientExchange[], now = Date.now()): ExchangeFacts {
  return {
    last: exchanges[0] ?? null,
    lastFromClient: exchanges.find((x) => x.kind === "email_in") ?? null,
    lastMeeting: exchanges.find((x) => x.kind === "meeting") ?? null,
    recentCount: exchanges.filter((x) => now - x.t <= 90 * DAY).length,
  };
}

const KIND_LABEL: Record<ClientExchange["kind"], string> = {
  email_in: "email from the client",
  email_third: "email from outside the client company, a coach or partner",
  email_out: "email from our team",
  call: "call",
  meeting: "meeting",
};

export function describeExchange(x: ClientExchange): string {
  return `${x.day}, ${KIND_LABEL[x.kind]}${x.who ? ` (${x.who})` : ""}`;
}

export function renderExchanges(exchanges: ClientExchange[], max: number): string {
  return exchanges
    .slice(0, max)
    .map((x) => `### ${describeExchange(x)}${x.title ? ` · ${x.title}` : ""}\n${x.content || "(content not available to you)"}`)
    .join("\n\n");
}

// ── Contrôle des textes générés ─────────────────────────────────────────────

const MONTHS: Array<[RegExp, number]> = [
  [/^jan/, 1], [/^f[eé]v|^feb/, 2], [/^mar/, 3], [/^avr|^apr/, 4], [/^mai|^may/, 5], [/^juin|^jun/, 6],
  [/^juil|^jul/, 7], [/^ao[uû]|^aug/, 8], [/^sep/, 9], [/^oct/, 10], [/^nov/, 11], [/^d[eé]c/, 12],
];
const MONTH_WORD =
  "janvier|janv|january|jan|février|fevrier|févr|fevr|february|feb|mars|march|mar|avril|avr|april|apr|mai|may|juin|june|jun|juillet|juil|july|jul|août|aout|august|aug|septembre|september|sept|sep|octobre|october|oct|novembre|november|nov|décembre|decembre|december|déc|dec";
const DAY_MONTH = new RegExp(`(?<![\\p{L}\\d])(\\d{1,2})(?:er|st|nd|rd|th)?\\s+(?:of\\s+)?(${MONTH_WORD})(?![\\p{L}])`, "giu");
const MONTH_DAY = new RegExp(`(?<![\\p{L}\\d]|\\d\\s)(${MONTH_WORD})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?![\\p{L}\\d:])`, "giu");

const COUNT_WORD =
  "un|une|deux|trois|quatre|cinq|six|sept|huit|neuf|dix|onze|douze|quinze|vingt|trente|plusieurs|quelques|a|an|one|two|three|four|five|seven|eight|nine|ten|eleven|twelve|several|few|many";
const UNIT_WORD = "jours?|semaines?|mois|trimestres?|ans?|années?|days?|weeks?|months?|quarters?|years?";
const DURATION = new RegExp(
  `(?<![\\p{L}\\d])(\\d+(?:[.,]\\d+)?[\\s-]*(?:${UNIT_WORD}|j|d)|(?:${COUNT_WORD})[\\s-]+(?:${UNIT_WORD}))(?![\\p{L}\\d])`,
  "giu",
);

// "11/01", "11.01.2027" : lu dans les deux sens, l'ordre jour / mois dépend de
// qui écrit.
const NUMERIC_DATE = /(?<![\d/.-])(\d{1,2})[/.](\d{1,2})(?:[/.]\d{2,4})?(?![\d/])/g;

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ");
const pad = (n: number) => String(n).padStart(2, "0");

function monthNumber(word: string): number | null {
  const w = word.toLowerCase();
  return MONTHS.find(([re]) => re.test(w))?.[1] ?? null;
}

// Jours cités dans un texte, au format MM-DD.
export function mentionedDays(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(DAY_MONTH)) {
    const mo = monthNumber(m[2]);
    if (mo) out.push(`${pad(mo)}-${pad(Number(m[1]))}`);
  }
  for (const m of text.matchAll(MONTH_DAY)) {
    const mo = monthNumber(m[1]);
    if (mo) out.push(`${pad(mo)}-${pad(Number(m[2]))}`);
  }
  return out;
}

/**
 * Première affirmation d'un texte généré que la matière lue ne porte pas, ou
 * null. Volontairement mécanique : durées, nombres et dates, c'est-à-dire ce
 * qu'un modèle invente en restant crédible ("six mois sans échange" déduit de
 * trois dates de meeting).
 *  - une durée doit figurer telle quelle dans la matière ;
 *  - un nombre écrit en chiffres aussi ;
 *  - une date (jour + mois) doit être celle d'un élément lu.
 */
export function findUnsupportedClaim(text: string, material: string): string | null {
  const source = norm(material);
  for (const m of text.matchAll(DURATION)) {
    const found = norm(m[1]);
    const inSource = new RegExp(`(?<![\\p{L}\\d])${found.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\d])`, "u").test(source);
    if (!inSource) return `the duration "${m[1]}" is not in the data`;
  }
  const days = new Set([...material.matchAll(/\d{4}-(\d{2}-\d{2})/g)].map((m) => m[1]).concat(mentionedDays(material)));
  const bothWays = (m: RegExpMatchArray) => [`${pad(Number(m[2]))}-${pad(Number(m[1]))}`, `${pad(Number(m[1]))}-${pad(Number(m[2]))}`];
  for (const m of material.matchAll(NUMERIC_DATE)) for (const d of bothWays(m)) days.add(d);
  // Hors date connue, "24/11" peut être un ratio ou une note : laissé au
  // contrôle des nombres.
  const knownDates = (t: string) => t.replace(NUMERIC_DATE, (all, a: string, b: string) => (days.has(`${pad(Number(b))}-${pad(Number(a))}`) || days.has(`${pad(Number(a))}-${pad(Number(b))}`) ? " " : all));
  for (const d of mentionedDays(text)) {
    if (!days.has(d)) return `the date ${d} (month-day) is not in the data`;
  }
  // Les dates sont déjà contrôlées : retirées des deux côtés, sinon le 12 de
  // "2026-12-21" validerait n'importe quel "12 sessions". Les années restent.
  const withoutDates = (t: string) => knownDates(t).replace(/(\d{4})-\d{2}-\d{2}/g, "$1").replace(DAY_MONTH, " ").replace(MONTH_DAY, " ");
  const numbers = new Set([...withoutDates(material).matchAll(/\d+/g)].map((m) => String(Number(m[0]))));
  for (const m of withoutDates(text).matchAll(/\d+/g)) {
    if (!numbers.has(String(Number(m[0])))) return `the number ${m[0]} is not in the data`;
  }
  return null;
}
