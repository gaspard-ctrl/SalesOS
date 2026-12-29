"use client";

import { ArrowRight } from "lucide-react";
import { COLORS } from "@/app/clients/_components/theme";
import type { Potential, PotentialSignal } from "@/lib/clients/adoption-types";
import { InfoTip } from "./info-tip";
import { PotentialTip } from "./score-explain";
import { Card, CardHeader, Tag } from "./ui";

// Carte "Potential" de Key insights (demande d'Arthur du 2026-12-22) : le score
// et un fait par signal, sans points (la règle et les points sont dans le (i),
// le détail et les extraits du client dans l'onglet Usage). Dit sur combien de points le score repose :
// un 100 mesuré sur la taille et les notes seules ne vaut pas un 100 complet.

const ROW_LABEL: Record<string, string> = {
  relationship: "Relationship",
  consumption: "Credits used",
  new_users: "New users",
  started: "Started",
  onboarded: "Onboarded",
  depth: "Sessions",
  stopped_after_one: "Stopped early",
  headcount: "Headcount",
  // Calculs d'avant le 2026-12-28.
  expansion: "Expansion",
  satisfaction: "Ratings",
};

function Row({ s }: { s: PotentialSignal }) {
  const measured = s.status === "scored";
  return (
    <div style={{ display: "flex", gap: 10, alignItems: "baseline", padding: "5px 0", borderTop: `1px solid ${COLORS.line}` }}>
      <span style={{ width: 88, flexShrink: 0, fontSize: 11.5, color: COLORS.ink3 }}>{ROW_LABEL[s.key] ?? s.label}</span>
      <span style={{ flex: 1, minWidth: 0, fontSize: 12.5, lineHeight: 1.4, color: measured ? COLORS.ink1 : COLORS.ink4 }}>
        {measured ? s.short ?? s.detail : "Not measured"}
      </span>
    </div>
  );
}

export function PotentialCard({ potential, onOpen }: { potential: Potential; onOpen: () => void }) {
  const p = potential;
  const missing = p.signals.filter((s) => s.status !== "scored");
  const partial = p.measured_points != null && p.total_points != null && p.measured_points < p.total_points;
  // Ce qui a été lu, et pourquoi les nouveaux inscrits remplacent les crédits.
  const noteOf = (key: string) => p.signals.find((s) => s.key === key && s.status === "scored")?.note ?? null;
  const note = [noteOf("relationship"), noteOf("new_users")].filter(Boolean).join(" ") || null;

  return (
    <Card padding="16px 20px">
      <CardHeader
        style={{ marginBottom: 10 }}
        title={
          <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
            Potential
            <span style={{ fontSize: 15, fontWeight: 800, color: COLORS.ink0, fontVariantNumeric: "tabular-nums" }}>{p.score ?? "-"}</span>
            {p.level && <Tag tone={p.level === "high" ? "info" : "neutral"}>{p.level.charAt(0).toUpperCase() + p.level.slice(1)}</Tag>}
            <InfoTip label="How potential is computed">
              <PotentialTip potential={p} />
            </InfoTip>
          </span>
        }
        meta="Beta"
      />
      {p.score === null && p.reason && <div style={{ fontSize: 12.5, color: COLORS.ink2, marginBottom: 8, lineHeight: 1.45 }}>Not scored: {p.reason}</div>}
      <div>
        {p.signals.map((s) => (
          <Row key={s.key} s={s} />
        ))}
      </div>
      {(partial || note) && (
        <div style={{ fontSize: 11.5, color: COLORS.ink3, marginTop: 8, lineHeight: 1.45 }}>
          {partial ? `Measured on ${p.measured_points} of ${p.total_points} points (${missing.map((s) => (ROW_LABEL[s.key] ?? s.label).toLowerCase()).join(", ")} not measured). ` : ""}
          {note ?? ""}
        </div>
      )}
      <button
        type="button"
        className="ch-name-btn"
        onClick={onOpen}
        style={{ marginTop: 10, fontSize: 12.5, fontWeight: 600, color: COLORS.ink1, display: "inline-flex", alignItems: "center", gap: 5, textDecoration: "underline", textUnderlineOffset: 3 }}
      >
        Open the Usage tab
        <ArrowRight size={13} />
      </button>
    </Card>
  );
}
