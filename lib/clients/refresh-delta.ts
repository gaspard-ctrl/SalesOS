// Refresh incrémental des fiches clients (plan __documentation/llm-cost-reduction-plan.md,
// levier L1, décision d'Arthur du 2026-12-11).
//
// Avant : chaque refresh avec une activité nouvelle renvoyait TOUT le compte
// (~100 000 tokens : transcripts de tous les meetings, toute l'activité HubSpot)
// aux 4 appels IA, qui relisaient et reformulaient des faits déjà extraits.
// Maintenant : la fiche telle qu'elle est (fields en texte compact) + seulement
// ce qui est arrivé depuis la dernière extraction (meetings, emails, notes,
// appels, Slack). L'IA ne renvoie que ce que ces nouveautés ajoutent, précisent
// ou contredisent ; la fusion (merge-fields.ts, mergePrograms) ne vide jamais
// un field ni un programme non renvoyé.
//
// Filet de sécurité : relecture complète (l'ancien calcul) à l'enrichissement,
// à une fusion, au retrait d'un meeting, à l'ajout d'une company, au bouton
// "Detect programs", et une fois par trimestre par fiche (jour décalé par
// fiche pour étaler le coût). Réglage client_refresh_mode (full | incremental).

import type { DealEngagementSnapshot } from "../hubspot";
import { renderClientContextForPrompt, type ClientEnrichmentContext } from "./context";
import { SECTION_DEFINITIONS, type ClientFieldValue, type ClientFields } from "./types";

const DAY = 86_400_000;
// Relecture complète au plus tard tous les 90 jours, + 0 à 13 jours selon la
// fiche (sinon toutes les fiches relues la même semaine).
const FULL_READ_EVERY_DAYS = 90;
const FULL_READ_JITTER_DAYS = 14;

export const INCREMENTAL_FIELDS_ADDENDUM = `MISE À JOUR INCRÉMENTALE : tu reçois la FICHE ACTUELLE (déjà extraite des échanges passés) puis UNIQUEMENT les NOUVEAUX échanges depuis la dernière mise à jour.
- Ne renvoie une valeur (non nulle) que pour un field que ces nouveaux échanges AJOUTENT, PRÉCISENT ou CONTREDISENT. Pour tous les autres, renvoie value null : la valeur de la fiche est gardée telle quelle.
- Ne reformule jamais une valeur de la fiche (ni traduction, ni changement de format de nombre ou de date) : si le sens ne change pas, renvoie null.
- Quand un nouvel échange contredit la fiche, la nouveauté prime : renvoie la nouvelle valeur avec sa source (le nouvel échange) et evidence_date.
- La fiche actuelle sert de contexte, elle n'est jamais une source à citer.
- Un field que tu mets à jour se renvoie avec sa valeur COMPLÈTE : la valeur de la fiche reprise mot pour mot, plus seulement ce que les nouveaux échanges changent ou ajoutent. Ne renvoie jamais la seule partie nouvelle d'un texte. Pour une liste (points de vigilance, contacts, suivi attendu...), renvoie la liste entière : tous les éléments de la fiche encore vrais, mot pour mot, plus les nouveaux ; ne retire qu'un élément qu'un nouvel échange rend faux.`;

export const INCREMENTAL_PROGRAMS_NOTE = `\n\nMISE À JOUR INCRÉMENTALE : le contexte ne contient que les NOUVEAUX échanges depuis la dernière mise à jour ; les programmes déjà connus sont listés plus bas avec leurs attributs. Ne renvoie que les programmes que ces nouveaux échanges créent, complètent, font changer de statut ou contredisent, avec seulement les attributs concernés (les autres à null). Un programme connu que les nouveaux échanges ne concernent pas : ne le renvoie pas, il est gardé tel quel. Ne reformule jamais un attribut déjà connu. Quand deux sources se contredisent, la plus RÉCENTE prime.`;

/** Engagement qui déclenche une extraction (levier L4) : email ENTRANT, appel, meeting. Ni email sortant, ni note interne. */
export function isTriggeringEngagement(e: DealEngagementSnapshot): boolean {
  if (e.type === "email") return e.direction === "in";
  return e.type === "call" || e.type === "meeting";
}

function hashDays(id: string): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return h % FULL_READ_JITTER_DAYS;
}

/** La relecture complète trimestrielle de cette fiche est-elle due ? */
export function fullReadDue(clientId: string, fullExtractedAt: string | null | undefined, now = Date.now()): boolean {
  if (!fullExtractedAt) return true;
  const t = Date.parse(fullExtractedAt);
  if (!Number.isFinite(t)) return true;
  return now - t > (FULL_READ_EVERY_DAYS + hashDays(clientId)) * DAY;
}

function valueText(v: unknown): string {
  if (v == null) return "";
  if (Array.isArray(v)) return v.map((x) => (typeof x === "object" ? JSON.stringify(x) : String(x))).join(" ; ");
  if (typeof v === "object") return JSON.stringify(v);
  return String(v);
}

/** Fiche actuelle en texte compact (fields non vides), pour le prompt incrémental. */
export function renderFieldsForPrompt(fields: Partial<ClientFields>): string {
  const lines: string[] = [];
  for (const section of SECTION_DEFINITIONS) {
    const sec = (fields?.[section.key] ?? {}) as Record<string, ClientFieldValue>;
    const rows = section.fields
      .map((f) => {
        const fv = sec[f.key];
        const text = valueText(fv?.value).replace(/\s+/g, " ").trim();
        if (!text) return null;
        const meta = [fv?.source?.kind === "manual" ? "saisi à la main" : null, fv?.evidence_at ? `preuve du ${fv.evidence_at}` : null].filter(Boolean).join(", ");
        return `- ${section.key}.${f.key} (${f.label}) : ${text.slice(0, 600)}${meta ? ` [${meta}]` : ""}`;
      })
      .filter((r): r is string => !!r);
    if (rows.length) lines.push(`### ${section.label}`, ...rows);
  }
  return lines.length ? lines.join("\n") : "(fiche encore vide)";
}

function after(iso: string | null | undefined, sinceTs: number): boolean {
  if (!iso) return false;
  const t = Date.parse(iso);
  return Number.isFinite(t) && t > sinceTs;
}

/**
 * Contexte réduit aux nouveautés depuis `sinceIso` : engagements HubSpot datés
 * après (tous types, emails sortants et notes compris : ils peuvent porter une
 * info), meetings Claap tenus après ou rattachés depuis (`newRecordingIds`),
 * messages Slack après (ou d'un canal lu pour la première fois). Même rendu que
 * le contexte complet, pour garder les identifiants de source.
 */
export function buildDeltaContext(
  ctx: ClientEnrichmentContext,
  sinceIso: string,
  opts: { newRecordingIds?: ReadonlySet<string>; firstReadChannels?: ReadonlySet<string> } = {},
): { ctx: ClientEnrichmentContext; counts: { meetings: number; engagements: number; slack: number } } {
  const sinceTs = Date.parse(sinceIso);
  const engagements = (ctx.deal?.engagements ?? []).filter((e) => after(e.date, sinceTs));
  const meetings = ctx.meetings.filter((m) => after(m.meeting_started_at, sinceTs) || !!opts.newRecordingIds?.has(m.recording_id));
  const slack = (ctx.slack ?? []).filter((m) => after(m.date, sinceTs) || !!opts.firstReadChannels?.has(m.channel));
  return {
    ctx: { ...ctx, deal: ctx.deal ? { ...ctx.deal, engagements } : null, meetings, slack },
    counts: { meetings: meetings.length, engagements: engagements.length, slack: slack.length },
  };
}

/** Prompt incrémental des fields : fiche actuelle + nouveaux échanges. */
export function renderIncrementalFieldsPrompt(fields: Partial<ClientFields>, delta: ClientEnrichmentContext, sinceIso: string): string {
  return [
    `## FICHE ACTUELLE (contexte, déjà extraite : ne pas la recopier ni la citer)`,
    renderFieldsForPrompt(fields),
    ``,
    `## NOUVEAUX ÉCHANGES depuis le ${sinceIso.slice(0, 10)} (seule source des valeurs à renvoyer)`,
    renderClientContextForPrompt(delta),
  ].join("\n");
}

/** Prompt incrémental des programmes et des suggestions HubSpot : les nouveaux échanges seuls (les programmes connus sont ajoutés par programs.ts). */
export function renderDeltaPrompt(delta: ClientEnrichmentContext, sinceIso: string): string {
  return `## NOUVEAUX ÉCHANGES depuis le ${sinceIso.slice(0, 10)}\n${renderClientContextForPrompt(delta)}`;
}

// ── Garde-fous de la fusion en incrémental ───────────────────────────────
// Banc du 2026-12-11 (Roquette) : même avec la consigne de renvoyer la valeur
// complète, le modèle laissait parfois tomber des éléments encore vrais d'une
// liste, réduisait une liste de contacts aux seuls contacts cités dans les
// nouveaux échanges, ou ne renvoyait que la partie nouvelle d'un texte. En
// incrémental, la valeur renvoyée est donc fusionnée avec celle de la fiche :
//  - liste de textes : un élément de la fiche est remplacé par l'élément
//    renvoyé qui lui ressemble (même sujet, version précisée), sinon gardé ;
//  - liste d'objets (contacts) : rapprochés par email, sinon par nom ; un
//    contact de la fiche non renvoyé est gardé ;
//  - texte nettement raccourci qui ne reprend pas le début de l'ancien : la
//    nouveauté est ajoutée à la suite au lieu de le remplacer.
// Un élément devenu faux ne disparaît qu'à la relecture complète (au plus tard
// au trimestre) : mieux vaut un point gardé trop longtemps qu'un point perdu.

function tokens(s: string): Set<string> {
  return new Set(
    s
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length >= 4 || /^\d{3,}$/.test(w)),
  );
}

function similar(a: string, b: string): boolean {
  const na = a.trim().toLowerCase();
  const nb = b.trim().toLowerCase();
  if (na.slice(0, 40) === nb.slice(0, 40)) return true;
  const wa = tokens(a);
  const wb = tokens(b);
  if (wa.size === 0 || wb.size === 0) return false;
  let inter = 0;
  for (const w of wa) if (wb.has(w)) inter++;
  // Recouvrement rapporté à la plus courte : une version précisée (plus
  // longue) d'un même point reste reconnue.
  return inter / Math.min(wa.size, wb.size) >= 0.5;
}

function mergeStringList(prev: string[], next: string[]): string[] {
  const out = [...prev];
  const replaced = new Set<number>();
  for (const item of next) {
    const idx = out.findIndex((old, i) => !replaced.has(i) && similar(old, item));
    if (idx >= 0) {
      out[idx] = item;
      replaced.add(idx);
    } else if (!out.some((old) => old.trim().toLowerCase() === item.trim().toLowerCase())) {
      out.push(item);
    }
  }
  return out;
}

type Obj = Record<string, unknown>;
const keyOf = (o: Obj) => {
  const email = typeof o.email === "string" ? o.email.trim().toLowerCase() : "";
  if (email) return `e:${email}`;
  const name = typeof o.name === "string" ? o.name.trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "") : "";
  return name ? `n:${name}` : null;
};

function mergeObjectList(prev: Obj[], next: Obj[]): Obj[] {
  const out = prev.map((o) => ({ ...o }));
  for (const item of next) {
    const k = keyOf(item);
    const nameKey = typeof item.name === "string" ? `n:${item.name.trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")}` : null;
    const idx = k ? out.findIndex((o) => keyOf(o) === k || (!!nameKey && keyOf({ name: o.name }) === nameKey)) : -1;
    if (idx >= 0) {
      const merged: Obj = { ...out[idx] };
      for (const [p, v] of Object.entries(item)) if (v !== null && v !== undefined && v !== "") merged[p] = v;
      out[idx] = merged;
    } else {
      out.push(item);
    }
  }
  return out;
}

export function mergeIncrementalValue(prev: unknown, next: unknown): unknown {
  if (Array.isArray(prev) && Array.isArray(next) && next.length > 0) {
    if (prev.every((x) => typeof x === "string") && next.every((x) => typeof x === "string")) return mergeStringList(prev as string[], next as string[]);
    if (prev.every((x) => x && typeof x === "object") && next.every((x) => x && typeof x === "object")) return mergeObjectList(prev as Obj[], next as Obj[]);
    return next;
  }
  if (typeof prev === "string" && typeof next === "string") {
    const old = prev.trim();
    const neu = next.trim();
    const keepsStart = neu.toLowerCase().includes(old.slice(0, 40).toLowerCase());
    if (old.length > 150 && neu.length < old.length * 0.6 && !keepsStart && !old.toLowerCase().includes(neu.toLowerCase())) return `${old} ${neu}`;
  }
  return next;
}

/** Applique mergeIncrementalValue aux fields d'une extraction incrémentale, avant la fusion habituelle. */
export function mergeIncrementalLists(prev: Partial<ClientFields>, next: Partial<ClientFields>): Partial<ClientFields> {
  const out: Record<string, Record<string, ClientFieldValue>> = {};
  for (const [sectionKey, section] of Object.entries(next as Record<string, Record<string, ClientFieldValue>>)) {
    const prevSection = ((prev as Record<string, Record<string, ClientFieldValue>>)[sectionKey] ?? {}) as Record<string, ClientFieldValue>;
    out[sectionKey] = {};
    for (const [key, fv] of Object.entries(section ?? {})) {
      const before = prevSection[key]?.value;
      out[sectionKey][key] = fv && fv.value != null && before != null ? { ...fv, value: mergeIncrementalValue(before, fv.value) } : fv;
    }
  }
  return out as Partial<ClientFields>;
}
