"use client";

import { useState } from "react";
import { COLORS } from "@/app/clients/_components/theme";
import { useToast } from "@/components/ui/toast";
import type { AdoptionProgram, ClientAdoption } from "@/lib/clients/adoption-types";
import type { ClientRow } from "@/lib/clients/types";
import { linkPlatformProgram } from "../../adoption-client";
import { Card, Tag } from "../../ui";
import { FIRST, Head, LAST, TD, TH, fmtN, fmtP, programNotJudged, rate, startColor } from "./shared";

// Programmes plateforme du compte : ceux où il reste le plus d'inscrits à
// démarrer d'abord, cinq au plus tant qu'on ne déplie pas. Les programmes sans
// activité (pas lancés, archivés, sans inscrit) sont repliés.

const SHOWN = 5;
const MONTH = new Intl.DateTimeFormat("en-US", { month: "short", year: "numeric", timeZone: "UTC" });

export const isActiveProgram = (p: AdoptionProgram) => p.launched && !p.is_archived && (p.usage?.enrolled ?? 0) > 0;
export const programName = (p: AdoptionProgram) => p.name?.trim() || `Program #${p.program_id}`;
const leftToStart = (p: AdoptionProgram) => Math.max(0, (p.usage?.enrolled ?? 0) - (p.usage?.started ?? 0));
export const byLeftToStart = (a: AdoptionProgram, b: AdoptionProgram) => leftToStart(b) - leftToStart(a) || (b.usage?.enrolled ?? 0) - (a.usage?.enrolled ?? 0);

function ScopeCell({ client, p, isAdmin, onChanged }: { client: ClientRow; p: AdoptionProgram; isAdmin: boolean; onChanged: () => void }) {
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  if (!isAdmin) {
    if (p.orphan_link) return <Tag tone="warn">Program removed</Tag>;
    return <span style={{ color: p.client_program_name ? COLORS.ink1 : COLORS.ink2 }}>{p.client_program_name ?? "Not linked"}</span>;
  }
  return (
    <select
      aria-label={`Program scope for ${programName(p)}`}
      value={p.orphan_link ? "__orphan" : p.client_program_id ?? ""}
      disabled={busy}
      onChange={async (e) => {
        const v = e.target.value;
        if (v === "__orphan") return;
        setBusy(true);
        try {
          await linkPlatformProgram(client.id, p.program_id, v || null);
          onChanged();
        } catch (err) {
          toast(err instanceof Error ? err.message : "Could not save", "error");
        } finally {
          setBusy(false);
        }
      }}
      style={{ font: "inherit", fontSize: 12.5, height: 28, padding: "0 6px", border: `1px solid ${COLORS.lineStrong}`, borderRadius: 8, background: COLORS.bgCard, color: p.client_program_id ? COLORS.ink0 : COLORS.ink2, maxWidth: 200 }}
    >
      <option value="">Not linked</option>
      {p.orphan_link && <option value="__orphan">Program removed</option>}
      {(client.programs ?? []).map((cp) => (
        <option key={cp.id} value={cp.id}>
          {cp.name}
        </option>
      ))}
    </select>
  );
}

export function ProgramsCard({ client, adoption, isAdmin, onChanged }: { client: ClientRow; adoption: ClientAdoption; isAdmin: boolean; onChanged: () => void }) {
  const [all, setAll] = useState(false);
  const [idle, setIdle] = useState(false);
  const active = adoption.programs.filter(isActiveProgram).sort(byLeftToStart);
  const inactive = adoption.programs.filter((p) => !isActiveProgram(p));
  const rows = [...(all ? active : active.slice(0, SHOWN)), ...(idle ? inactive : [])];
  const link = (label: string, onClick: () => void) => (
    <button type="button" className="ch-link" style={{ fontSize: 13 }} onClick={onClick}>
      {label}
    </button>
  );
  return (
    <Card padding="16px 20px 14px">
      <Head title="Programs" note={active.length > 1 ? "All time, most users left to start first" : "All time"} style={{ marginBottom: 6 }} />
      {adoption.programs.length === 0 ? (
        <div style={{ fontSize: 13, color: COLORS.ink2 }}>Not collected yet: the list is read every Monday, or with Refresh usage.</div>
      ) : (
        <>
          {rows.length > 0 && (
            <div style={{ overflowX: "auto" }}>
              <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 720 }}>
                <thead>
                  <tr>
                    <th scope="col" style={{ ...TH, ...FIRST }}>
                      Program
                    </th>
                    <th scope="col" style={TH}>Enrolled</th>
                    <th scope="col" style={TH}>Started</th>
                    <th scope="col" style={TH}>Left to start</th>
                    <th scope="col" style={TH}>Sessions per user</th>
                    <th scope="col" style={{ ...TH, ...LAST }}>Program scope</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((p) => {
                    const u = isActiveProgram(p) ? p.usage : null;
                    return (
                      <tr key={p.program_id} style={{ opacity: u ? 1 : 0.65 }}>
                        <th scope="row" style={{ ...TD, ...FIRST, fontWeight: 600 }}>
                          {programName(p)}{" "}
                          <span style={{ fontWeight: 400, color: COLORS.ink2 }}>
                            {[
                              p.start_date ? MONTH.format(new Date(p.start_date)) : null,
                              p.coaching_type !== adoption.primary_type ? (p.coaching_type === "ai" ? "AI" : "Human") : null,
                              p.is_archived ? "archived" : !p.launched ? "not launched" : !u ? "nobody enrolled" : null,
                            ]
                              .filter(Boolean)
                              .join(", ")}
                          </span>
                        </th>
                        <td style={TD}>{u ? fmtN(u.enrolled) : "-"}</td>
                        <td style={TD}>{u ? `${fmtN(u.started)} (${fmtP(rate(u.started, u.enrolled))})` : "-"}</td>
                        <td style={{ ...TD, fontWeight: 700, color: startColor(u, programNotJudged(p, adoption)) }}>{u ? fmtN(leftToStart(p)) : "-"}</td>
                        <td style={TD}>{u?.avg_sessions_per_started?.toFixed(1) ?? "-"}</td>
                        <td style={{ ...TD, ...LAST }}>
                          <ScopeCell client={client} p={p} isAdmin={isAdmin} onChanged={onChanged} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {active.length === 0 && !idle && <div style={{ fontSize: 13, color: COLORS.ink2, marginTop: 4 }}>No program with enrolled users.</div>}
          {(active.length > SHOWN || inactive.length > 0) && (
            <div style={{ display: "flex", gap: 20, flexWrap: "wrap", borderTop: rows.length ? `1px solid ${COLORS.line}` : 0, paddingTop: 11 }}>
              {active.length > SHOWN && link(all ? "Show fewer programs" : `Show all ${active.length} programs`, () => setAll(!all))}
              {inactive.length > 0 && link(idle ? "Hide inactive programs" : `Show ${inactive.length} inactive program${inactive.length === 1 ? "" : "s"}`, () => setIdle(!idle))}
            </div>
          )}
        </>
      )}
    </Card>
  );
}
