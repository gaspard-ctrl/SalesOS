"use client";

import useSWR, { useSWRConfig } from "swr";
import { useCallback, useMemo, useState } from "react";
import { ListFilter, Plus, RefreshCw, Search, X } from "lucide-react";
import { COLORS } from "@/app/clients/_components/theme";
import type { ClientPortfolioItem } from "@/lib/clients/portfolio";
import type { Billing } from "@/lib/clients/types";
import { CLIENT_TIERS, toClientTier, type ClientTier } from "@/lib/clients/tier";
import { AccountsTable } from "./_components/accounts-table";
import { PHASE, awaitsMeetings, sortPortfolio, type HubspotState, type PhaseKey, type PortfolioSort } from "./_components/portfolio-table";
import { BackfillModal } from "./_components/backfill-modal";
import { BillingLinkModal } from "./_components/billing-link-modal";
import { ClientsMap } from "./_components/clients-map";
import { ClientsDashboard } from "./_components/clients-dashboard";
import { ExportUsageButton } from "./[id]/_components/export-usage-modal";
import { Popover } from "@/components/ui/popover";
import { Select, type SelectOption } from "@/components/ui/select";
import { Banner } from "@/components/ui/banner";
import { useAutoCollapseSidebar } from "@/components/sidebar/sidebar-context";

// /clients, trois vues :
//  - List (par défaut), "Table calme" (proposition A validée par Arthur le
//    2026-12-21) : une ligne par compte, programmes dépliables sur les mêmes
//    colonnes, filtres rapides en texte avec leur compte (At risk, Needs
//    attention, Renewal in 90 days, No AM or CS, Low activation,
//    Under-consuming, Upsell signal) ;
//  - Map : santé x potentiel ;
//  - Dashboard (B) : chiffres du portefeuille, par phase, par santé, priorités
//    de la semaine, tous les programmes.
// Filtres communs : mes clients / tout le monde, recherche, et AM, CSM, phase,
// tier dans un menu. Un filtre replié ne se voit pas : dès qu'il y en a un, le
// bandeau "Filtered view" dit lequel (même règle que /deals). La fin de contrat
// est lue en live dans HubSpot (un appel batch).

// Le fetcher SWR doit throw sur non-2xx, sinon le body d'erreur devient
// `data` et l'UI affiche "Aucun client" alors qu'on a une 500. Voir mémoire
// [[feedback_swr_fetcher_silent_500]].
async function fetcher<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? `HTTP ${res.status}`);
  }
  return res.json() as Promise<T>;
}

type ListResponse = {
  clients: ClientPortfolioItem[];
  hubspotLoaded: boolean;
  hubspotError: string | null;
  // Usage plateforme visible (piliers, alertes, Map) : réglage platform_adoption.
  usageVisible?: boolean;
};

type QuickFilter = "at_risk" | "attention" | "renewal" | "unassigned" | "low_activation" | "under_consumption" | "upsell_signal";
type View = "list" | "map" | "dashboard";

const UNASSIGNED = "__unassigned";
const NO_TIER = "__no_tier";
const NO_PHASE = "__no_phase";
const TIER_OPTIONS: SelectOption[] = [
  { value: "", label: "All tiers" },
  ...CLIENT_TIERS.map((n) => ({ value: String(n), label: `Tier ${n}` })),
  { value: NO_TIER, label: "No tier" },
];
const PHASE_OPTIONS: SelectOption[] = [
  { value: "", label: "All phases" },
  ...(Object.keys(PHASE) as PhaseKey[]).map((k) => ({ value: k, label: PHASE[k].label })),
  { value: NO_PHASE, label: "Not computed" },
];
const RENEWAL_WINDOW_DAYS = 90;

function personOptions(rows: ClientPortfolioItem[], role: "am" | "cs"): SelectOption[] {
  const seen = new Map<string, string>();
  let unassigned = false;
  for (const c of rows) {
    const email = role === "am" ? c.am_email : c.cs_email;
    const name = role === "am" ? c.am_name : c.cs_name;
    if (!email) unassigned = true;
    else if (!seen.has(email.toLowerCase())) seen.set(email.toLowerCase(), name || email);
  }
  const people = [...seen.entries()]
    .sort((a, b) => a[1].localeCompare(b[1]))
    .map(([value, label]) => ({ value, label }));
  return [
    { value: "", label: role === "am" ? "All AMs" : "All CSMs" },
    ...people,
    ...(unassigned ? [{ value: UNASSIGNED, label: "Unassigned" }] : []),
  ];
}

function matchesPerson(email: string | null, filter: string): boolean {
  if (!filter) return true;
  if (filter === UNASSIGNED) return !email;
  return (email ?? "").toLowerCase() === filter;
}

function matchesTier(tier: ClientTier | null, filter: string): boolean {
  if (!filter) return true;
  if (filter === NO_TIER) return tier === null;
  return tier === toClientTier(filter);
}

function matchesPhase(c: ClientPortfolioItem, filter: string): boolean {
  if (!filter) return true;
  const key = c.health?.phase?.key ?? null;
  return filter === NO_PHASE ? key === null : key === filter;
}

// Bandeau des filtres repliés (menu et recherche), calqué sur celui de /deals.
function FilteredStrip({ tokens, shown, total, onClear }: { tokens: Array<{ key: string; label: string; value: string; clear: () => void }>; shown: number; total: number; onClear: () => void }) {
  if (tokens.length === 0) return null;
  return (
    <div role="status" style={{ flexShrink: 0, display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", padding: "7px 32px", background: COLORS.brandTintSoft, borderTop: `1px solid ${COLORS.brandTint}`, borderBottom: `1px solid ${COLORS.brandTint}`, fontSize: 12, color: COLORS.ink1 }}>
      <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontWeight: 700, color: COLORS.brandDark }}>
        <ListFilter size={14} />
        Filtered view
      </span>
      {tokens.map((t) => (
        <span key={t.key} style={{ display: "inline-flex", alignItems: "center", gap: 4, padding: "2px 4px 2px 9px", borderRadius: 999, background: COLORS.bgCard, border: `1px solid ${COLORS.brandTint}` }}>
          <span style={{ color: COLORS.ink2 }}>{t.label}</span>
          <span style={{ fontWeight: 600, color: COLORS.ink0 }}>{t.value}</span>
          <button type="button" aria-label={`Remove ${t.label} filter`} title="Remove" onClick={t.clear} className="ds-filter-chip-clear" style={{ marginRight: 0 }}>
            <X size={11} strokeWidth={2.5} />
          </button>
        </span>
      ))}
      <span style={{ color: COLORS.ink2, fontVariantNumeric: "tabular-nums" }}>
        {shown} of {total} accounts match
      </span>
      <button type="button" onClick={onClear} style={{ marginLeft: "auto", border: 0, background: "transparent", padding: "3px 6px", fontSize: 12, fontWeight: 600, color: COLORS.brandDark, cursor: "pointer" }}>
        Clear all
      </button>
    </div>
  );
}

export default function ClientsPage() {
  // Page large (comme le board /deals) : sidebar repliée à l'arrivée, remise
  // dans son état d'avant en sortant ; le toggle reste utilisable.
  useAutoCollapseSidebar();
  const [ownerMode, setOwnerMode] = useState<"mine" | "all">("all");
  const [view, setView] = useState<View>("list");
  const [query, setQuery] = useState("");
  const [amFilter, setAmFilter] = useState("");
  const [csFilter, setCsFilter] = useState("");
  const [tierFilter, setTierFilter] = useState("");
  const [phaseFilter, setPhaseFilter] = useState("");
  const [quick, setQuick] = useState<QuickFilter | null>(null);
  // Les comptes les plus prioritaires d'abord (score de priorité, plan §11).
  const [sort, setSort] = useState<PortfolioSort>({ key: "priority", dir: "desc" });
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [backfillOpen, setBackfillOpen] = useState(false);
  // Compte "Not in sheet" en cours de liaison au sheet revenue.
  const [linking, setLinking] = useState<ClientPortfolioItem | null>(null);

  const url = `/api/clients/list?owner=${ownerMode === "mine" ? "" : "all"}&hubspot=1`;
  const { data, error, isLoading, mutate } = useSWR<ListResponse>(url, fetcher, {
    revalidateOnFocus: false,
    dedupingInterval: 15_000,
    keepPreviousData: true,
  });
  const { mutate: mutateCache } = useSWRConfig();

  // Tier enregistré : mise à jour locale des listes en cache, sans relecture
  // (revalider relancerait l'appel batch HubSpot).
  const onTierSaved = useCallback(
    (clientId: string, tier: ClientTier | null) => {
      void mutateCache<ListResponse>(
        (key) => typeof key === "string" && key.startsWith("/api/clients/list"),
        (cur) => cur && { ...cur, clients: cur.clients.map((c) => (c.id === clientId ? { ...c, tier } : c)) },
        { revalidate: false },
      );
    },
    [mutateCache],
  );

  // Lien au sheet revenue enregistré : même mise à jour locale que le tier.
  const onBillingLinked = useCallback(
    (clientId: string, billing: Billing) => {
      const billed = {
        billing_matched: billing.matched,
        billed_lifetime: billing.matched ? billing.total_contract_value ?? null : null,
        billed_current_year: billing.matched ? billing.current_year_revenue ?? null : null,
      };
      void mutateCache<ListResponse>(
        (key) => typeof key === "string" && key.startsWith("/api/clients/list"),
        (cur) => cur && { ...cur, clients: cur.clients.map((c) => (c.id === clientId ? { ...c, ...billed } : c)) },
        { revalidate: false },
      );
    },
    [mutateCache],
  );

  const all = useMemo(() => data?.clients ?? [], [data]);
  const usageVisible = !!data?.usageVisible;
  const hubspot: HubspotState = data?.hubspotLoaded ? "ok" : data?.hubspotError ? "error" : "loading";
  const amOptions = useMemo(() => personOptions(all, "am"), [all]);
  const csOptions = useMemo(() => personOptions(all, "cs"), [all]);

  const scoped = useMemo(() => {
    const q = query.trim().toLowerCase();
    return all.filter(
      (c) =>
        (!q || c.company_name.toLowerCase().includes(q) || [...(c.platform_programs ?? []), ...(c.programs ?? [])].some((p) => p.name.toLowerCase().includes(q))) &&
        matchesTier(c.tier, tierFilter) &&
        matchesPhase(c, phaseFilter) &&
        matchesPerson(c.am_email, amFilter) &&
        matchesPerson(c.cs_email, csFilter),
    );
  }, [all, query, tierFilter, phaseFilter, amFilter, csFilter]);

  const groups = useMemo(() => {
    const has = (c: ClientPortfolioItem, kind: string) => (c.alert_kinds ?? []).includes(kind);
    return {
      at_risk: scoped.filter((c) => c.health?.label === "red"),
      attention: scoped.filter((c) => c.health?.label === "yellow"),
      renewal: scoped.filter((c) => c.renewal_days !== null && c.renewal_days <= RENEWAL_WINDOW_DAYS),
      unassigned: scoped.filter((c) => !c.am_email || !c.cs_email),
      low_activation: scoped.filter((c) => has(c, "low_activation")),
      under_consumption: scoped.filter((c) => has(c, "under_consumption")),
      upsell_signal: scoped.filter((c) => has(c, "upsell_signal")),
    };
  }, [scoped]);

  const filtered = useMemo(() => (quick ? groups[quick] : scoped), [quick, groups, scoped]);
  const rows = useMemo(() => sortPortfolio(filtered, sort), [filtered, sort]);
  const toggleQuick = (f: QuickFilter) => setQuick((cur) => (cur === f ? null : f));
  const errorMessage = error instanceof Error ? error.message : error ? "Failed to load" : null;
  const views: Array<{ key: View; label: string }> = [
    { key: "list", label: "List" },
    ...(usageVisible ? [{ key: "map" as const, label: "Map" }] : []),
    { key: "dashboard", label: "Dashboard" },
  ];
  const activeView: View = view === "map" && !usageVisible ? "list" : view;

  const quickTabs: Array<{ key: QuickFilter; label: string; title: string }> = [
    { key: "at_risk", label: "At risk", title: "Accounts with a red health score" },
    { key: "attention", label: "Needs attention", title: "Accounts with a yellow health score" },
    { key: "renewal", label: `Renewal in ${RENEWAL_WINDOW_DAYS} days`, title: `Contract ends within ${RENEWAL_WINDOW_DAYS} days (or already ended)` },
    { key: "unassigned", label: "No AM or CS", title: "Accounts missing an Account Manager or a Customer Success" },
    ...(usageVisible
      ? [
          { key: "low_activation" as const, label: "Low activation", title: "Open usage alert: fewer than 60% of the users enrolled more than 30 days ago have started" },
          { key: "under_consumption" as const, label: "Under-consuming", title: "Open usage alert: consumption pace below 0.8 after 25% of the contract" },
          { key: "upsell_signal" as const, label: "Upsell signal", title: "90% of credits used, or on track to run out before the contract ends" },
        ]
      : []),
  ];

  // Filtres repliés dans le menu, et leur trace dans le bandeau "Filtered view".
  const menuFilters = [
    { key: "am", label: "AM", name: "Account Manager", options: amOptions, value: amFilter, set: setAmFilter },
    { key: "cs", label: "CS", name: "Customer Success Manager", options: csOptions, value: csFilter, set: setCsFilter },
    { key: "phase", label: "Phase", name: "Phase", options: PHASE_OPTIONS, value: phaseFilter, set: setPhaseFilter },
    { key: "tier", label: "Tier", name: "Tier", options: TIER_OPTIONS, value: tierFilter, set: setTierFilter },
  ];
  const activeMenu = menuFilters.filter((f) => f.value);
  const tokens = [
    ...(query.trim() ? [{ key: "search", label: "Search", value: `"${query.trim()}"`, clear: () => setQuery("") }] : []),
    ...activeMenu.map((f) => ({ key: f.key, label: f.label, value: f.options.find((o) => o.value === f.value)?.label ?? f.value, clear: () => f.set("") })),
  ];
  const clearFilters = () => {
    setQuery("");
    menuFilters.forEach((f) => f.set(""));
  };
  const isList = activeView === "list";
  const expandable = rows.filter((c) => !awaitsMeetings(c) && (c.platform_programs?.length ?? 0) > 0);
  const anyOpen = expandable.some((c) => expanded.has(c.id));

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", background: isList ? COLORS.bgCard : COLORS.bgPage }}>
      <div
        style={{
          flexShrink: 0,
          padding: isList ? "14px 32px 6px" : "14px 32px",
          background: COLORS.bgCard,
          borderBottom: isList ? "none" : `1px solid ${COLORS.line}`,
          display: "flex",
          alignItems: "center",
          gap: "8px 24px",
          flexWrap: "wrap",
        }}
      >
        <h1 style={{ margin: 0, fontSize: 22, fontWeight: 600, color: COLORS.ink0, letterSpacing: "-0.02em" }}>Clients</h1>

        <div className="ch-views" role="group" aria-label="Clients views">
          {views.map((v) => (
            <button key={v.key} type="button" aria-pressed={activeView === v.key} onClick={() => setView(v.key)}>
              {v.label}
            </button>
          ))}
        </div>

        <div style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <div className="ch-seg" role="group" aria-label="Whose clients">
            {(["mine", "all"] as const).map((m) => (
              <button key={m} type="button" aria-pressed={ownerMode === m} onClick={() => setOwnerMode(m)}>
                {m === "mine" ? "My clients" : "Everyone"}
              </button>
            ))}
          </div>

          <label className="ds-input ds-input-sm ds-input-wrap" style={{ width: 210, padding: "7px 11px" }}>
            <Search size={14} style={{ color: COLORS.ink3, flexShrink: 0 }} />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Account or program…" aria-label="Filter by account or program" />
          </label>

          <Popover
            width={264}
            align="right"
            trigger={({ open, toggle }) => (
              <button
                type="button"
                className="ch-btn ch-btn-sm"
                aria-expanded={open}
                onClick={toggle}
                style={activeMenu.length ? { background: COLORS.brandTint, borderColor: COLORS.brandTint, color: COLORS.brandDark } : undefined}
              >
                <ListFilter size={14} />
                AM, CS, phase, tier
                {activeMenu.length > 0 && ` (${activeMenu.length})`}
              </button>
            )}
          >
            <div style={{ display: "flex", flexDirection: "column", gap: 12, padding: 16 }}>
              {menuFilters.map((f) => (
                <label key={f.key} style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12, color: COLORS.ink2 }}>
                  {f.name}
                  <Select size="sm" options={f.options} value={f.value} onChange={(e) => f.set(e.target.value)} />
                </label>
              ))}
            </div>
          </Popover>

          <button type="button" className="ch-btn ch-btn-sm ch-btn-icon-only" onClick={() => mutate()} aria-label="Reload the list" title="Reload the list">
            <RefreshCw size={14} />
          </button>
          {usageVisible && <ExportUsageButton label="Export usage CSV" />}
          <button type="button" className="ch-btn ch-btn-sm ch-btn-primary" onClick={() => setBackfillOpen(true)} title="Import historical closed-won deals from HubSpot">
            <Plus size={15} />
            Import a client
          </button>
        </div>
      </div>

      <FilteredStrip tokens={tokens} shown={scoped.length} total={all.length} onClear={clearFilters} />

      {/* Conteneur de défilement en bloc (pas en flex) : en flex colonne, une
          carte en overflow hidden se rétrécit à la hauteur de l'écran et
          masque les lignes au lieu de faire défiler la page. */}
      <div style={{ flex: 1, overflowY: "auto", padding: isList ? "0 32px 40px" : "20px 32px 40px" }}>
        <div style={{ display: "flex", flexDirection: "column", gap: isList ? 0 : 16 }}>
          {data?.hubspotError && (
            <Banner tone="warn" title="HubSpot could not be read">
              Contract end dates come from the last health computation. {data.hubspotError}
            </Banner>
          )}

          {activeView === "dashboard" ? (
            isLoading && !data ? (
              <div style={{ color: COLORS.ink3, fontSize: 13 }}>Loading…</div>
            ) : errorMessage ? (
              <div style={{ color: COLORS.err, fontSize: 13 }}>{errorMessage}</div>
            ) : (
              <ClientsDashboard clients={scoped} usageVisible={usageVisible} />
            )
          ) : activeView === "map" ? (
            <ClientsMap clients={scoped} />
          ) : (
            <>
              <div style={{ display: "flex", alignItems: "center", gap: "0 24px", flexWrap: "wrap", borderBottom: `1px solid ${COLORS.lineStrong}` }}>
                <div className="ch-quick" role="group" aria-label="Quick filters">
                  <button type="button" aria-pressed={quick === null} onClick={() => setQuick(null)}>
                    All accounts{data && <b>{scoped.length}</b>}
                  </button>
                  {/* Pas de chiffre tant que la liste n'est pas lue : un 0 se lirait "aucun compte". */}
                  {quickTabs.map((t) => (
                    <button key={t.key} type="button" aria-pressed={quick === t.key} onClick={() => toggleQuick(t.key)} title={t.title}>
                      {t.label}
                      {data && <b>{groups[t.key].length}</b>}
                    </button>
                  ))}
                </div>
                {expandable.length > 0 && (
                  <button
                    type="button"
                    className="ch-link"
                    style={{ marginLeft: "auto", padding: "10px 0", fontSize: 12.5, fontWeight: 500, color: COLORS.ink2 }}
                    onClick={() => setExpanded(anyOpen ? new Set() : new Set(expandable.map((c) => c.id)))}
                  >
                    {anyOpen ? "Hide programs" : "Show all programs"}
                  </button>
                )}
              </div>

              <AccountsTable
                clients={rows}
                sort={sort}
                onSortChange={setSort}
                hubspot={hubspot}
                onTierSaved={onTierSaved}
                onLinkBilling={setLinking}
                showUsage={usageVisible}
                expanded={expanded}
                onToggle={(id) =>
                  setExpanded((cur) => {
                    const next = new Set(cur);
                    if (next.has(id)) next.delete(id);
                    else next.add(id);
                    return next;
                  })
                }
                loading={isLoading && !data}
                error={errorMessage}
              />
            </>
          )}
        </div>
      </div>

      <BackfillModal open={backfillOpen} onClose={() => setBackfillOpen(false)} onDone={() => mutate()} />
      {linking && (
        <BillingLinkModal
          clientId={linking.id}
          clientName={linking.company_name}
          onClose={() => setLinking(null)}
          onSaved={(billing) => onBillingLinked(linking.id, billing)}
        />
      )}
    </div>
  );
}
