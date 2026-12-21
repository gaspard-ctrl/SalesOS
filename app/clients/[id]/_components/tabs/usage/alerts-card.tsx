"use client";

import { useState } from "react";
import { COLORS } from "@/app/clients/_components/theme";
import { Modal } from "@/components/ui/modal";
import { useToast } from "@/components/ui/toast";
import { SEVERITY_LABEL, SNOOZE_OPTIONS, bySeverity, isSnoozed, type AlertSeverity, type ClientAlertRow, type Criterion } from "@/lib/clients/adoption-types";
import { fmtYmd } from "@/lib/platform/windows";
import { snoozeAlert } from "../../adoption-client";
import { Card, Tag, type TagTone } from "../../ui";
import { FIRST, Head, LAST, TD, TH } from "./shared";

// Alertes de l'onglet Usage : seulement les critères déclenchés, les plus
// graves d'abord, avec le fait chiffré, quoi faire et la mise en pause. "See
// all checks" liste toutes les vérifications, déclenchées ou non, avec leurs
// seuils (remarque de Juliette).

const TONE: Record<AlertSeverity, TagTone> = { high: "err", warn: "warn", info: "info" };

function SnoozeSelect({ alert, clientId, label, onChanged }: { alert: ClientAlertRow; clientId: string; label: string; onChanged: () => void }) {
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const snoozed = isSnoozed(alert);
  return (
    <select
      aria-label={`Snooze: ${label}`}
      value=""
      disabled={busy}
      onChange={async (e) => {
        if (e.target.value === "") return;
        const days = Number(e.target.value);
        setBusy(true);
        try {
          await snoozeAlert(clientId, alert.id, days);
          toast(days ? `Snoozed for ${SNOOZE_OPTIONS.find((o) => o.days === days)?.label}` : "Alert back on", "success");
          onChanged();
        } catch (err) {
          toast(err instanceof Error ? err.message : "Could not snooze", "error");
        } finally {
          setBusy(false);
        }
      }}
      style={{ font: "inherit", fontSize: 12.5, fontWeight: 500, color: COLORS.ink1, height: 32, padding: "0 8px", border: `1px solid ${COLORS.lineStrong}`, borderRadius: 9, background: COLORS.bgCard, cursor: "pointer" }}
    >
      <option value="">{snoozed ? `Until ${fmtYmd(alert.snoozed_until?.slice(0, 10))}` : "Snooze"}</option>
      {SNOOZE_OPTIONS.map((o) => (
        <option key={o.days} value={o.days}>
          {o.label}
        </option>
      ))}
      {snoozed && <option value="0">Resume now</option>}
    </select>
  );
}

function AllChecksModal({ criteria, clientName, onClose }: { criteria: Criterion[]; clientName: string; onClose: () => void }) {
  const rank = (c: Criterion) => (c.status === "triggered" ? 0 : c.status === "ok" ? 1 : 2);
  const rows = [...criteria].sort((a, b) => rank(a) - rank(b) || (a.status === "triggered" ? bySeverity(a, b) : 0));
  return (
    <Modal open onClose={onClose} title={`All checks on ${clientName}`} width={960}>
      <div style={{ overflowX: "auto" }}>
        <table style={{ width: "100%", minWidth: 760, borderCollapse: "collapse" }}>
          <thead>
            <tr>
              {["Check", "Today", "To handle", "To watch", "Result"].map((h, i) => (
                <th key={h} scope="col" style={{ ...TH, textAlign: "left", ...(i === 0 ? { paddingLeft: 0 } : {}), ...(i === 4 ? LAST : {}) }}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((c) => {
              const cell: React.CSSProperties = { ...TD, textAlign: "left", whiteSpace: "normal", verticalAlign: "top" };
              return (
                <tr key={c.kind}>
                  <th scope="row" style={{ ...cell, ...FIRST, fontWeight: 600, whiteSpace: "nowrap" }}>
                    {c.check ?? c.label}
                  </th>
                  <td style={cell}>{c.today ?? c.detail ?? "-"}</td>
                  <td style={{ ...cell, color: COLORS.ink1 }}>{c.high_text ?? "-"}</td>
                  <td style={{ ...cell, color: COLORS.ink1 }}>{c.warn_text ?? "-"}</td>
                  <td style={{ ...cell, ...LAST, whiteSpace: "nowrap" }}>
                    {c.status === "triggered" ? <Tag tone={TONE[c.severity]}>{SEVERITY_LABEL[c.severity]}</Tag> : <span style={{ color: c.status === "ok" ? COLORS.ink0 : COLORS.ink2 }}>{c.status === "ok" ? "Fine" : "Not checked"}</span>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p style={{ margin: "14px 0 0", fontSize: 12.5, color: COLORS.ink2, lineHeight: 1.5 }}>Recent activity, last session and credit expiry will join this list when the platform sends them.</p>
    </Modal>
  );
}

export function AlertsCard({ criteria, alerts, clientId, clientName, onChanged }: { criteria: Criterion[]; alerts: ClientAlertRow[]; clientId: string; clientName: string; onChanged: () => void }) {
  const [checksOpen, setChecksOpen] = useState(false);
  const checks = criteria.filter((c) => c.status !== "needs_data");
  const rowOf = new Map(alerts.map((a) => [a.kind, a]));
  const paused = (c: Criterion) => {
    const a = rowOf.get(c.kind);
    return !!a && isSnoozed(a);
  };
  const on = checks.filter((c) => c.status === "triggered").sort((a, b) => Number(paused(a)) - Number(paused(b)) || bySeverity(a, b));
  const live = on.filter((c) => !paused(c)).length;
  return (
    <Card padding="16px 20px 8px">
      <Head
        title={live ? `Alerts (${live})` : "No alerts"}
        note={live ? null : on.length ? "The alerts below are snoozed." : "All the checks that could run are fine."}
        right={
          <button type="button" className="ch-link" style={{ fontSize: 13 }} onClick={() => setChecksOpen(true)}>
            See all checks
          </button>
        }
        style={{ marginBottom: 10 }}
      />
      {on.map((c) => {
        const alert = rowOf.get(c.kind);
        const off = paused(c);
        return (
          <div key={c.kind} style={{ display: "flex", alignItems: "center", gap: "8px 20px", flexWrap: "wrap", borderTop: `1px solid ${COLORS.line}`, padding: "12px 0", opacity: off ? 0.6 : 1 }}>
            <span style={{ flex: "0 0 92px" }}>
              <Tag tone={off ? "neutral" : TONE[c.severity]}>{off ? "Snoozed" : SEVERITY_LABEL[c.severity]}</Tag>
            </span>
            <div style={{ flex: "2 1 320px", minWidth: 0 }}>
              <div style={{ fontSize: 14, fontWeight: 600, color: COLORS.ink0 }}>{c.label}</div>
              {c.detail && <div style={{ fontSize: 13, color: COLORS.ink1, lineHeight: 1.45 }}>{c.detail}</div>}
            </div>
            <div style={{ flex: "1.4 1 240px", minWidth: 0, fontSize: 13, color: COLORS.ink1, lineHeight: 1.45 }}>{c.advice}</div>
            {alert && <SnoozeSelect alert={alert} clientId={clientId} label={c.label} onChanged={onChanged} />}
          </div>
        );
      })}
      {checksOpen && <AllChecksModal criteria={checks} clientName={clientName} onClose={() => setChecksOpen(false)} />}
    </Card>
  );
}
