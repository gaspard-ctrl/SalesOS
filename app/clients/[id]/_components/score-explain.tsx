"use client";

import { COLORS } from "@/app/clients/_components/theme";
import {
  HEALTH_WEIGHTS,
  POTENTIAL_RULES,
  THEME_LABEL,
  THEME_QUESTION,
  type ClientAdoption,
  type Potential,
  type ScoreComponent,
  type ThemeScore,
} from "@/lib/clients/adoption-types";
import type { Health, HealthPillar } from "@/lib/clients/types";
import { RELATIONSHIP_TONE_WEIGHT, relationshipOf } from "@/lib/clients/health";
import { PROGRAM_MIN_STARTED, type ProgramScore } from "@/lib/clients/platform-programs";

// Health complet (fiche) ou compact (liste /clients) : la bulle n'utilise que ces champs.
export type HealthTipInput = Pick<Health, "score"> &
  Partial<Pick<Health, "pillars" | "model" | "blended_score" | "relationship_score" | "relationship_parts" | "breakdown" | "baseline" | "phase" | "tone">>;

// Contenu des bulles (i) et du popup "How is this computed?" : chaque score
// avec ses mesures, sa fenêtre, sa règle de notation et son poids. Une seule
// source pour l'explication, partout où un score s'affiche.

export function scoreColor(score: number | null | undefined): string {
  if (score === null || score === undefined) return COLORS.ink4;
  if (score >= 70) return COLORS.ok;
  if (score >= 40) return COLORS.warn;
  return COLORS.err;
}

export function ScoreBar({ score, height = 6, width }: { score: number | null; height?: number; width?: number | string }) {
  return (
    <div style={{ width: width ?? "100%", height, background: COLORS.sand, borderRadius: 99, overflow: "hidden", flexShrink: 0 }}>
      {score !== null && <div style={{ width: `${Math.max(2, Math.min(100, score))}%`, height, background: scoreColor(score), borderRadius: 99 }} />}
    </div>
  );
}

const pct = (n: number) => `${Math.round(n * 100)}%`;
const fmtPoints = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : "0");

function TipTitle({ children, sub }: { children: React.ReactNode; sub?: React.ReactNode }) {
  return (
    <div style={{ marginBottom: 8 }}>
      <div style={{ fontSize: 13, fontWeight: 700, color: COLORS.ink0 }}>{children}</div>
      {sub && <div style={{ fontSize: 12, color: COLORS.ink3, marginTop: 2 }}>{sub}</div>}
    </div>
  );
}

function Num({ children, color }: { children: React.ReactNode; color?: string }) {
  return <b style={{ fontVariantNumeric: "tabular-nums", color: color ?? COLORS.ink0, fontWeight: 700 }}>{children}</b>;
}

function Muted({ children, style }: { children: React.ReactNode; style?: React.CSSProperties }) {
  return <div style={{ fontSize: 11.5, color: COLORS.ink3, lineHeight: 1.45, ...style }}>{children}</div>;
}

/** Une composante notée : mesure, note, poids, règle, fenêtre ou raison. */
export function ComponentRow({ c, first }: { c: ScoreComponent; first?: boolean }) {
  const scored = c.status === "scored" && c.score !== null;
  return (
    <div style={{ padding: "7px 0", borderTop: first ? "none" : `1px solid ${COLORS.line}` }}>
      <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
        <span style={{ flex: 1, minWidth: 0, fontWeight: 600, color: COLORS.ink0 }}>{c.label}</span>
        {scored ? (
          <Num color={scoreColor(c.score)}>{c.score}</Num>
        ) : (
          <span style={{ fontSize: 11, fontWeight: 600, color: c.status === "needs_data" ? COLORS.ink3 : COLORS.warn, whiteSpace: "nowrap" }}>
            {c.status === "needs_data" ? "Needs platform data" : "Not scored"}
          </span>
        )}
      </div>
      <div style={{ color: COLORS.ink1, marginTop: 1 }}>{c.value_text}</div>
      <Muted>
        {c.target_text}
        {c.weight ? ` · weight ${c.weight}` : ""}
        {c.window_text ? ` · ${c.window_text}` : ""}
      </Muted>
      {c.reason && <Muted style={{ color: scored ? COLORS.ink3 : COLORS.warn }}>{c.reason}</Muted>}
    </div>
  );
}

/** Les mesures que la plateforme n'envoie pas ne s'affichent pas (elles gardent leur place dans la couverture du thème). */
const visible = (t: ThemeScore) => t.components.filter((c) => c.status !== "needs_data");

export function ThemeTip({ theme }: { theme: ThemeScore }) {
  return (
    <>
      <TipTitle sub={`${THEME_QUESTION[theme.theme]} Average of the measures below, weighted, each scored from 0 to 100.`}>
        {THEME_LABEL[theme.theme]}: {theme.score ?? "not scored"}
      </TipTitle>
      {visible(theme).map((c, i) => (
        <ComponentRow key={c.key} c={c} first={i === 0} />
      ))}
      {theme.skipped && <Muted style={{ marginTop: 6, color: COLORS.warn }}>{theme.skipped}</Muted>}
      {typeof theme.coverage === "number" && theme.coverage < 1 && theme.score !== null && (
        <Muted style={{ marginTop: 6 }}>
          Based on {pct(theme.coverage)} of the measures: the ones without data are left out and the others share their weight.
        </Muted>
      )}
    </>
  );
}

export function UsageTip({ adoption }: { adoption: ClientAdoption }) {
  const a = adoption.themes.activation;
  const r = adoption.themes.retention;
  return (
    <>
      <TipTitle sub="Usage = average of Activation and Retention (50/50). If one is not scored, the other counts alone.">
        Usage: {adoption.usage_score ?? "not scored"}
      </TipTitle>
      {[a, r].map((t) => (
        <div key={t.theme} style={{ marginTop: 6 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 700, color: COLORS.ink0 }}>
            <span style={{ flex: 1 }}>{THEME_LABEL[t.theme]}</span>
            <Num color={scoreColor(t.score)}>{t.score ?? "-"}</Num>
          </div>
          <div style={{ paddingLeft: 10, borderLeft: `2px solid ${COLORS.line}`, marginTop: 2 }}>
            {visible(t).map((c, i) => (
              <ComponentRow key={c.key} c={c} first={i === 0} />
            ))}
            {t.skipped && <Muted style={{ color: COLORS.warn, paddingBottom: 4 }}>{t.skipped}</Muted>}
          </div>
        </div>
      ))}
      <Muted style={{ marginTop: 8 }}>Platform data on {adoption.primary_type === "human" ? "human coaching" : "AI coaching"}. Details in the Usage tab.</Muted>
    </>
  );
}

export function SatisfactionTip({ adoption }: { adoption: ClientAdoption }) {
  const t = adoption.themes.satisfaction;
  const d90 = adoption.ratings.d90?.ratings;
  return (
    <>
      <TipTitle sub="Average rating of the last 90 days, on 100: 5.0 = 100, 4.5 = 80, 4.0 = 60, 2.5 or less = 0. Needs 10 ratings.">
        Satisfaction: {t.score ?? "not scored"}
      </TipTitle>
      {t.components.map((c, i) => (
        <ComponentRow key={c.key} c={c} first={i === 0} />
      ))}
      {t.skipped && <Muted style={{ color: COLORS.warn }}>{t.skipped}</Muted>}
      {d90 && (d90.coachello_coaches.count > 0 || d90.client_coaches.count > 0) && (
        <Muted style={{ marginTop: 6 }}>
          Last 90 days by coach pool: Coachello coaches {d90.coachello_coaches.avg?.toFixed(1) ?? "-"} ({d90.coachello_coaches.count}), client&apos;s own coaches{" "}
          {d90.client_coaches.avg?.toFixed(1) ?? "-"} ({d90.client_coaches.count}).
        </Muted>
      )}
    </>
  );
}

export function RelationshipTip({ health }: { health: HealthTipInput }) {
  const breakdown = health.breakdown ?? [];
  const baseline = health.baseline ?? 50;
  const tw = Math.round(RELATIONSHIP_TONE_WEIGHT * 100);
  const full = { ...health, label: "green", drivers: [], computed_at: "" } as Health;
  const rel = breakdown.length ? relationshipOf(full) : { score: health.relationship_score ?? health.score, parts: health.relationship_parts ?? null };
  const rows = breakdown.filter((d) => d.signal !== "tone");
  const toneDriver = breakdown.find((d) => d.signal === "tone");
  return (
    <>
      <TipTitle sub={`${100 - tw}% engagement (starts at ${baseline}, five signals from HubSpot and Claap add or remove points) + ${tw}% tone of the exchanges (AI, on 100).`}>
        Relationship: {rel.score}
      </TipTitle>
      {breakdown.length === 0 ? (
        <Muted>Computed with the previous model, refresh the account to see each signal.</Muted>
      ) : (
        <>
          {rows.map((d, i) => (
            <div key={d.signal ?? i} style={{ display: "flex", gap: 8, padding: "5px 0", borderTop: i === 0 ? "none" : `1px solid ${COLORS.line}` }}>
              <span style={{ flex: 1, minWidth: 0, color: d.skipped ? COLORS.warn : COLORS.ink1 }}>{d.label}</span>
              <Num color={(d.points ?? 0) > 0 ? COLORS.ok : (d.points ?? 0) < 0 ? COLORS.err : COLORS.ink2}>{fmtPoints(d.points ?? 0)}</Num>
            </div>
          ))}
          <div style={{ display: "flex", gap: 8, padding: "6px 0", borderTop: `1px solid ${COLORS.lineStrong}`, fontWeight: 700, color: COLORS.ink0 }}>
            <span style={{ flex: 1 }}>Engagement · {100 - tw}%</span>
            <Num>{rel.parts?.engagement ?? "-"}</Num>
          </div>
          <div style={{ display: "flex", gap: 8, padding: "6px 0", borderTop: `1px solid ${COLORS.line}` }}>
            <span style={{ flex: 1, minWidth: 0, color: COLORS.ink1 }}>
              <b style={{ color: COLORS.ink0 }}>Tone · {tw}%</b> {toneDriver?.detail ? `· ${toneDriver.detail}` : ""}
            </span>
            <Num color={scoreColor(rel.parts?.tone ?? null)}>{rel.parts?.tone ?? "-"}</Num>
          </div>
          <Muted>
            {rel.parts?.tone == null
              ? "No readable tone (no meeting or client email in 90 days): the score is the engagement alone."
              : `${100 - tw}% × ${rel.parts.engagement} + ${tw}% × ${rel.parts.tone} = ${rel.score}`}
          </Muted>
        </>
      )}
      {health.phase && <Muted style={{ marginTop: 6 }}>Silence thresholds of a {health.phase.key} account.</Muted>}
    </>
  );
}

function pillarLine(p: HealthPillar) {
  return (
    <div key={p.key} style={{ display: "grid", gridTemplateColumns: "1fr auto auto auto", gap: 10, alignItems: "baseline", padding: "5px 0", borderTop: `1px solid ${COLORS.line}` }}>
      <span style={{ fontWeight: 600, color: p.score === null ? COLORS.ink3 : COLORS.ink0 }}>{p.label}</span>
      <Num color={scoreColor(p.score)}>{p.score ?? "-"}</Num>
      <span style={{ color: COLORS.ink3, fontVariantNumeric: "tabular-nums" }}>× {pct(p.effective_weight)}</span>
      <span style={{ fontVariantNumeric: "tabular-nums", minWidth: 38, textAlign: "right", color: COLORS.ink1 }}>{p.contribution !== null ? `= ${Math.round(p.contribution)}` : ""}</span>
    </div>
  );
}

/** Santé d'un programme de la plateforme (lib/clients/platform-programs.ts). */
export function ProgramHealthTip({ score }: { score: ProgramScore }) {
  const lines = [
    { label: "Relationship of the account", value: "same for all its programs", score: score.relationship },
    { label: "Usage of the program", value: "average of activation and retention", score: score.usage },
  ];
  return (
    <>
      <TipTitle sub="50% relationship of the account + 50% usage of the program. Ratings are not counted: the platform only gives them for the whole account.">
        Program health: {score.health ?? "not scored"}
      </TipTitle>
      {score.reason && <Muted style={{ marginTop: 6, color: COLORS.warn }}>{score.reason}</Muted>}
      {[...lines, ...score.measures].map((m) => (
        <div key={m.label} style={{ display: "flex", alignItems: "baseline", gap: 8, padding: "5px 0", borderTop: `1px solid ${COLORS.line}`, color: COLORS.ink1 }}>
          <span style={{ flex: 1 }}>
            {m.label} <span style={{ color: COLORS.ink3 }}>{m.value}</span>
          </span>
          <Num color={scoreColor(m.score)}>{m.score ?? "-"}</Num>
        </div>
      ))}
      {score.usage !== null && score.retention === null && <Muted style={{ marginTop: 6 }}>Fewer than {PROGRAM_MIN_STARTED} users started: only the start rate counts for now.</Muted>}
    </>
  );
}

/** Bulle du score global : la formule, chaque pilier avec son poids et sa contribution. */
export function HealthTip({ health }: { health: HealthTipInput }) {
  const pillars = health.pillars ?? [];
  if (pillars.length === 0) {
    return <RelationshipTip health={health} />;
  }
  const redistributed = pillars.some((p) => p.score === null);
  const blended = health.model === "shadow" ? health.blended_score : health.score;
  return (
    <>
      <TipTitle sub={`Health = ${pct(HEALTH_WEIGHTS.relationship)} Relationship + ${pct(HEALTH_WEIGHTS.usage)} Usage + ${pct(HEALTH_WEIGHTS.satisfaction)} Satisfaction`}>
        How the health score is computed
      </TipTitle>
      {pillars.map(pillarLine)}
      <div style={{ display: "flex", justifyContent: "space-between", padding: "6px 0 0", borderTop: `2px solid ${COLORS.ink0}`, fontWeight: 700, color: COLORS.ink0 }}>
        <span>{health.model === "shadow" ? "With usage" : "Health"}</span>
        <Num color={scoreColor(blended ?? null)}>{blended ?? "-"}</Num>
      </div>
      {redistributed && (
        <Muted style={{ marginTop: 6 }}>
          {pillars
            .filter((p) => p.score === null)
            .map((p) => `${p.label} not scored (${(p.skipped ?? "no data").replace(/\.$/, "")})`)
            .join(". ")}
          . Its weight goes to the other pillars, so a missing source never costs points.
        </Muted>
      )}
      {health.model === "shadow" && (
        <Muted style={{ marginTop: 6, color: COLORS.info }}>
          Shadow mode: the score shown everywhere is still Relationship only ({health.relationship_score ?? health.score}). Usage counts once the setting is switched on.
        </Muted>
      )}
      <Muted style={{ marginTop: 6 }}>Healthy 70 or more, Needs attention 40 to 69, At risk below 40.</Muted>
    </>
  );
}

export function PillarTip({ pillar, health, adoption }: { pillar: HealthPillar; health: HealthTipInput; adoption: ClientAdoption | null | undefined }) {
  if (pillar.key === "relationship") return <RelationshipTip health={health} />;
  if (!adoption) {
    return (
      <>
        <TipTitle>{pillar.label}: not scored</TipTitle>
        <Muted>{pillar.skipped ?? "No platform data."} Its weight goes to the other pillars.</Muted>
      </>
    );
  }
  if (pillar.key === "usage") return <UsageTip adoption={adoption} />;
  return <SatisfactionTip adoption={adoption} />;
}

export function PotentialTip({ potential }: { potential: Potential }) {
  const R = POTENTIAL_RULES;
  const C = R.relationship.criteria;
  const hc = R.headcount.tiers;
  return (
    <>
      <TipTitle sub={`Room to grow on the account, outside the health score: relationship ${R.max.relationship}, usage ${R.max.usage}, session ratings ${R.max.satisfaction}, headcount ${R.max.headcount}. A block without data is left out of the total, but there is no score without the relationship.`}>
        Potential: {potential.score ?? "not scored"}
        {potential.level ? ` (${potential.level})` : ""}
        {potential.measured_points != null && potential.total_points ? `, measured on ${potential.measured_points} of ${potential.total_points} points` : ""}
      </TipTitle>
      {potential.reason && <Muted style={{ marginBottom: 6 }}>{potential.reason}</Muted>}
      {potential.signals.map((s, i) => (
        <div key={s.key} style={{ padding: "6px 0", borderTop: i === 0 ? "none" : `1px solid ${COLORS.line}` }}>
          <div style={{ display: "flex", gap: 8, alignItems: "baseline" }}>
            <span style={{ flex: 1, fontWeight: 600, color: COLORS.ink0 }}>{s.label}</span>
            {s.status === "scored" ? (
              <Num>
                {s.points}/{s.max}
              </Num>
            ) : (
              <span style={{ fontSize: 11, fontWeight: 600, color: COLORS.ink3 }}>Not measured</span>
            )}
          </div>
          {s.parts?.length ? (
            s.parts.map((p) => (
              <div key={p.key} style={{ display: "flex", gap: 8, fontSize: 12, color: COLORS.ink2, paddingTop: 2 }}>
                <span style={{ flex: 1 }}>{p.label}</span>
                <span style={{ fontVariantNumeric: "tabular-nums" }}>{p.points === null ? "Not proven" : p.max ? `${p.points}/${p.max}` : p.points}</span>
              </div>
            ))
          ) : (
            <Muted>
              {s.detail}
              {s.note ? ` ${s.note}` : ""}
            </Muted>
          )}
        </div>
      ))}
      <Muted style={{ marginTop: 6 }}>
        Relationship: AI reads the meetings and emails of the last 6 months and rates five criteria from 0 to 4 (wants more {C.expansion}, openings {C.openings}, value {C.value}, drive {C.momentum}, budget {C.means}). Each
        rating needs a client quote checked word for word. A blocker takes off {R.relationship.blocker.soft} to {R.relationship.blocker.hard} points.
      </Muted>
      <Muted style={{ marginTop: 4 }}>
        Usage: credits used {R.usage.consumption} (full at {R.consumption.full}% used or projected; else new users in 90 days, full at +{R.new_users.full}%), started users {R.usage.started} (full at {R.started.full}%; else
        onboarding finished), sessions per user {R.usage.depth} (else users who stopped after one). A missing measure gives its points to the others.
      </Muted>
      <Muted style={{ marginTop: 4 }}>
        Ratings: {R.rating.points.full} from {R.rating.human.full} / 5, {R.rating.points.good} from {R.rating.human.good} (AI: {R.rating.ai.full} and {R.rating.ai.good}), 10 ratings at least. Headcount: {hc[0].points} below{" "}
        {hc[0].under}% of employees enrolled, {hc[1].points} below {hc[1].under}%, {hc[2].points} below {hc[2].under}%.
      </Muted>
      <Muted style={{ marginTop: 4 }}>High 60 or more, Medium 30 to 59, Low below 30.</Muted>
    </>
  );
}
