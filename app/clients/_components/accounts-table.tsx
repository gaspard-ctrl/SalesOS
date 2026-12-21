"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronRight } from "lucide-react";
import { COLORS } from "@/app/clients/_components/theme";
import { SortButton } from "@/components/ui/data-table";
import type { ClientPortfolioItem, PortfolioProgram } from "@/lib/clients/portfolio";
import type { ClientTier } from "@/lib/clients/tier";
import { PROGRAM_STATUS_LABELS, type HealthLabel } from "@/lib/clients/types";
import { HEALTH_STYLE } from "./health-badge";
import { TierSelect } from "./tier-select";
import { NotInSheetButton } from "./billing-link-modal";
import { COACHING_SHORT, STATUS_ORDER } from "./program-rows";
import { ContractEndCell, HealthDot, LINE, LastTouchCell, PHASE, PriorityCell, SUB, TwoLines, awaitsMeetings, type HubspotState, type PortfolioSort } from "./portfolio-table";
import { DUE_LABEL } from "../[id]/_components/next-actions-card";
import { InfoTip } from "../[id]/_components/info-tip";
import { HealthTip } from "../[id]/_components/score-explain";
import { fmtDay, fmtEur } from "../[id]/_components/ui";

// Liste /clients, "Table calme" (proposition A validée par Arthur le
// 2026-12-21) : une ligne par compte, 8 colonnes, deux lignes de texte par
// cellule. Une seule couleur par ligne, le point de santé ; tout le reste est
// en encre ou en gris. Colonnes : Account (tier, phase, programmes dessous),
// Health (raison et statut de la fiche dessous), Priority, Credits used (usage
// visible), Billed, Next step, Last touch, Contract end.
//
// La flèche à gauche du nom (ou "3 programs") déplie les programmes sur les
// MÊMES colonnes. Les (i) n'apparaissent qu'au survol de la ligne (toujours visibles sur écran tactile).
// Un compte dont les meetings ne sont pas confirmés n'affiche que son nom et
// "Meetings to confirm". Un compte analysé mais relié à aucun compte de la
// plateforme porte la même pastille, "Platform to link", qui ouvre son onglet
// Usage. Sous la largeur minimale : défilement horizontal,
// colonne compte collante (classes ch-acc-* de globals.css).

const cell: React.CSSProperties = { padding: "12px 16px 12px 0", minWidth: 0 };
// Colonne de la flèche, réservée aussi sur les lignes sans programme et dans
// l'en-tête : tous les noms restent alignés.
const ARROW_W = 36;

const NOT_LINKED_HINT = "No Coachello platform account linked: no usage in the health score. Open the Usage tab to link it.";

function sentence(parts: Array<string | null | undefined>): string {
  const text = parts.filter(Boolean).join(", ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

// Le nombre de jours du signal "contact" date du dernier calcul de la santé
// (hebdomadaire) : il contredisait la colonne Last touch, qui est à jour. On
// garde le signal, sans son compteur.
function riskLabel(risk: string | null): string | null {
  if (!risk) return null;
  if (/^\d+ days without contact$/.test(risk)) return "No recent contact";
  return risk.replace(/^Long silence \(\d+ days\)$/, "Long silence");
}

function HealthCell({ c }: { c: ClientPortfolioItem }) {
  if (awaitsMeetings(c)) {
    return (
      <span className="ch-acc-confirm" title="Open the account and confirm its Claap meetings to start the analysis">
        Meetings to confirm
      </span>
    );
  }
  const h = c.health;
  const note = c.enrichment_status === "done" && !c.am_cs_notified_at ? "page to validate" : null;
  const hint = c.top_risk ? `At the last health computation: ${c.top_risk}.` : "";
  // Enrichissement en cours, en attente ou en échec : dit en toutes lettres.
  const progress = c.enrichment_status === "error" ? "Enrichment error" : c.enrichment_status === "running" ? "Enriching…" : c.enrichment_status === "pending" ? "Import pending" : null;
  const main = h
    ? [`${h.score} ${HEALTH_STYLE[h.label].label}`, h.trend === "up" ? "improving" : h.trend === "down" ? "declining" : null].filter(Boolean).join(", ")
    : progress ?? "Not computed";
  const sub = sentence([h ? progress ?? riskLabel(c.top_risk) : null, note]);
  return (
    <div style={{ minWidth: 0 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, height: 20 }}>
        <HealthDot label={h ? h.label : c.enrichment_status === "error" ? "red" : null} />
        <span style={{ ...LINE, minWidth: 0, ...(h || c.enrichment_status === "error" ? null : { color: COLORS.ink2 }) }}>{main}</span>
        {h?.pillars?.length ? (
          <InfoTip label={`How the health of ${c.company_name} is computed`} size={13} style={{ marginLeft: -4 }}>
            <HealthTip health={h} />
          </InfoTip>
        ) : null}
      </div>
      {sub ? (
        <div style={SUB} title={hint || undefined}>
          {sub}
        </div>
      ) : null}
      {c.platform_linked === false && c.enrichment_status === "done" ? (
        <Link href={`/clients/${c.id}?tab=usage`} className="ch-acc-confirm ch-acc-confirm-sm" title={NOT_LINKED_HINT} onClick={(e) => e.stopPropagation()}>
          Platform to link
        </Link>
      ) : null}
    </div>
  );
}

function CreditsCell({ c }: { c: ClientPortfolioItem }) {
  const p = c.pace;
  // Jamais un "No data" muet : la raison, ou l'utilisé quand le total manque.
  if (!p) return c.platform_linked === false ? <TwoLines main="Not linked" muted title="Link the platform account in the Usage tab" /> : <TwoLines main="No data" muted title="No platform usage for this account" />;
  if (p.used_pct === null) {
    if (p.ai_only) return <TwoLines main="AI only" muted title="Credits only exist for human coaching on the platform" />;
    if (p.used) return <TwoLines main={`${p.used} used`} sub="No total" title="Billed on use: the platform gives what was used, not what was purchased, so no percentage nor pace" />;
    return <TwoLines main="No credits" muted title="No credits purchased nor used on the platform account" />;
  }
  const used = Math.round(p.used_pct);
  if (p.pace === null || p.elapsed_pct === null) return <TwoLines main={`${used}%`} sub={p.elapsed_pct === null ? "No end date" : null} title={p.note ?? undefined} />;
  const gap = Math.round(p.used_pct - p.elapsed_pct);
  const onPace = gap === 0 || (p.pace >= 0.95 && p.pace <= 1.05);
  return (
    <TwoLines
      main={`${used}%`}
      sub={onPace ? "On pace" : `${Math.abs(gap)} pts ${gap > 0 ? "ahead" : "behind"}`}
      title={`${used}% of credits used, ${Math.round(p.elapsed_pct)}% of the contract elapsed (pace ${p.pace.toFixed(2)})`}
    />
  );
}

function BilledCell({ c, onLink }: { c: ClientPortfolioItem; onLink: () => void }) {
  if (!c.billing_matched) return <TwoLines main="Not in sheet" sub={<NotInSheetButton onClick={onLink} />} muted />;
  const year = new Date().getFullYear();
  const now = c.billed_current_year;
  return (
    <TwoLines
      main={fmtEur(c.billed_lifetime)}
      sub={now === null ? null : now > 0 && now === c.billed_lifetime ? `All in ${year}` : `${fmtEur(now)} in ${year}`}
      title="Billed since the start, from the revenue sheet (Total column)"
    />
  );
}

function NextStep({ title, due, owner, more }: { title: string; due: keyof typeof DUE_LABEL | null | undefined; owner?: string | null; more: number }) {
  return <TwoLines main={title} title={title} sub={[owner, due ? (owner ? DUE_LABEL[due].toLowerCase() : DUE_LABEL[due]) : null, more > 0 ? `${more} more` : null].filter(Boolean).join(", ")} />;
}

function programHealthLabel(score: number): HealthLabel {
  return score >= 70 ? "green" : score >= 40 ? "yellow" : "red";
}

function ProgramRow({ p, showUsage, onOpen }: { p: PortfolioProgram; showUsage: boolean; onOpen: () => void }) {
  const rate = p.usage?.enrolled ? Math.round((p.usage.started / p.usage.enrolled) * 100) : null;
  const label = p.health !== null ? programHealthLabel(p.health) : null;
  return (
    <div role="row" onClick={onOpen} className="ch-acc-grid ch-acc-row ch-acc-sub">
      <div role="cell" className="ch-acc-sticky" style={{ ...cell, paddingLeft: ARROW_W }}>
        <TwoLines
          main={p.name}
          title={p.name}
          muted={p.status === "turned_off"}
          sub={sentence([p.type ? COACHING_SHORT[p.type] ?? p.type : null, p.status === "poc" ? "POC" : p.status ? PROGRAM_STATUS_LABELS[p.status].toLowerCase() : "no status", p.risk === "at_risk" ? "at risk" : p.risk === "watch" ? "to watch" : null])}
        />
      </div>
      <div role="cell" style={cell}>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }} title={label ? "Program health: account relationship 40%, program usage 40%, account satisfaction 20%" : p.usage ? "Fewer than 5 enrolled users" : "No platform program linked"}>
          <HealthDot label={label} />
          <span style={{ ...LINE, ...(label ? null : { color: COLORS.ink2 }) }}>{label ? `${p.health} ${HEALTH_STYLE[label].label}` : "Not scored"}</span>
        </div>
      </div>
      <div role="cell" style={cell} />
      {showUsage && (
        <div role="cell" style={cell}>
          {p.usage && rate !== null ? <TwoLines main={`${rate}% started`} sub={`${p.usage.started} of ${p.usage.enrolled}`} title="Users who started, out of those enrolled, platform, all time" /> : <TwoLines main="No data" muted />}
        </div>
      )}
      <div role="cell" style={cell} />
      <div role="cell" style={cell}>
        {p.next_action ? <NextStep title={p.next_action.title} due={p.next_action.due} more={p.open_actions - 1} /> : <TwoLines main="No open action" muted />}
      </div>
      <div role="cell" style={cell} />
      <div role="cell" style={cell}>
        {p.end_date ? <TwoLines main={fmtDay(p.end_date, true)} /> : null}
      </div>
    </div>
  );
}

function AccountCell({ c, programs, open, onToggle, onTierSaved }: { c: ClientPortfolioItem; programs: number; open: boolean; onToggle: () => void; onTierSaved: (tier: ClientTier | null) => void }) {
  const phase = c.health?.phase ? PHASE[c.health.phase.key].label.toLowerCase() : null;
  const count = `${programs} program${programs > 1 ? "s" : ""}`;
  const toggle = (e: React.MouseEvent) => {
    e.stopPropagation();
    onToggle();
  };
  return (
    <div style={{ display: "flex", alignItems: "center", minWidth: 0 }}>
      {programs > 0 ? (
        <button type="button" className="ch-acc-toggle" aria-expanded={open} aria-label={`${open ? "Hide" : "Show"} the ${count} of ${c.company_name}`} title={`${open ? "Hide" : "Show"} ${count}`} onClick={toggle} style={{ width: ARROW_W }}>
          <span>
            <ChevronRight size={16} strokeWidth={2.25} aria-hidden />
          </span>
        </button>
      ) : (
        <span style={{ width: ARROW_W, flexShrink: 0 }} />
      )}
      <div style={{ minWidth: 0, flex: 1 }}>
        <Link href={`/clients/${c.id}`} onClick={(e) => e.stopPropagation()} title={c.company_name} style={{ ...LINE, display: "block", fontWeight: 600, textDecoration: "none" }}>
          {c.company_name}
        </Link>
        {!awaitsMeetings(c) && (
          <div style={SUB}>
            <TierSelect variant="text" clientId={c.id} tier={c.tier} onSaved={onTierSaved} />
            {phase && `, ${phase}`}
            {programs > 0 && (
              <>
                {", "}
                {/* Même action que la flèche : hors tabulation, pour ne pas la doubler au clavier. */}
                <button type="button" className="ch-acc-programs" tabIndex={-1} aria-expanded={open} onClick={toggle}>
                  {count}
                </button>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export function AccountsTable({
  clients,
  sort,
  onSortChange,
  hubspot,
  onTierSaved,
  onLinkBilling,
  showUsage,
  expanded,
  onToggle,
  loading,
  error,
}: {
  clients: ClientPortfolioItem[];
  sort: PortfolioSort;
  onSortChange: (s: PortfolioSort) => void;
  hubspot: HubspotState;
  onTierSaved: (clientId: string, tier: ClientTier | null) => void;
  onLinkBilling: (client: ClientPortfolioItem) => void;
  showUsage: boolean;
  expanded: Set<string>;
  onToggle: (id: string) => void;
  loading: boolean;
  error: string | null;
}) {
  const router = useRouter();
  const head = (key: string, label: React.ReactNode, opts: { firstDir?: "asc" | "desc"; sortable?: boolean; className?: string; title?: string } = {}) => (
    <div
      role="columnheader"
      aria-sort={sort.key === key ? (sort.dir === "asc" ? "ascending" : "descending") : undefined}
      className={opts.className}
      title={opts.title}
      style={{ ...cell, paddingTop: 10, paddingBottom: 10, paddingLeft: key === "account" ? ARROW_W : 0, fontSize: 12, fontWeight: sort.key === key ? 600 : 400, color: COLORS.ink2, whiteSpace: "nowrap" }}
    >
      {opts.sortable === false ? (
        label
      ) : (
        <SortButton sortKey={key} sort={sort} onSortChange={onSortChange} firstDir={opts.firstDir ?? "asc"}>
          {label}
        </SortButton>
      )}
    </div>
  );

  return (
    <div style={{ overflowX: "auto" }}>
      <div role="table" aria-label="Clients and their programs" className="ch-acc-table" data-usage={showUsage ? "true" : "false"}>
        <div role="row" className="ch-acc-grid ch-acc-head">
          {head("account", "Account", { className: "ch-acc-sticky" })}
          {head("health", "Health")}
          {head("priority", "Priority", { firstDir: "desc" })}
          {showUsage && head("pace", "Credits used", { title: "Share of credits used, compared with the share of the contract elapsed. Sorted by pace." })}
          {head("billed", "Billed", { firstDir: "desc" })}
          {head("next_step", "Next step")}
          {head("last_touch", "Last touch", { firstDir: "desc" })}
          {head("contract_end", "Contract end", { sortable: hubspot === "ok" })}
        </div>
        {loading && clients.length === 0 ? (
          <div style={{ padding: "28px 0", fontSize: 13, color: COLORS.ink2 }}>Loading…</div>
        ) : error ? (
          <div style={{ padding: "28px 0", fontSize: 13, color: COLORS.err }}>{error}</div>
        ) : clients.length === 0 ? (
          <div style={{ padding: 40, textAlign: "center" }}>
            <div style={{ fontSize: 14, color: COLORS.ink1 }}>No clients match these filters.</div>
            <div style={{ fontSize: 12, color: COLORS.ink2, marginTop: 6 }}>Clients are created automatically when a HubSpot deal moves to closed-won.</div>
          </div>
        ) : (
          clients.map((c) => {
            // Meetings à confirmer : la ligne s'arrête au nom et à Health.
            if (awaitsMeetings(c)) {
              return (
                <div role="row" key={c.id} className="ch-acc-grid ch-acc-row ch-acc-await" onClick={() => router.push(`/clients/${c.id}`)}>
                  <div role="cell" className="ch-acc-sticky" style={cell}>
                    <AccountCell c={c} programs={0} open={false} onToggle={() => undefined} onTierSaved={() => undefined} />
                  </div>
                  <div role="cell" style={cell}>
                    <HealthCell c={c} />
                  </div>
                </div>
              );
            }
            const programs = [...(c.programs ?? [])].sort((a, b) => (a.status ? STATUS_ORDER[a.status] : 5) - (b.status ? STATUS_ORDER[b.status] : 5));
            const open = expanded.has(c.id);
            return (
              <div role="rowgroup" key={c.id}>
                <div role="row" className="ch-acc-grid ch-acc-row" onClick={() => router.push(`/clients/${c.id}`)}>
                  <div role="cell" className="ch-acc-sticky" style={cell}>
                    <AccountCell c={c} programs={programs.length} open={open} onToggle={() => onToggle(c.id)} onTierSaved={(tier) => onTierSaved(c.id, tier)} />
                  </div>
                  <div role="cell" style={cell}>
                    <HealthCell c={c} />
                  </div>
                  <div role="cell" style={cell}>
                    <PriorityCell c={c} />
                  </div>
                  {showUsage && (
                    <div role="cell" style={cell}>
                      <CreditsCell c={c} />
                    </div>
                  )}
                  <div role="cell" style={cell}>
                    <BilledCell c={c} onLink={() => onLinkBilling(c)} />
                  </div>
                  <div role="cell" style={cell}>
                    {c.next_action ? (
                      <NextStep title={c.next_action.title} due={c.next_action.due} owner={c.next_action.owner} more={c.open_actions - 1} />
                    ) : (
                      <TwoLines main={c.enrichment_status === "done" ? "No open action" : "Not analysed yet"} muted />
                    )}
                  </div>
                  <div role="cell" style={cell}>
                    <LastTouchCell client={c} />
                  </div>
                  <div role="cell" style={cell}>
                    <ContractEndCell client={c} hubspot={hubspot} />
                  </div>
                </div>
                {open && programs.map((p) => <ProgramRow key={p.id} p={p} showUsage={showUsage} onOpen={() => router.push(`/clients/${c.id}?tab=knowledge#k-program`)} />)}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
