"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronRight } from "lucide-react";
import { COLORS } from "@/app/clients/_components/theme";
import { SortButton } from "@/components/ui/data-table";
import type { ClientPortfolioItem, PortfolioPlatformProgram } from "@/lib/clients/portfolio";
import { PROGRAM_MIN_ENROLLED, healthLabel } from "@/lib/clients/platform-programs";
import type { ClientTier } from "@/lib/clients/tier";
import { billingMode, billingUnit, type BillingMode } from "@/lib/platform/billing";
import { HEALTH_STYLE } from "./health-badge";
import { TierSelect } from "./tier-select";
import { NotInSheetButton } from "./billing-link-modal";
import { ContractEndCell, HealthDot, LINE, LastTouchCell, PHASE, PriorityCell, SUB, TwoLines, awaitsMeetings, type HubspotState, type PortfolioSort } from "./portfolio-table";
import { DUE_LABEL } from "../[id]/_components/next-actions-card";
import { InfoTip } from "../[id]/_components/info-tip";
import { HealthTip } from "../[id]/_components/score-explain";
import { fmtEur } from "../[id]/_components/ui";

// Liste /clients, "Table calme" (proposition A validée par Arthur le
// 2026-12-21) : une ligne par compte, 8 colonnes, deux lignes de texte par
// cellule. Une seule couleur par ligne, le point de santé ; tout le reste est
// en encre ou en gris. Colonnes : Account (tier, phase, programmes dessous),
// Health (raison et statut de la fiche dessous), Priority, Credits used (usage
// visible), Billed, Next step, Last touch, Contract end.
//
// La flèche à gauche du nom (ou "3 programs") déplie les programmes de la
// PLATEFORME (ceux des échanges vivent dans Knowledge > Program scope, décision
// d'Arthur du 2026-12-21) : nom, Health, deux ou trois chiffres, prochaine action
// seulement si elle est propre au programme, et rien d'autre. Les (i) n'apparaissent qu'au survol de la ligne (toujours visibles sur écran tactile).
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

// (i) du mode de facturation de la plateforme (demande d'Arthur du
// 2026-12-22) : visible au survol de la ligne, comme celui de Health. Il
// reprend le détail du survol natif, qui n'est alors plus posé sur la cellule
// (sinon deux bulles se superposent).
function BillingTip({ mode, detail, company }: { mode: BillingMode; detail?: string; company: string }) {
  return (
    <InfoTip label={`Billing method of ${company}`} size={13} width={300}>
      <div style={{ fontWeight: 600, color: COLORS.ink0, marginBottom: 4 }}>Billing: {mode.label}</div>
      <div>{mode.explain}</div>
      {detail ? <div style={{ marginTop: 6, color: COLORS.ink2 }}>{detail}</div> : null}
    </InfoTip>
  );
}

function CreditsCell({ c }: { c: ClientPortfolioItem }) {
  const p = c.pace;
  // Jamais un "No data" muet : la raison, ou l'utilisé quand le total manque.
  if (!p) return c.platform_linked === false ? <TwoLines main="Not linked" muted title="Link the platform account in the Usage tab" /> : <TwoLines main="No data" muted title="No platform usage for this account" />;
  if (p.used_pct === null && p.ai_only) return <TwoLines main="AI only" muted title="Credits only exist for human coaching on the platform" />;
  const mode = billingMode(p.billing);
  const unit = billingUnit(mode);
  // Valeur + (i) quand la plateforme donne un mode ; sinon le survol natif.
  const cellOf = (main: string, detail: string | undefined, opts: { sub?: string | null; muted?: boolean } = {}) =>
    mode ? (
      <TwoLines
        main={
          <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
            {main}
            <BillingTip mode={mode} detail={detail} company={c.company_name} />
          </span>
        }
        sub={opts.sub}
        muted={opts.muted}
      />
    ) : (
      <TwoLines main={main} sub={opts.sub} muted={opts.muted} title={detail} />
    );
  if (p.used_pct === null) {
    if (p.used) return cellOf(`${p.used} used`, "The platform gives what was used, not what was purchased, so no percentage nor pace.", { sub: "No total" });
    return cellOf(`No ${unit}`, `No ${unit} purchased nor used on the platform account.`, { muted: true });
  }
  const used = Math.round(p.used_pct);
  if (p.pace === null || p.elapsed_pct === null) return cellOf(`${used}%`, p.note ?? undefined, { sub: p.elapsed_pct === null ? "No end date" : null });
  const gap = Math.round(p.used_pct - p.elapsed_pct);
  const onPace = gap === 0 || (p.pace >= 0.95 && p.pace <= 1.05);
  return cellOf(`${used}%`, `${used}% of ${unit} used, ${Math.round(p.elapsed_pct)}% of the contract elapsed (pace ${p.pace.toFixed(2)}).`, {
    sub: onPace ? "On pace" : `${Math.abs(gap)} pts ${gap > 0 ? "ahead" : "behind"}`,
  });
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

const MONTH = new Intl.DateTimeFormat("en-US", { month: "short", year: "numeric", timeZone: "UTC" });
const pctOf = (part: number, whole: number) => `${Math.round((part / whole) * 100)}%`;

// Lignes d'un compte déplié : les programmes de moins de 5 inscrits (pas notés)
// tiennent en une ligne, sauf s'il n'y a qu'eux ou s'il n'y en a qu'un.
function programLines(programs: PortfolioPlatformProgram[]): { shown: PortfolioPlatformProgram[]; small: PortfolioPlatformProgram[] } {
  const small = programs.filter((p) => p.enrolled < PROGRAM_MIN_ENROLLED);
  if (small.length < 2 || small.length === programs.length) return { shown: programs, small: [] };
  return { shown: programs.filter((p) => p.enrolled >= PROGRAM_MIN_ENROLLED), small };
}

function ProgramHealthCell({ p }: { p: PortfolioPlatformProgram }) {
  const s = p.score;
  if (s.health === null) {
    return (
      <div style={{ display: "flex", alignItems: "center", gap: 8, height: 20 }}>
        <HealthDot label={null} />
        <span style={{ ...LINE, minWidth: 0, color: COLORS.ink2 }}>{s.reason ?? "Not scored"}</span>
      </div>
    );
  }
  const label = healthLabel(s.health);
  const detail = [
    `Program health: 50% relationship of the account (${s.relationship ?? "not scored"}), 50% usage of the program (${s.usage}).`,
    ...s.measures.map((m) => `${m.label}: ${m.value}, ${m.score}/100`),
  ].join("\n");
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 8, height: 20 }} title={detail}>
      <HealthDot label={label} />
      <span style={{ ...LINE, minWidth: 0 }}>
        {s.health} {HEALTH_STYLE[label].label}
      </span>
    </div>
  );
}

function ProgramRow({ p, onOpen }: { p: PortfolioPlatformProgram; onOpen: () => void }) {
  return (
    <div role="row" onClick={onOpen} className="ch-acc-grid ch-acc-row ch-acc-sub">
      <div role="cell" className="ch-acc-sticky" style={{ ...cell, paddingLeft: ARROW_W }}>
        <TwoLines main={p.name} title={p.name} sub={[p.type === "ai" ? "AI" : "Human", p.start_date ? `since ${MONTH.format(new Date(p.start_date))}` : null].filter(Boolean).join(", ")} />
      </div>
      <div role="cell" style={cell}>
        <ProgramHealthCell p={p} />
      </div>
      <div role="cell" className="ch-acc-metrics" style={cell}>
        <TwoLines main={`${pctOf(p.started, p.enrolled)} started`} sub={`${p.started} of ${p.enrolled} users`} title="Users who had a first session, out of those enrolled (platform, all time)" />
        {p.started > 0 && p.sessions_per_user !== null ? <TwoLines main={p.sessions_per_user.toFixed(1)} sub="sessions/user" title="Sessions per user, on average among those who started" /> : <span />}
        {p.started > 0 && p.stopped_after_one !== null ? <TwoLines main={pctOf(p.stopped_after_one, p.started)} sub="stopped after 1" title={`${p.stopped_after_one} of the ${p.started} users who started had one session only`} /> : <span />}
      </div>
      <div role="cell" className="ch-acc-program-step" style={cell}>
        {p.next_action ? <NextStep title={p.next_action.title} due={p.next_action.due} owner={p.next_action.owner} more={p.open_actions - 1} /> : null}
      </div>
    </div>
  );
}

function SmallProgramsRow({ programs, onOpen }: { programs: PortfolioPlatformProgram[]; onOpen: () => void }) {
  const enrolled = programs.reduce((s, p) => s + p.enrolled, 0);
  const started = programs.reduce((s, p) => s + p.started, 0);
  const names = programs.map((p) => p.name).join(", ");
  return (
    <div role="row" onClick={onOpen} className="ch-acc-grid ch-acc-row ch-acc-sub">
      <div role="cell" className="ch-acc-sticky" style={{ ...cell, paddingLeft: ARROW_W }}>
        <TwoLines main={`${programs.length} smaller programs`} sub={names} title={names} muted />
      </div>
      <div role="cell" style={cell}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, height: 20 }}>
          <HealthDot label={null} />
          <span style={{ ...LINE, color: COLORS.ink2 }}>Fewer than {PROGRAM_MIN_ENROLLED} users each</span>
        </div>
      </div>
      <div role="cell" className="ch-acc-metrics" style={cell}>
        <TwoLines main={`${pctOf(started, enrolled)} started`} sub={`${started} of ${enrolled} users`} />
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
            const programs = c.platform_programs ?? [];
            const { shown, small } = programLines(programs);
            // Un seul programme : la page Usage du compte est déjà la sienne.
            const usage = (id?: number) => router.push(`/clients/${c.id}?tab=usage${id && programs.length > 1 ? `&program=${id}` : ""}`);
            const open = expanded.has(c.id) && programs.length > 0;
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
                {open && shown.map((p) => <ProgramRow key={p.id} p={p} onOpen={() => usage(p.id)} />)}
                {open && small.length > 0 && <SmallProgramsRow programs={small} onOpen={() => usage()} />}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
