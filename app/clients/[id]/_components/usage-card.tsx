"use client";

import { useState } from "react";
import { ArrowRight } from "lucide-react";
import { COLORS } from "@/app/clients/_components/theme";
import type { ClientAdoption } from "@/lib/clients/adoption-types";
import { DEFAULT_PERIOD, PERIODS, fmtYmd, windowLabel, type PeriodKey } from "@/lib/platform/windows";
import { InfoTip } from "./info-tip";
import { UsageTip, scoreColor } from "./score-explain";
import { Card, CardHeader } from "./ui";
import { billingMode, billingUnit } from "@/lib/platform/billing";

// Carte Usage de Key insights (maquette "Validated v2") : l'essentiel de
// l'usage plateforme sur la période choisie, la consommation du contrat, et le
// lien vers l'onglet Usage pour le détail.

const nf = new Intl.NumberFormat("en-US");
const pct = (part: number | null | undefined, whole: number | null | undefined) => (part == null || !whole ? null : Math.round((part / whole) * 100));

function Cell({ label, value, sub }: { label: string; value: React.ReactNode; sub?: React.ReactNode }) {
  return (
    <div style={{ minWidth: 0 }}>
      <div style={{ fontSize: 11.5, color: COLORS.ink3 }}>{label}</div>
      <div style={{ fontSize: 18, fontWeight: 700, color: COLORS.ink0, fontVariantNumeric: "tabular-nums", marginTop: 2 }}>{value}</div>
      {sub && <div style={{ fontSize: 11.5, color: COLORS.ink3, marginTop: 1 }}>{sub}</div>}
    </div>
  );
}

export function UsageCard({ adoption, onOpen }: { adoption: ClientAdoption; onOpen: () => void }) {
  const [period, setPeriod] = useState<PeriodKey>(DEFAULT_PERIOD);
  const pt = adoption.primary_type;
  const w = adoption.usage[pt]?.[period] ?? null;
  const u = w?.usage ?? null;
  const r = adoption.ratings[period]?.ratings?.[pt === "human" ? "session" : "ai"] ?? null;
  const c = adoption.consumption;
  const used = c?.used_pct ?? null;
  const elapsed = c?.elapsed_pct ?? null;

  return (
    <Card>
      <CardHeader
        title={
          <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
            Usage
            <span style={{ fontSize: 15, fontWeight: 800, color: scoreColor(adoption.usage_score), fontVariantNumeric: "tabular-nums" }}>{adoption.usage_score ?? "-"}</span>
            <InfoTip label="How the usage score is computed">
              <UsageTip adoption={adoption} />
            </InfoTip>
          </span>
        }
        right={
          <select
            aria-label="Period"
            value={period}
            onChange={(e) => setPeriod(e.target.value as PeriodKey)}
            style={{ font: "inherit", fontSize: 12, padding: "4px 8px", border: `1px solid ${COLORS.lineStrong}`, borderRadius: 8, background: COLORS.bgCard }}
          >
            {PERIODS.map((p) => (
              <option key={p.key} value={p.key}>
                {p.label}
              </option>
            ))}
          </select>
        }
      />
      {u ? (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 14 }}>
          <Cell label={period === "all" ? "Enrolled" : "Enrolled in the period"} value={nf.format(u.enrolled)} />
          <Cell label="Started" value={`${pct(u.started, u.enrolled) ?? "-"}%`} sub={`${nf.format(u.started)} users`} />
          <Cell label={pt === "human" ? "Session rating" : "AI rating"} value={r?.avg != null ? `${r.avg.toFixed(1)} / 5` : "-"} sub={r?.count ? `${nf.format(r.count)} ratings` : "No rating"} />
          <Cell label="Sessions per started user" value={u.avg_sessions_per_started?.toFixed(1) ?? "-"} />
        </div>
      ) : (
        <div style={{ fontSize: 13, color: COLORS.ink3 }}>{period === "contract" ? "No contract start date for this period." : "Not collected yet for this period."}</div>
      )}
      {used !== null && pt === "human" && (
        <div style={{ marginTop: 14 }}>
          <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12 }}>
            <span style={{ color: COLORS.ink1 }}>{billingUnit(billingMode(c?.subscription_method), true)} used {Math.round(used)}%</span>
            {elapsed !== null && <span style={{ color: COLORS.ink3 }}>Contract elapsed {Math.round(elapsed)}%</span>}
          </div>
          <div style={{ position: "relative", height: 8, background: COLORS.sand, borderRadius: 99, marginTop: 5 }}>
            <div style={{ width: `${Math.min(100, used)}%`, height: 8, background: c?.pace == null ? COLORS.ink3 : c.pace >= 0.9 ? COLORS.ok : c.pace >= 0.8 ? COLORS.warn : COLORS.err, borderRadius: 99 }} />
            {elapsed !== null && <div style={{ position: "absolute", left: `${Math.min(100, elapsed)}%`, top: -3, width: 2, height: 14, background: COLORS.ink0 }} />}
          </div>
          {c?.pace != null && (
            <div style={{ fontSize: 12, fontWeight: 600, marginTop: 5, color: c.pace >= 0.9 ? COLORS.ok : c.pace >= 0.8 ? COLORS.warn : COLORS.err }}>
              {c.pace >= 1.1 ? "Ahead of pace" : c.pace >= 0.9 ? "On pace" : "Behind pace"} ({c.pace.toFixed(2)}) · current contract
            </div>
          )}
        </div>
      )}
      <div style={{ fontSize: 11.5, color: COLORS.ink3, marginTop: 12, lineHeight: 1.45 }}>
        {w ? windowLabel(w.window, adoption.today) : ""}
        {adoption.freshness.nightly_at ? ` · platform data of ${fmtYmd(adoption.freshness.nightly_at.slice(0, 10), adoption.today)}` : ""}. Credits are current, whatever the period.
      </div>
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
