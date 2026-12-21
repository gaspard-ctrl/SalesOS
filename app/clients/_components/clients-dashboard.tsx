"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { COLORS } from "@/app/clients/_components/theme";
import { Select, type SelectOption } from "@/components/ui/select";
import { programPriority, type ClientPortfolioItem, type PortfolioProgram } from "@/lib/clients/portfolio";
import { PROGRAM_STATUS_LABELS, PROGRAM_STATUSES, type ProgramStatus } from "@/lib/clients/types";
import { COACHING_SHORT, ProgramStatusTag, STATUS_ORDER } from "./program-rows";
import { PHASE } from "./portfolio-table";
import { scoreColor } from "../[id]/_components/score-explain";
import { HEALTH_STYLE, fmtEur } from "../[id]/_components/ui";

// Vue Dashboard de /clients (maquette B validée, "Validated v2") : les chiffres
// du portefeuille, la répartition par phase et par santé, les priorités de la
// semaine (un programme par ligne, score de priorité du compte + risque du
// programme + action due cette semaine), puis tous les programmes, tous
// comptes confondus. Le facturé de l'année (sheet revenue) tient lieu d'ARR.
// "Needs platform data" : indicateur demandé à la plateforme, pas encore livré.

type Row = { key: string; p: PortfolioProgram; c: ClientPortfolioItem; priority: number; reasons: string[]; health: number | null };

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
const STATUS_OPTIONS: SelectOption[] = [{ value: "", label: "All statuses" }, ...PROGRAM_STATUSES.map((s) => ({ value: s, label: PROGRAM_STATUS_LABELS[s] }))];

export function ClientsDashboard({ clients, usageVisible }: { clients: ClientPortfolioItem[]; usageVisible: boolean }) {
  const router = useRouter();
  const [type, setType] = useState<"" | "human" | "ai">("");
  const [status, setStatus] = useState("");
  const [alertsOnly, setAlertsOnly] = useState(false);

  const all = useMemo<Row[]>(
    () =>
      clients.flatMap((c) =>
        (c.programs ?? []).map((p) => {
          const pr = programPriority(p, c);
          return { key: `${c.id}:${p.id}`, p, c, priority: pr.score, reasons: pr.reasons, health: p.health ?? c.health?.score ?? null };
        }),
      ),
    [clients],
  );
  const active = all.filter((r) => r.p.status !== "turned_off");

  // ── Chiffres du portefeuille ──
  const billed = (cs: ClientPortfolioItem[]) => cs.reduce((s, c) => s + (c.billed_current_year ?? 0), 0);
  const totalBilled = billed(clients);
  const highRisk = clients.filter((c) => c.churn_risk === "high");
  const renewals = clients.filter((c) => c.renewal_days !== null && c.renewal_days >= 0 && c.renewal_days <= 90);
  const live = active.filter((r) => r.p.status === "live");
  const liveAccounts = clients.filter((c) => (c.programs ?? []).some((p) => p.status === "live") && c.health);
  const avgHealth = liveAccounts.length ? Math.round(liveAccounts.reduce((s, c) => s + (c.health?.score ?? 0), 0) / liveAccounts.length) : null;
  const greenBilled = billed(clients.filter((c) => c.health?.label === "green"));
  const enrolled = active.reduce((s, r) => s + (r.p.usage?.enrolled ?? 0), 0);
  const started = active.reduce((s, r) => s + (r.p.usage?.started ?? 0), 0);
  const rated = clients.filter((c) => c.session_rating);
  const ratingCount = rated.reduce((s, c) => s + (c.session_rating?.count ?? 0), 0);
  const rating = ratingCount ? rated.reduce((s, c) => s + (c.session_rating?.avg ?? 0) * (c.session_rating?.count ?? 0), 0) / ratingCount : null;
  const expansion = clients.reduce((s, c) => ({ count: s.count + (c.expansion?.count ?? 0), amount: s.amount + (c.expansion?.amount ?? 0) }), { count: 0, amount: 0 });
  const upsellSignals = clients.filter((c) => (c.alert_kinds ?? []).includes("upsell_signal")).length;

  // ── Par phase et par santé (programmes actifs, facturé des comptes) ──
  const groupBilled = (rows: Row[]) => billed([...new Map(rows.map((r) => [r.c.id, r.c])).values()]);
  const byPhase: Array<{ label: string; count: number; billed: number; color: string }> = (["onboarding", "running", "renewal"] as const).map((k) => {
    const rows = active.filter((r) => r.c.health?.phase?.key === k);
    return { label: PHASE[k].label, count: rows.length, billed: groupBilled(rows), color: k === "renewal" ? COLORS.brand : k === "onboarding" ? COLORS.info : COLORS.ink3 };
  });
  const noPhase = active.filter((r) => !r.c.health?.phase);
  if (noPhase.length) byPhase.push({ label: "Not computed", count: noPhase.length, billed: groupBilled(noPhase), color: COLORS.ink5 });
  const healthOf = (r: Row) => (r.health === null ? null : r.health >= 70 ? "green" : r.health >= 40 ? "yellow" : "red");
  const byHealth: Array<{ label: string; count: number; billed: number; color: string }> = (["green", "yellow", "red"] as const).map((k) => {
    const rows = active.filter((r) => healthOf(r) === k);
    return { label: k === "green" ? "Healthy" : k === "yellow" ? "Attention" : "Critical", count: rows.length, billed: groupBilled(rows), color: HEALTH_STYLE[k].fg };
  });
  const notScored = active.filter((r) => healthOf(r) === null);
  if (notScored.length) byHealth.push({ label: "Not scored", count: notScored.length, billed: groupBilled(notScored), color: COLORS.ink5 });

  const priorities = [...active].sort((a, b) => b.priority - a.priority).slice(0, 6);

  const rows = useMemo(
    () =>
      all
        .filter((r) => (status ? r.p.status === status : r.p.status !== "turned_off"))
        .filter((r) => !type || (type === "ai" ? r.p.type === "ia" : r.p.type === "humain" || r.p.type === "hybride"))
        .filter((r) => !alertsOnly || alertLabels(r.c).length > 0)
        .sort((a, b) => (a.health ?? 101) - (b.health ?? 101) || (a.p.status ? STATUS_ORDER[a.p.status] : 5) - (b.p.status ? STATUS_ORDER[b.p.status] : 5)),
    [all, status, type, alertsOnly],
  );

  const th: React.CSSProperties = { padding: "10px 12px", fontSize: 11.5, fontWeight: 600, color: COLORS.ink2, textAlign: "left", whiteSpace: "nowrap", background: COLORS.bgSoft };
  const td: React.CSSProperties = { padding: "10px 12px", fontSize: 13, color: COLORS.ink1, borderTop: `1px solid ${COLORS.line}`, whiteSpace: "nowrap", maxWidth: 260, overflow: "hidden", textOverflow: "ellipsis" };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(176px, 1fr))", gap: 10 }}>
        <Tile label="Accounts" value={clients.length} note="distinct accounts" />
        <Tile label="Live programs" value={live.length} note="excl. set up, POC and turned off" />
        <Tile label="Billed this year" value={fmtK(totalBilled)} note="revenue sheet, all accounts" />
        <Tile label="Billed at high risk" value={fmtK(billed(highRisk))} note={`${highRisk.length} account${highRisk.length > 1 ? "s" : ""} with a high churn risk`} tone={highRisk.length ? COLORS.err : undefined} />
        <Tile label="Renewals ≤ 90 days" value={renewals.length} note="accounts to renew" tone={renewals.length ? COLORS.warn : undefined} />
        <Tile
          label="Upsell potential"
          value={expansion.amount ? fmtK(expansion.amount) : expansion.count}
          note={`${expansion.count} open expansion deal${expansion.count > 1 ? "s" : ""}${usageVisible ? `, ${upsellSignals} upsell signal${upsellSignals > 1 ? "s" : ""}` : ""}`}
        />
        <Tile label="Avg health" value={avgHealth ?? "-"} note="accounts with a live program" tone={scoreColor(avgHealth)} />
        <Tile label="Healthy billed" value={totalBilled ? `${Math.round((greenBilled / totalBilled) * 100)}%` : "-"} note="billed this year by green accounts" />
        <Tile label="Avg activation" value={enrolled ? `${Math.round((started / enrolled) * 100)}%` : "-"} note="started / enrolled, linked programs" />
        <Tile label="Active 30d" value="-" note="real recent usage" needs />
        <Tile label="Completion" value="-" note="completed / allocated" needs />
        <Tile label="Session rating" value={rating !== null ? rating.toFixed(1) : "-"} note="last 90 days, linked accounts" />
      </div>

      <div style={{ display: "flex", gap: 16, flexWrap: "wrap" }}>
        <Bars title="By phase" rows={byPhase} />
        <Bars title="By health" rows={byHealth} />
      </div>

      {priorities.length > 0 && (
        <section className="ds-card" style={{ borderRadius: 14, padding: "16px 18px" }}>
          <div style={{ display: "flex", alignItems: "baseline", gap: 10, flexWrap: "wrap", marginBottom: 10 }}>
            <h2 style={{ margin: 0, fontSize: 15, fontWeight: 700, color: COLORS.ink0 }}>Priorities this week</h2>
            <span style={{ fontSize: 12, color: COLORS.ink3 }}>Score = low health + alerts + program at risk + renewal soon + billed weight (CSM Sheet rule)</span>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(300px, 1fr))", gap: 10 }}>
            {priorities.map((r, i) => (
              <Link
                key={r.key}
                href={`/clients/${r.c.id}`}
                style={{ display: "flex", gap: 12, padding: "12px 14px", borderRadius: 12, border: `1px solid ${COLORS.line}`, background: COLORS.bgCard, textDecoration: "none", minWidth: 0 }}
              >
                <span style={{ fontSize: 18, fontWeight: 700, color: COLORS.ink3, fontVariantNumeric: "tabular-nums", width: 18 }}>{i + 1}</span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
                    <span style={{ flex: 1, minWidth: 0, fontSize: 13.5, fontWeight: 700, color: COLORS.ink0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {r.c.company_name} <span style={{ fontWeight: 500, color: COLORS.ink3 }}>· {r.p.name}</span>
                    </span>
                    <span style={{ fontSize: 14, fontWeight: 700, color: scoreColor(r.health), fontVariantNumeric: "tabular-nums" }}>{r.health ?? "-"}</span>
                  </div>
                  <div style={{ fontSize: 12, color: COLORS.ink2, marginTop: 4, lineHeight: 1.45 }}>{[...alertLabels(r.c), ...r.reasons].slice(0, 3).join(" · ") || "Account priority"}</div>
                  {(r.p.next_action ?? r.c.next_action) && (
                    <div style={{ fontSize: 12.5, color: COLORS.ink0, marginTop: 4, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>→ {(r.p.next_action ?? r.c.next_action)?.title}</div>
                  )}
                </div>
              </Link>
            ))}
          </div>
        </section>
      )}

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
          <Select size="sm" options={STATUS_OPTIONS} value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status" style={{ width: "auto" }} />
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
              <tr>
                {["Account", "Program", "Type", "Status", "Health", "Started", "Active 30d", "Completion", "Pace", "Alerts", "Next action"].map((h) => (
                  <th key={h} style={th}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={11} style={{ ...td, textAlign: "center", padding: 30, color: COLORS.ink3 }}>
                    No program matches. Programs are detected from the exchanges at each refresh (Knowledge &gt; Program scope).
                  </td>
                </tr>
              ) : (
                rows.map((r) => {
                  const rate = r.p.usage?.enrolled ? Math.round((r.p.usage.started / r.p.usage.enrolled) * 100) : null;
                  const alerts = alertLabels(r.c);
                  const pace = r.c.pace;
                  const gap = pace?.used_pct != null && pace.elapsed_pct != null ? Math.round(pace.used_pct - pace.elapsed_pct) : null;
                  return (
                    <tr key={r.key} onClick={() => router.push(`/clients/${r.c.id}`)} style={{ cursor: "pointer" }} className="ch-accounts-row">
                      <td style={{ ...td, fontWeight: 600, color: COLORS.ink0 }}>{r.c.company_name}</td>
                      <td style={td} title={r.p.name}>
                        {r.p.name}
                      </td>
                      <td style={td}>{r.p.type ? COACHING_SHORT[r.p.type] ?? r.p.type : "-"}</td>
                      <td style={td}>
                        <ProgramStatusTag status={r.p.status as ProgramStatus | null} />
                      </td>
                      <td style={{ ...td, fontWeight: 700, color: scoreColor(r.health), fontVariantNumeric: "tabular-nums" }} title={r.p.health !== null ? "Program health" : "Account health (no platform program linked)"}>
                        {r.health ?? "Not scored"}
                      </td>
                      <td style={{ ...td, fontVariantNumeric: "tabular-nums" }}>{r.p.usage ? `${r.p.usage.started} · ${rate ?? 0}%` : "-"}</td>
                      <td style={{ ...td, color: COLORS.ink4 }} title="Needs platform data">
                        -
                      </td>
                      <td style={{ ...td, color: COLORS.ink4 }} title="Needs platform data">
                        -
                      </td>
                      <td style={{ ...td, color: pace?.pace == null ? COLORS.ink4 : pace.pace >= 0.9 ? COLORS.ok : pace.pace >= 0.8 ? COLORS.warn : COLORS.err }}>
                        {pace?.pace == null ? "-" : pace.pace >= 0.95 && pace.pace <= 1.05 ? "On pace" : gap !== null ? `${gap > 0 ? "+" : "−"}${Math.abs(gap)} pts` : pace.pace.toFixed(2)}
                      </td>
                      <td style={{ ...td, color: alerts.length ? COLORS.err : COLORS.ink4 }} title={alerts.join(", ")}>
                        {alerts[0] ?? ""}
                        {alerts.length > 1 ? ` +${alerts.length - 1}` : ""}
                      </td>
                      <td style={td} title={(r.p.next_action ?? r.c.next_action)?.title}>
                        {(r.p.next_action ?? r.c.next_action)?.title ?? "-"}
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
        Billed figures from the revenue sheet (this year). Program health = account relationship 40%, program usage 40%, account satisfaction 20%; account health when no platform program is linked. Pace and alerts are account level. Active 30d and completion wait for the platform.
      </p>
    </div>
  );
}
