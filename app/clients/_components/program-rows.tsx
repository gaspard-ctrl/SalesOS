"use client";

import { COLORS } from "@/app/clients/_components/theme";
import type { PortfolioProgram } from "@/lib/clients/portfolio";
import { PROGRAM_STATUS_LABELS, type ProgramStatus } from "@/lib/clients/types";
import { DUE_LABEL } from "../[id]/_components/next-actions-card";
import { Tag, type TagTone } from "../[id]/_components/ui";

// Briques communes aux programmes vus depuis /clients : dépliant d'un compte
// dans la vue avancée (maquette A1) et vue Programs (maquette B). Mêmes
// libellés que Knowledge > Program scope.

export const COACHING_SHORT: Record<string, string> = { humain: "Human", hybride: "Hybrid", ia: "AI" };

const STATUS_TONE: Record<ProgramStatus, TagTone> = {
  live: "ok",
  poc: "info",
  set_up: "info",
  not_started: "neutral",
  turned_off: "neutral",
};

// Ordre de cycle de vie, pour trier : ce qui tourne d'abord, l'arrêté en dernier.
export const STATUS_ORDER: Record<ProgramStatus, number> = { live: 0, poc: 1, set_up: 2, not_started: 3, turned_off: 4 };

export function ProgramStatusTag({ status }: { status: ProgramStatus | null }) {
  if (!status) return <span style={{ fontSize: 12, color: COLORS.ink4 }}>No status</span>;
  return (
    <Tag tone={STATUS_TONE[status]} style={status === "turned_off" ? { opacity: 0.7 } : undefined}>
      {PROGRAM_STATUS_LABELS[status]}
    </Tag>
  );
}

export function ProgramRiskTag({ risk }: { risk: PortfolioProgram["risk"] }) {
  if (!risk) return null;
  return (
    <Tag tone={risk === "at_risk" ? "err" : "warn"} title="Risk read by AI from the exchanges (Knowledge > Program scope)">
      {risk === "at_risk" ? "At risk" : "Watch"}
    </Tag>
  );
}

export function ProgramUsage({ usage }: { usage: PortfolioProgram["usage"] }) {
  if (!usage) return <span style={{ fontSize: 12, color: COLORS.ink4 }} title="No platform program linked to this program">Not linked</span>;
  const rate = usage.enrolled ? Math.round((usage.started / usage.enrolled) * 100) : null;
  return (
    <span style={{ fontSize: 12.5, color: COLORS.ink1, fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }} title="Platform usage, all time">
      {usage.enrolled} enrolled · {usage.started} started{rate !== null ? ` (${rate}%)` : ""}
      {usage.sessions_per_user !== null ? ` · ${usage.sessions_per_user} sessions/user` : ""}
    </span>
  );
}

export function ProgramNextStep({ p }: { p: PortfolioProgram }) {
  if (!p.next_action) return <span style={{ fontSize: 12, color: COLORS.ink4 }}>No open action</span>;
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 6, minWidth: 0 }}>
      <span style={{ fontSize: 12.5, color: COLORS.ink0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={p.next_action.title}>
        {p.next_action.title}
      </span>
      {p.next_action.due && <Tag tone={p.next_action.due === "this_week" ? "brand" : "neutral"}>{DUE_LABEL[p.next_action.due]}</Tag>}
      {p.open_actions > 1 && <span style={{ fontSize: 11.5, color: COLORS.ink3, whiteSpace: "nowrap" }}>+{p.open_actions - 1}</span>}
    </span>
  );
}
