"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { COLORS } from "@/app/clients/_components/theme";
import { SortButton, type SortDir } from "@/components/ui/data-table";
import { rankedPrograms, weeklyPriorities, type ClientPortfolioItem, type ProgramRow } from "@/lib/clients/portfolio";
import { healthLabel } from "@/lib/clients/platform-programs";
import { DUE_ORDER, PHASE, type PortfolioSort } from "./portfolio-table";
import { WeeklyPriorities } from "./weekly-priorities";
import { DUE_LABEL } from "../[id]/_components/next-actions-card";
import { scoreColor } from "../[id]/_components/score-explain";
import { HEALTH_STYLE, fmtEur } from "../[id]/_components/ui";

// Vue Dashboard de /clients (maquette B validée, "Validated v2") : les chiffres
// du portefeuille, la répartition par phase et par santé, les priorités de la
// semaine (weekly-priorities.tsx, une ligne par compte), puis tous les programmes, tous comptes confondus. Les programmes sont ceux de la PLATEFORME,
// comme dans la liste (Arthur, 2026-12-21) : ceux des échanges vivent dans
// Knowledge > Program scope. Le facturé de l'année (sheet revenue) tient lieu d'ARR.
// "Needs platform data" : indicateur demandé à la plateforme, pas encore livré.

const ALERT_LABEL: Record<string, string> = {
  low_activation: "Low activation",
  slow_start: "Slow start",
  low_recent_activity: "Low recent activity",
  no_session_21d: "No session for 21 days",
  paused_rising: "Paused users rising",
  under_consumption: "Under-consuming",
  low_rating: "Low rating",
  rating_drop: "Rating drop",
  renewal_soon: "Renewal soon",
  credits_expiring: "Credits expiring",
  upsell_signal: "Credits almost used up",
  expired_on_platform: "Expired on platform",
};

const alertLabels = (c: ClientPortfolioItem) => [...new Set((c.alert_kinds ?? []).map((k) => ALERT_LABEL[k] ?? k))];

const fmtK = (n: number) => (n >= 1000 ? `€${Math.round(n / 1000)}k` : fmtEur(n));

const startRate = (p: ProgramRow["p"]) => (p.enrolled ? (p.started / p.enrolled) * 100 : 0);

// Écart affiché dans la colonne Pace, en points : 0 = "On pace".
function paceGap(c: ClientPortfolioItem): number | null {
  const p = c.pace;
  if (p?.pace == null || p.used_pct === null || p.elapsed_pct === null) return null;
  return p.pace >= 0.95 && p.pace <= 1.05 ? 0 : Math.round(p.used_pct - p.elapsed_pct);
}

// Colonnes d'All programs. `firstDir` = sens du premier clic (ce qui demande une
// action d'abord) ; sans `firstDir`, la colonne n'a pas encore de donnée et ne
// se trie pas.
const COLUMNS: Array<{ key: string; label: string; firstDir?: SortDir; title?: string }> = [
  { key: "account", label: "Account", firstDir: "asc" },
  { key: "program", label: "Program", firstDir: "asc" },
  { key: "type", label: "Type", firstDir: "asc" },
  { key: "health", label: "Health", firstDir: "asc", title: "50% relationship of the account, 50% usage of the program" },
  { key: "enrolled", label: "Enrolled", firstDir: "desc" },
  { key: "started", label: "Started", firstDir: "asc", title: "Sorted by share of enrolled users who started" },
  { key: "active_30d", label: "Active 30d", title: "Needs platform data" },
  { key: "completion", label: "Completion", title: "Needs platform data" },
  { key: "pace", label: "Pace", firstDir: "asc", title: "Credits used compared with the contract elapsed. Sorted by gap, furthest behind first" },
  { key: "alerts", label: "Alerts", firstDir: "desc", title: "Sorted by number of open alerts" },
  { key: "next_action", label: "Next action", firstDir: "asc", title: "Only when it is about this program. Sorted by due date, this week first" },
];

// Valeur de tri, celle que la cellule affiche. null = cellule vide.
function sortValue(r: ProgramRow, key: string): number | string | null {
  switch (key) {
    case "account":
      return r.c.company_name;
    case "program":
      return r.p.name;
    case "type":
      return r.p.type;
    case "health":
      return r.p.score.health;
    case "enrolled":
      return r.p.enrolled;
    case "started":
      return startRate(r.p);
    case "pace":
      return paceGap(r.c);
    case "alerts":
      return alertLabels(r.c).length || null;
    case "next_action": {
      const a = r.p.next_action;
      return a ? (a.due ? DUE_ORDER[a.due] : 3) : null;
    }
    default:
      return null;
  }
}

// Cellules vides toujours en bas, quel que soit le sens ; à égalité, le plus
// d'inscrits, puis compte, puis programme.
function sortRows(rows: ProgramRow[], sort: PortfolioSort): ProgramRow[] {
  const factor = sort.dir === "asc" ? 1 : -1;
  return [...rows].sort((a, b) => {
    const va = sortValue(a, sort.key);
    const vb = sortValue(b, sort.key);
    if (va !== vb) {
      if (va === null) return 1;
      if (vb === null) return -1;
      const d = typeof va === "string" && typeof vb === "string" ? va.localeCompare(vb) : Number(va) - Number(vb);
      if (d) return factor * d;
    }
    return b.p.enrolled - a.p.enrolled || a.c.company_name.localeCompare(b.c.company_name) || a.p.name.localeCompare(b.p.name);
  });
}

function Tile({ label, value, note, tone, needs }: { label: string; value: React.ReactNode; note: string; tone?: string; needs?: boolean }) {
  return (
    <div style={{ background: COLORS.bgCard, border: `1px solid ${COLORS.line}`, borderRadius: 12, padding: "12px 14px", minWidth: 0 }}>
      <div style={{ fontSize: 12, fontWeight: 600, color: COLORS.ink2 }}>{label}</div>
      {needs ? (
        <div style={{ marginTop: 8 }}>
          <span style={{ fontSize: 11, fontWeight: 600, color: COLORS.ink3, border: `1px dashed ${COLORS.ink5}`, borderRadius: 6, padding: "2px 7px" }}>Needs platform data</span>
        </div>
      ) : (
        <div style={{ fontSize: 24, fontWeight: 700, color: tone ?? COLORS.ink0, fontVariantNumeric: "tabular-nums", marginTop: 4, letterSpacing: "-0.02em" }}>{value}</div>
      )}
      <div style={{ fontSize: 11.5, color: COLORS.ink3, marginTop: 3 }}>{note}</div>
    </div>
  );
}

function Bars({ title, rows }: { title: string; rows: Array<{ label: string; count: number; billed: number; color: string }> }) {
  const max = Math.max(1, ...rows.map((r) => r.count));
  return (
    <section className="ds-card" style={{ borderRadius: 14, padding: "16px 18px", flex: "1 1 360px", minWidth: 0 }}>
      <h2 style={{ margin: "0 0 12px", fontSize: 15, fontWeight: 700, color: COLORS.ink0 }}>{title}</h2>
      {rows.map((r) => (
        <div key={r.label} style={{ display: "grid", gridTemplateColumns: "120px minmax(60px, 1fr) 64px 70px", gap: 10, alignItems: "center", padding: "6px 0", fontSize: 13 }}>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 7, color: COLORS.ink1 }}>
            <span style={{ width: 8, height: 8, borderRadius: 99, background: r.color }} />
            {r.label}
          </span>
          <div style={{ height: 8, background: COLORS.sand, borderRadius: 99, overflow: "hidden" }}>
            <div style={{ width: `${(r.count / max) * 100}%`, height: 8, background: r.color, borderRadius: 99 }} />
          </div>
          <span style={{ fontVariantNumeric: "tabular-nums", color: COLORS.ink1, textAlign: "right" }}>{r.count} prog.</span>
          <span style={{ fontVariantNumeric: "tabular-nums", color: COLORS.ink3, textAlign: "right" }}>{r.billed ? fmtK(r.billed) : "-"}</span>
        </div>
      ))}
    </section>
  );
}

const TYPE_FILTERS = [
  { key: "", label: "All" },
  { key: "human", label: "Human" },
  { key: "ai", label: "AI" },
] as const;

export function ClientsDashboard({ clients, usageVisible }: { clients: ClientPortfolioItem[]; usageVisible: boolean }) {
  const router = useRouter();
  const [type, setType] = useState<"" | "human" | "ai">("");
  const [alertsOnly, setAlertsOnly] = useState(false);
  const [sort, setSort] = useState<PortfolioSort>({ key: "health", dir: "asc" });

  const all = useMemo(() => rankedPrograms(clients), [clients]);

  // ── Chiffres du portefeuille ──
  const billed = (cs: ClientPortfolioItem[]) => cs.reduce((s, c) => s + (c.billed_current_year ?? 0), 0);
  const totalBilled = billed(clients);
  const highRisk = clients.filter((c) => c.churn_risk === "high");
  const renewals = clients.filter((c) => c.renewal_days !== null && c.renewal_days >= 0 && c.renewal_days <= 90);
  const liveAccounts = clients.filter((c) => (c.platform_programs ?? []).length > 0 && c.health);
  const avgHealth = liveAccounts.length ? Math.round(liveAccounts.reduce((s, c) => s + (c.health?.score ?? 0), 0) / liveAccounts.length) : null;
  const greenBilled = billed(clients.filter((c) => c.health?.label === "green"));
  const enrolled = all.reduce((s, r) => s + r.p.enrolled, 0);
  const started = all.reduce((s, r) => s + r.p.started, 0);
  const rated = clients.filter((c) => c.session_rating);
  const ratingCount = rated.reduce((s, c) => s + (c.session_rating?.count ?? 0), 0);
  const rating = ratingCount ? rated.reduce((s, c) => s + (c.session_rating?.avg ?? 0) * (c.session_rating?.count ?? 0), 0) / ratingCount : null;
  const upsellSignals = clients.filter((c) => (c.alert_kinds ?? []).includes("upsell_signal")).length;

  // ── Par phase et par santé (programmes, facturé des comptes) ──
  const groupBilled = (rows: ProgramRow[]) => billed([...new Map(rows.map((r) => [r.c.id, r.c])).values()]);
  const byPhase: Array<{ label: string; count: number; billed: number; color: string }> = (["onboarding", "running", "renewal"] as const).map((k) => {
    const rows = all.filter((r) => r.c.health?.phase?.key === k);
    return { label: PHASE[k].label, count: rows.length, billed: groupBilled(rows), color: k === "renewal" ? COLORS.brand : k === "onboarding" ? COLORS.info : COLORS.ink3 };
  });
  const noPhase = all.filter((r) => !r.c.health?.phase);
  if (noPhase.length) byPhase.push({ label: "Not computed", count: noPhase.length, billed: groupBilled(noPhase), color: COLORS.ink5 });
  const healthOf = (r: ProgramRow) => (r.p.score.health === null ? null : healthLabel(r.p.score.health));
  const byHealth: Array<{ label: string; count: number; billed: number; color: string }> = (["green", "yellow", "red"] as const).map((k) => {
    const rows = all.filter((r) => healthOf(r) === k);
    return { label: k === "green" ? "Healthy" : k === "yellow" ? "Attention" : "Critical", count: rows.length, billed: groupBilled(rows), color: HEALTH_STYLE[k].fg };
  });
  const notScored = all.filter((r) => healthOf(r) === null);
  if (notScored.length) byHealth.push({ label: "Not scored", count: notScored.length, billed: groupBilled(notScored), color: COLORS.ink5 });

  const priorities = weeklyPriorities(clients, 6);

  const rows = useMemo(
    () =>
      sortRows(
        all
          .filter((r) => !type || r.p.type === type)
          .filter((r) => !alertsOnly || alertLabels(r.c).length > 0),
        sort,
      ),
    [all, type, alertsOnly, sort],
  );

  const th: React.CSSProperties = { padding: "10px 12px", fontSize: 11.5, fontWeight: 600, color: COLORS.ink2, textAlign: "left", whiteSpace: "nowrap", background: COLORS.bgSoft };
  const td: React.CSSProperties = { padding: "10px 12px", fontSize: 13, color: COLORS.ink1, borderTop: `1px solid ${COLORS.line}`, whiteSpace: "nowrap", maxWidth: 260, overflow: "hidden", textOverflow: "ellipsis" };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(176px, 1fr))", gap: 10 }}>
        <Tile label="Accounts" value={clients.length} note="distinct accounts" />
        <Tile label="Live programs" value={all.length} note="on the platform, with enrolled users" />
        <Tile label="Billed this year" value={fmtK(totalBilled)} note="revenue sheet, all accounts" />
        <Tile label="Billed at high risk" value={fmtK(billed(highRisk))} note={`${highRisk.length} account${highRisk.length > 1 ? "s" : ""} with a high churn risk`} tone={highRisk.length ? COLORS.err : undefined} />
        <Tile label="Renewals ≤ 90 days" value={renewals.length} note="accounts to renew" tone={renewals.length ? COLORS.warn : undefined} />
        {usageVisible && <Tile label="Upsell signals" value={upsellSignals} note="accounts running out of credits" />}
        <Tile label="Avg health" value={avgHealth ?? "-"} note="accounts with a program on the platform" tone={scoreColor(avgHealth)} />
        <Tile label="Healthy billed" value={totalBilled ? `${Math.round((greenBilled / totalBilled) * 100)}%` : "-"} note="billed this year by green accounts" />
        <Tile label="Avg activation" value={enrolled ? `${Math.round((started / enrolled) * 100)}%` : "-"} note="started / enrolled, all programs" />
        <Tile label="Active 30d" value="-" note="real recent usage" needs />
        <Tile label="Completion" value="-" note="completed / allocated" needs />
        <Tile label="Session rating" value={rating !== null ? rating.toFixed(1) : "-"} note="last 90 days, linked accounts" />
      </div>

      <div style={{ display: "flex", gap: 16, flexWrap: "wrap" }}>
        <Bars title="By phase" rows={byPhase} />
        <Bars title="By health" rows={byHealth} />
      </div>

      <WeeklyPriorities rows={priorities} />

      <section className="ds-card" style={{ borderRadius: 14, padding: "16px 0 0" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", padding: "0 18px 12px" }}>
          <h2 style={{ margin: 0, fontSize: 15, fontWeight: 700, color: COLORS.ink0, marginRight: 6 }}>All programs</h2>
          <div className="ch-seg" role="group" aria-label="Program type">
            {TYPE_FILTERS.map((t) => (
              <button key={t.key} type="button" aria-pressed={type === t.key} onClick={() => setType(t.key)}>
                {t.label}
              </button>
            ))}
          </div>
          {usageVisible && (
            <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12.5, color: COLORS.ink1, cursor: "pointer" }}>
              <input type="checkbox" checked={alertsOnly} onChange={(e) => setAlertsOnly(e.target.checked)} style={{ accentColor: COLORS.primary }} />
              With alerts only
            </label>
          )}
          <span style={{ marginLeft: "auto", fontSize: 12, color: COLORS.ink3 }}>
            {rows.length} program{rows.length > 1 ? "s" : ""}
          </span>
        </div>
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 1180 }}>
            <thead>
              <tr className="ch-acc-head">
                {COLUMNS.map((c) => (
                  <th key={c.key} scope="col" style={th} title={c.title} aria-sort={sort.key === c.key ? (sort.dir === "asc" ? "ascending" : "descending") : undefined}>
                    {c.firstDir ? (
                      <SortButton sortKey={c.key} sort={sort} onSortChange={setSort} firstDir={c.firstDir}>
                        {c.label}
                      </SortButton>
                    ) : (
                      c.label
                    )}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={COLUMNS.length} style={{ ...td, textAlign: "center", padding: 30, color: COLORS.ink3 }}>
                    No program matches. Programs come from the platform, for the accounts linked to it.
                  </td>
                </tr>
              ) : (
                rows.map((r) => {
                  const alerts = alertLabels(r.c);
                  const pace = r.c.pace;
                  const gap = paceGap(r.c);
                  const action = r.p.next_action;
                  return (
                    <tr key={r.p.id} onClick={() => router.push(`/clients/${r.c.id}?tab=usage&program=${r.p.id}`)} style={{ cursor: "pointer" }} className="ch-accounts-row">
                      <td style={{ ...td, fontWeight: 600, color: COLORS.ink0 }}>{r.c.company_name}</td>
                      <td style={td} title={r.p.name}>
                        {r.p.name}
                      </td>
                      <td style={td}>{r.p.type === "ai" ? "AI" : "Human"}</td>
                      <td style={{ ...td, fontWeight: r.p.score.health === null ? 400 : 700, color: scoreColor(r.p.score.health), fontVariantNumeric: "tabular-nums" }} title={r.p.score.reason ?? undefined}>
                        {r.p.score.health ?? "Not scored"}
                      </td>
                      <td style={{ ...td, fontVariantNumeric: "tabular-nums" }}>{r.p.enrolled}</td>
                      <td style={{ ...td, fontVariantNumeric: "tabular-nums" }}>
                        {r.p.started} · {Math.round(startRate(r.p))}%
                      </td>
                      <td style={{ ...td, color: COLORS.ink4 }} title="Needs platform data">
                        -
                      </td>
                      <td style={{ ...td, color: COLORS.ink4 }} title="Needs platform data">
                        -
                      </td>
                      <td style={{ ...td, color: pace?.pace == null || gap === null ? COLORS.ink4 : gap === 0 || pace.pace >= 0.9 ? COLORS.ok : pace.pace >= 0.8 ? COLORS.warn : COLORS.err }}>
                        {gap === null ? "-" : gap === 0 ? "On pace" : `${gap > 0 ? "+" : "−"}${Math.abs(gap)} pts`}
                      </td>
                      <td style={{ ...td, color: alerts.length ? COLORS.err : COLORS.ink4 }} title={alerts.join(", ")}>
                        {alerts[0] ?? ""}
                        {alerts.length > 1 ? ` +${alerts.length - 1}` : ""}
                      </td>
                      <td style={td} title={action ? [action.title, action.due ? DUE_LABEL[action.due] : null].filter(Boolean).join(", ") : undefined}>
                        {action?.title ?? "-"}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      <p style={{ margin: 0, fontSize: 11.5, color: COLORS.ink3, lineHeight: 1.5 }}>
        Billed figures from the revenue sheet (this year). Programs are those of the platform with enrolled users. Program health = account relationship 50%, program usage 50%, not scored under 5 users or 30 days after the launch. Pace and alerts are account level. Active 30d and completion wait for the platform.
      </p>
    </div>
  );
}
