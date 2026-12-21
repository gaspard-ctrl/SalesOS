"use client";

import { COLORS } from "@/app/clients/_components/theme";
import type { SortDir } from "@/components/ui/data-table";
import type { ClientPortfolioItem } from "@/lib/clients/portfolio";
import type { HealthLabel } from "@/lib/clients/types";
import { ContractEndOrigin, contractEndTone, daysAgo, daysUntil, fmtDay } from "../[id]/_components/ui";
import { DUE_LABEL } from "../[id]/_components/next-actions-card";
import { InfoTip } from "../[id]/_components/info-tip";

// Briques de la liste /clients (accounts-table.tsx) : tri, phase, cellules
// Priority, Last touch, Contract end. Table calme (proposition A validée par
// Arthur le 2026-12-21) : deux lignes par cellule, encre puis gris, et une
// seule couleur par compte, le point de santé. Pas de pastille, sauf "Meetings
// to confirm" (action attendue avant toute analyse).

export type HubspotState = "loading" | "ok" | "error";
export type PortfolioSort = { key: string; dir: SortDir };

// Phase du compte (computeAccountPhase, stockée dans la santé) : colonne à part
// entière et filtre de la liste. Ordre de tri = cycle de vie.
export type PhaseKey = NonNullable<NonNullable<ClientPortfolioItem["health"]>["phase"]>["key"];
export const PHASE: Record<PhaseKey, { label: string; tone: "neutral" | "brand"; order: number }> = {
  onboarding: { label: "Onboarding", tone: "neutral", order: 0 },
  running: { label: "Running", tone: "neutral", order: 1 },
  renewal: { label: "Renewal", tone: "brand", order: 2 },
};

// Meetings trouvés mais pas encore confirmés : rien n'est analysé. La ligne
// n'affiche que le nom et "Meetings to confirm", les autres colonnes restent
// vides (demande d'Arthur du 2026-12-21).
export function awaitsMeetings(c: ClientPortfolioItem): boolean {
  return c.enrichment_status === "awaiting_meetings";
}

function dayCount(n: number): string {
  return `${n} day${n === 1 ? "" : "s"}`;
}

function agoLabel(days: number): string {
  return days <= 0 ? "today" : `${dayCount(days)} ago`;
}

function untilLabel(days: number): string {
  if (days === 0) return "today";
  return days > 0 ? `in ${dayCount(days)}` : agoLabel(-days);
}

// Statut du handover dans l'ordre du cycle de vie, l'erreur en tête (bloquante).
function statusOrder(c: ClientPortfolioItem): number {
  switch (c.enrichment_status) {
    case "error":
      return 0;
    case "pending":
      return 1;
    case "awaiting_meetings":
      return 2;
    case "running":
      return 3;
    case "done":
      return c.am_cs_notified_at ? 5 : 4;
  }
}

// Échéance de la prochaine action, la plus urgente d'abord ; sans échéance ensuite.
export const DUE_ORDER: Record<keyof typeof DUE_LABEL, number> = { this_week: 0, next_2_weeks: 1, this_month: 2 };

function personKey(name: string | null, email: string | null): string | null {
  return (name || email)?.toLowerCase() ?? null;
}

// Valeurs de tri des deux vues de /clients (clés = colonnes) : null toujours
// en bas, quel que soit le sens.
function sortValue(c: ClientPortfolioItem, key: string): number | string | null {
  // Colonnes vides à l'écran : en bas du tri aussi. La priorité garde sa place,
  // pour qu'un compte à confirmer ne disparaisse pas en fin de liste.
  if (awaitsMeetings(c) && key !== "account" && key !== "priority") return null;
  switch (key) {
    case "account":
      return c.company_name.toLowerCase();
    case "tier":
      return c.tier;
    case "owner":
      return personKey(c.owner_name, c.owner_email);
    case "signed":
      return c.closedwon_at;
    case "status":
      return statusOrder(c);
    case "health":
      return c.health?.score ?? null;
    case "priority":
      return c.priority?.score ?? null;
    case "pace":
      return c.pace?.pace ?? null;
    case "phase":
      return c.health?.phase ? PHASE[c.health.phase.key].order : null;
    case "billed":
      return c.billed_lifetime;
    case "next_step":
      return c.next_action ? (c.next_action.due ? DUE_ORDER[c.next_action.due] : 3) : null;
    case "last_touch":
      return c.last_contact?.at ?? null;
    case "contract_end":
      return c.contract_end?.date ?? null;
    case "team":
      // Trié sur l'AM (première ligne de la cellule).
      return personKey(c.am_name, c.am_email);
    default:
      return null;
  }
}

export function sortPortfolio(rows: ClientPortfolioItem[], sort: PortfolioSort): ClientPortfolioItem[] {
  const factor = sort.dir === "asc" ? 1 : -1;
  return [...rows].sort((a, b) => {
    const va = sortValue(a, sort.key);
    const vb = sortValue(b, sort.key);
    if (va === null && vb === null) return a.company_name.localeCompare(b.company_name);
    if (va === null) return 1;
    if (vb === null) return -1;
    if (va < vb) return -factor;
    if (va > vb) return factor;
    return a.company_name.localeCompare(b.company_name);
  });
}

const ELLIPSIS: React.CSSProperties = { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" };
export const LINE: React.CSSProperties = { ...ELLIPSIS, fontSize: 13.5, lineHeight: "20px", color: COLORS.ink0, fontVariantNumeric: "tabular-nums" };
export const SUB: React.CSSProperties = { ...ELLIPSIS, fontSize: 12, lineHeight: "18px", color: COLORS.ink2, marginTop: 2, fontVariantNumeric: "tabular-nums" };

// Cellule type : la valeur, puis son contexte en gris. `muted` = rien à lire
// (donnée absente), `strong` = échéance proche.
export function TwoLines({ main, sub, title, muted, strong }: { main: React.ReactNode; sub?: React.ReactNode; title?: string; muted?: boolean; strong?: boolean }) {
  return (
    <div style={{ minWidth: 0 }} title={title}>
      <div style={{ ...LINE, ...(muted ? { color: COLORS.ink2 } : null), ...(strong ? { fontWeight: 600 } : null) }}>{main}</div>
      {sub ? <div style={{ ...SUB, ...(strong ? { color: COLORS.ink0 } : null) }}>{sub}</div> : null}
    </div>
  );
}

// Point de santé, seule couleur d'une ligne. Toujours suivi du libellé écrit.
const HEALTH_DOT: Record<HealthLabel, string> = { green: "#3fa67a", yellow: "#e5a50a", red: "#d92d20" };
export function HealthDot({ label }: { label: HealthLabel | null }) {
  return (
    <span
      aria-hidden
      style={{
        display: "inline-block",
        width: 8,
        height: 8,
        borderRadius: 99,
        flexShrink: 0,
        ...(label ? { background: HEALTH_DOT[label] } : { boxShadow: `inset 0 0 0 1.5px ${COLORS.ink4}` }),
      }}
    />
  );
}

export function ContractEndCell({ client, hubspot }: { client: ClientPortfolioItem; hubspot: HubspotState }) {
  if (hubspot === "loading") return <TwoLines main="…" muted />;
  // Seul cas en couleur : la source a échoué, la date n'est pas "absente".
  if (hubspot === "error") return <TwoLines main={<span style={{ color: COLORS.warn }}>HubSpot</span>} sub={<span style={{ color: COLORS.warn }}>unreachable</span>} />;
  const contractEnd = client.contract_end;
  const end = contractEnd?.date ?? null;
  if (contractEnd?.rejected && !end) return <TwoLines main="Invalid" sub="in HubSpot" muted title="The HubSpot date is before the signature. Fix it in HubSpot." />;
  if (!contractEnd || !end) return <TwoLines main="Missing" sub="in HubSpot" muted />;
  const days = daysUntil(end);
  return (
    <TwoLines
      // 30 jours ou moins, ou déjà terminé : en gras, sans couleur.
      strong={contractEndTone(days) === "err"}
      main={fmtDay(end, true)}
      sub={
        <>
          {days !== null ? untilLabel(days) : null}
          <ContractEndOrigin end={contractEnd} compact />
        </>
      }
    />
  );
}

// Dernier contact (HubSpot ou Claap), calculé avec la santé.
export function LastTouchCell({ client }: { client: ClientPortfolioItem }) {
  const last = client.last_contact;
  if (!last) {
    return <TwoLines main={client.health ? "No activity" : "-"} muted title={client.health ? "No dated HubSpot or Claap activity" : "Computed with the health score, not available yet"} />;
  }
  const ago = daysAgo(last.at);
  return (
    <TwoLines
      main={fmtDay(last.at)}
      sub={ago !== null ? agoLabel(ago) : null}
      title={last.source ? `Latest activity, from ${last.source === "claap" ? "Claap" : "HubSpot"}` : "Latest HubSpot activity or Claap meeting"}
    />
  );
}

export function Person({ role, name, email }: { role: "AM" | "CS"; name: string | null; email: string | null }) {
  const label = name || email;
  return (
    <div style={{ fontSize: 12.5, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", lineHeight: 1.6 }} title={email ?? undefined}>
      <span style={{ color: COLORS.ink3, fontWeight: 600, fontSize: 10.5, marginRight: 5 }}>{role}</span>
      {label ? <span style={{ color: COLORS.ink0 }}>{label}</span> : <span style={{ color: COLORS.warn }}>Unassigned</span>}
    </div>
  );
}

// Score de priorité (plan §11) : le chiffre, le risque de churn s'il est élevé,
// et la décomposition au survol du (i).
export function PriorityCell({ c }: { c: ClientPortfolioItem }) {
  const p = c.priority;
  if (!p) return <TwoLines main="-" muted />;
  const line = (label: string, v: number, note?: string) => (
    <div style={{ display: "flex", gap: 8, padding: "3px 0", borderTop: `1px solid ${COLORS.line}` }}>
      <span style={{ flex: 1, color: COLORS.ink1 }}>
        {label}
        {note ? <span style={{ color: COLORS.ink3 }}> · {note}</span> : null}
      </span>
      <b style={{ fontVariantNumeric: "tabular-nums", color: v > 0 ? COLORS.ink0 : COLORS.ink4 }}>+{v}</b>
    </div>
  );
  return (
    <div>
      <div style={{ display: "flex", alignItems: "center", gap: 4, height: 20 }}>
        <span style={LINE}>{p.score}</span>
        <InfoTip label={`How the priority of ${c.company_name} is computed`} size={13}>
          <div style={{ fontSize: 13, fontWeight: 700, color: COLORS.ink0, marginBottom: 6 }}>Priority {p.score}</div>
          {line("Health gap", p.parts.health, c.health ? `100 - ${c.health.score}` : "health not computed, counted as 50")}
          {line("Open usage alerts", p.parts.alerts, c.open_alerts === null ? "usage not visible" : `${c.open_alerts} × 15, 3 at most`)}
          {line("Renewal within 90 days", p.parts.renewal, c.renewal_days !== null ? `contract ends in ${c.renewal_days} days` : "no contract end date")}
          {line("A program at risk", p.parts.program_risk)}
          {line("Billed this year", p.parts.revenue, "share of the largest account, 20 at most")}
          <div style={{ fontSize: 11.5, color: COLORS.ink3, marginTop: 6, lineHeight: 1.45 }}>
            Churn risk is high when health is below 40, or below 70 with a renewal within 90 days.
          </div>
        </InfoTip>
      </div>
      {c.churn_risk === "high" && <div style={SUB}>Churn risk</div>}
    </div>
  );
}
