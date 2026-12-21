"use client";

import Link from "next/link";
import { COLORS } from "@/app/clients/_components/theme";
import type { AccountPriorityRow, ClientPortfolioItem, PortfolioAction } from "@/lib/clients/portfolio";
import { ClientLogo } from "./client-logo";
import { HEALTH_STYLE } from "./health-badge";
import { HealthDot } from "./portfolio-table";
import { InfoTip } from "../[id]/_components/info-tip";
import { DUE_LABEL } from "../[id]/_components/next-actions-card";

// "Priorities this week" du Dashboard : une ligne par compte, quatre colonnes
// titrées qui se lisent comme une phrase (qui, pourquoi maintenant, quoi faire,
// à qui). Remplace les cartes du 2026-12-21, jugées illisibles par Arthur : des
// étiquettes de calcul en gris, l'action tronquée et jamais expliquée. Même
// langage que la liste ("table calme") : le point de santé est la seule couleur.

const TEXT: React.CSSProperties = { fontSize: 13, lineHeight: "20px", color: COLORS.ink1 };
const NOTE: React.CSSProperties = { fontSize: 12.5, lineHeight: "18px", color: COLORS.ink2, marginTop: 2 };

const RULES: Array<[string, string]> = [
  ["Low health", "100 minus the score"],
  ["Each open usage alert", "15, three at most"],
  ["Contract ends within 90 days", "20"],
  ["A program at risk", "20 to 25"],
  ["A program on watch", "10"],
  ["A program action due this week", "15"],
  ["Billed this year", "up to 20"],
];

// L'action porte un rôle : on nomme la personne, ou le rôle à pourvoir.
function assignee(c: ClientPortfolioItem, a: PortfolioAction): { name: string | null; role: string } | null {
  if (a.owner === "AM") return { name: c.am_name ?? c.am_email, role: "AM" };
  if (a.owner === "CS") return { name: c.cs_name ?? c.cs_email, role: "CS" };
  if (a.owner === "AE") return { name: c.owner_name ?? c.owner_email, role: "AE" };
  return null;
}

function Row({ r, rank }: { r: AccountPriorityRow; rank: number }) {
  const { c, next_action: action } = r;
  const who = action ? assignee(c, action) : null;
  const due = action?.due ? DUE_LABEL[action.due] : null;
  return (
    <Link href={`/clients/${c.id}`} className="ch-prio-grid ch-prio-row">
      <div style={{ display: "flex", gap: 12, minWidth: 0 }}>
        <span style={{ width: 14, flexShrink: 0, fontSize: 13, lineHeight: "32px", color: COLORS.ink3, fontVariantNumeric: "tabular-nums" }}>{rank}</span>
        <ClientLogo name={c.company_name} url={c.logo_url} size={32} />
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: 14, lineHeight: "20px", fontWeight: 650, color: COLORS.ink0 }}>{c.company_name}</div>
          <div style={{ ...NOTE, display: "flex", alignItems: "center", gap: 7 }}>
            <HealthDot label={c.health?.label ?? null} />
            {c.health ? `Health ${c.health.score}, ${HEALTH_STYLE[c.health.label].label.toLowerCase()}` : "Health not computed"}
          </div>
        </div>
      </div>
      <div style={TEXT}>
        <div className="ch-prio-label">Why now</div>
        {r.why.length > 0 ? r.why.map((fact) => <div key={fact}>{fact}</div>) : <div style={{ color: COLORS.ink3 }}>Highest combined score</div>}
      </div>
      <div style={{ minWidth: 0 }}>
        <div className="ch-prio-label">What to do</div>
        {action ? (
          <>
            <div style={{ fontSize: 13.5, lineHeight: "20px", fontWeight: 600, color: COLORS.ink0 }}>{action.title}</div>
            {action.why && <div style={NOTE}>{action.why}</div>}
          </>
        ) : (
          <div style={{ ...TEXT, color: COLORS.ink3 }}>No open action</div>
        )}
      </div>
      <div style={{ minWidth: 0 }}>
        <div className="ch-prio-label">Who</div>
        {who && <div style={{ ...TEXT, color: who.name ? COLORS.ink0 : COLORS.ink2 }}>{who.name ? `${who.name} (${who.role})` : `No ${who.role} assigned`}</div>}
        {due && <div style={who ? NOTE : TEXT}>{due}</div>}
      </div>
    </Link>
  );
}

export function WeeklyPriorities({ rows }: { rows: AccountPriorityRow[] }) {
  if (rows.length === 0) return null;
  return (
    <section className="ds-card" style={{ borderRadius: 14, padding: "16px 18px 4px" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 4, marginBottom: 10 }}>
        <h2 style={{ margin: 0, fontSize: 15, fontWeight: 700, color: COLORS.ink0 }}>Priorities this week</h2>
        <InfoTip label="How priorities are ranked">
          <div style={{ fontSize: 13, fontWeight: 700, color: COLORS.ink0, marginBottom: 6 }}>Accounts with the most points come first</div>
          {RULES.map(([label, points]) => (
            <div key={label} style={{ display: "flex", gap: 8, padding: "3px 0", borderTop: `1px solid ${COLORS.line}` }}>
              <span style={{ flex: 1 }}>{label}</span>
              <b style={{ color: COLORS.ink0 }}>{points}</b>
            </div>
          ))}
          <div style={{ fontSize: 11.5, color: COLORS.ink3, marginTop: 6 }}>Program risk counts once. Accounts whose meetings are not confirmed yet are left out.</div>
        </InfoTip>
      </div>
      <div className="ch-prio-grid ch-prio-head">
        <span style={{ paddingLeft: 26 }}>Account</span>
        <span>Why now</span>
        <span>What to do</span>
        <span>Who</span>
      </div>
      {rows.map((r, i) => (
        <Row key={r.c.id} r={r} rank={i + 1} />
      ))}
    </section>
  );
}
