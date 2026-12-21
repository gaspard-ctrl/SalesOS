// Composition du health score final (plan csm-metrics-adoption §10, décision
// d'Arthur du 2026-12-11) :
//
//   Health = 40 % Relationship + 40 % Usage + 20 % Satisfaction
//
//   - Relationship = le score des 6 signaux (lib/clients/health.ts), inchangé ;
//   - Usage = moyenne de Activation et Retention (lib/clients/adoption.ts) ;
//   - Satisfaction = note des sessions (ou AI) sur 90 jours, ramenée sur 100.
// Un pilier sans donnée (client non relié à la plateforme, trop peu de notes)
// ne coûte rien : son poids est redistribué sur les piliers notés, et la raison
// est gardée dans le pilier. Client non relié : Health = Relationship.
//
// Mode (réglage platform_adoption) : off = relation seule, sans piliers ;
// shadow = score inchangé (relation), piliers et blended_score calculés pour
// comparaison ; on = score composé. Pur, sans I/O.

import { HEALTH_WEIGHTS, THEME_LABEL, type AdoptionMode, type ClientAdoption } from "./adoption-types";

// Ce que la composition lit de l'usage (la liste /clients n'en charge que ça).
export type AdoptionForHealth = Pick<ClientAdoption, "usage_score" | "satisfaction_score" | "themes" | "freshness" | "computed_at">;
import type { Health, HealthLabel, HealthPillar } from "./types";
import { relationshipOf } from "./health";

/** Score du snapshot d'historique précédent (tendance), hors calcul courant. */
export function previousScoreOf(health: Health | null, history: Array<{ score: number; computed_at: string }> | null | undefined): number | null {
  const h = history ?? [];
  const last = h[h.length - 1];
  if (!last) return null;
  if (health && last.computed_at === health.computed_at) return h[h.length - 2]?.score ?? null;
  return last.score;
}

export function labelFromScore(score: number): HealthLabel {
  if (score >= 70) return "green";
  if (score >= 40) return "yellow";
  return "red";
}

function trendOf(score: number, prev: number | null): Health["trend"] {
  if (prev === null || !Number.isFinite(prev)) return undefined;
  if (score > prev + 5) return "up";
  if (score < prev - 5) return "down";
  return "stable";
}

function usageNote(a: AdoptionForHealth): string {
  const act = a.themes.activation.score;
  const ret = a.themes.retention.score;
  return `${THEME_LABEL.activation} ${act ?? "not scored"} · ${THEME_LABEL.retention} ${ret ?? "not scored"}`;
}

function satisfactionNote(a: AdoptionForHealth): string | null {
  const c = a.themes.satisfaction.components[0];
  if (!c || c.status !== "scored") return null;
  return `${c.label} ${c.value_text}${c.window_text ? `, ${c.window_text.replace(/ \(.*\)$/, "").toLowerCase()}` : ""}`;
}

/** Piliers notés ou non, poids redistribués sur les piliers notés. */
export function buildPillars(relationshipScore: number, adoption: AdoptionForHealth | null): { pillars: HealthPillar[]; blended: number } {
  const raw: Array<Omit<HealthPillar, "effective_weight" | "contribution">> = [
    {
      key: "relationship",
      label: "Relationship",
      score: relationshipScore,
      weight: HEALTH_WEIGHTS.relationship,
      note: "70% engagement (last contact, meetings, HubSpot activity, client contacts, risk news) + 30% tone of the exchanges",
    },
    adoption
      ? {
          key: "usage",
          label: "Usage",
          score: adoption.usage_score,
          weight: HEALTH_WEIGHTS.usage,
          skipped: adoption.usage_score === null ? adoption.themes.activation.skipped ?? adoption.themes.retention.skipped ?? "No usage measure available yet." : null,
          note: usageNote(adoption),
        }
      : { key: "usage", label: "Usage", score: null, weight: HEALTH_WEIGHTS.usage, skipped: "No platform account linked to this client." },
    adoption
      ? {
          key: "satisfaction",
          label: "Satisfaction",
          score: adoption.satisfaction_score,
          weight: HEALTH_WEIGHTS.satisfaction,
          skipped: adoption.satisfaction_score === null ? adoption.themes.satisfaction.skipped ?? "No ratings yet." : null,
          note: satisfactionNote(adoption),
        }
      : { key: "satisfaction", label: "Satisfaction", score: null, weight: HEALTH_WEIGHTS.satisfaction, skipped: "No platform account linked to this client." },
  ];
  const total = raw.reduce((s, p) => s + (p.score !== null ? p.weight : 0), 0);
  const pillars: HealthPillar[] = raw.map((p) => {
    const eff = p.score !== null && total > 0 ? p.weight / total : 0;
    return { ...p, effective_weight: Math.round(eff * 1000) / 1000, contribution: p.score !== null ? Math.round(p.score * eff * 10) / 10 : null };
  });
  const blended = Math.round(pillars.reduce((s, p) => s + (p.score !== null ? p.score * (p.weight / total) : 0), 0));
  return { pillars, blended: Math.max(0, Math.min(100, blended)) };
}

/**
 * Health final à partir du health relation (calculé au refresh) et de l'usage
 * (scores du lundi). `relationship` peut être un health déjà composé : on
 * repart alors de son relationship_score. `prevScore` = score du dernier
 * snapshot d'historique (tendance).
 */
export function composeHealth(relationship: Health, adoption: AdoptionForHealth | null, mode: AdoptionMode, prevScore: number | null): Health {
  // Relationship = 70 % engagement + 30 % ton (recalculé depuis la
  // décomposition pour un health d'avant cette règle).
  const rel = relationshipOf(relationship);
  const relScore = rel.score;
  const base: Health = { ...relationship, relationship_score: relScore, relationship_parts: rel.parts ?? relationship.relationship_parts, composed_at: new Date().toISOString() };
  // Retire les éventuelles traces d'une composition précédente.
  const relGaps = (relationship.data_gaps ?? []).filter((g) => !g.startsWith("Platform usage"));

  if (mode === "off") {
    const score = relScore;
    return {
      ...base,
      score,
      label: labelFromScore(score),
      model: "relationship",
      pillars: undefined,
      blended_score: undefined,
      adoption_computed_at: null,
      data_gaps: relGaps,
      trend: trendOf(score, prevScore) ?? relationship.trend,
    };
  }

  const { pillars, blended } = buildPillars(relScore, adoption);
  const score = mode === "on" ? blended : relScore;
  const gaps = [...relGaps];
  if (adoption?.freshness.stale) gaps.push(`Platform usage: ${adoption.freshness.stale}`);
  return {
    ...base,
    score,
    label: labelFromScore(score),
    model: mode === "on" ? "blended" : "shadow",
    pillars,
    blended_score: mode === "shadow" ? blended : undefined,
    adoption_computed_at: adoption?.computed_at ?? null,
    data_gaps: gaps,
    trend: trendOf(score, prevScore) ?? relationship.trend,
  };
}
