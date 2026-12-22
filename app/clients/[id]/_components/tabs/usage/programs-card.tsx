"use client";

import { useState } from "react";
import { COLORS } from "@/app/clients/_components/theme";
import type { AdoptionProgram, ClientAdoption } from "@/lib/clients/adoption-types";
import { isActiveProgram, type ScoredProgram } from "@/lib/clients/platform-programs";
import type { ClientRow } from "@/lib/clients/types";
import { ProgramLinkSelect } from "../../program-link-select";
import { scoreColor } from "../../score-explain";
import { Card } from "../../ui";
import { FIRST, Head, LAST, TD, TH, completedOf, fmtN, fmtP, programNotJudged, rate, startColor } from "./shared";

// Programmes plateforme du compte : ceux où il reste le plus d'inscrits à
// démarrer d'abord, cinq au plus tant qu'on ne déplie pas. Les programmes sans
// activité (pas lancés, archivés, sans inscrit) sont repliés. Cliquer un nom
// filtre l'onglet sur ce programme.

const SHOWN = 5;
const MONTH = new Intl.DateTimeFormat("en-US", { month: "short", year: "numeric", timeZone: "UTC" });

const leftToStart = (p: AdoptionProgram) => Math.max(0, (p.usage?.enrolled ?? 0) - (p.usage?.started ?? 0));
export const byLeftToStart = (a: AdoptionProgram, b: AdoptionProgram) => leftToStart(b) - leftToStart(a) || (b.usage?.enrolled ?? 0) - (a.usage?.enrolled ?? 0);

export function ProgramsCard({ client, adoption, programs, isAdmin, onChanged, onPick }: { client: ClientRow; adoption: ClientAdoption; programs: ScoredProgram[]; isAdmin: boolean; onChanged: () => void; onPick: ((id: number) => void) | null }) {
  const [all, setAll] = useState(false);
  const [idle, setIdle] = useState(false);
  const active = [...programs].sort((a, b) => byLeftToStart(a.p, b.p));
  const inactive = adoption.programs.filter((p) => !isActiveProgram(p)).map((p) => ({ p, name: p.name?.trim() || `Program #${p.program_id}`, score: null }));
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
              <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 840 }}>
                <thead>
                  <tr>
                    <th scope="col" style={{ ...TH, ...FIRST }}>
                      Program
                    </th>
                    <th scope="col" style={TH} title="50% relationship of the account, 50% usage of the program">Health</th>
                    <th scope="col" style={TH}>Enrolled</th>
                    <th scope="col" style={TH}>Started</th>
                    <th scope="col" style={TH}>Left to start</th>
                    <th scope="col" style={TH}>Sessions per user</th>
                    <th scope="col" style={TH} title="Users whose coaching is completed on the platform (status Completed), out of the users it gives a status to. Human programs only.">Completed</th>
                    <th scope="col" style={{ ...TH, ...LAST }} title="Program of Knowledge, Program scope that this one matches">In the conversations</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map(({ p, name, score }) => {
                    const u = score ? p.usage : null;
                    const done = completedOf(u);
                    return (
                      <tr key={p.program_id} style={{ opacity: u ? 1 : 0.65 }}>
                        <th scope="row" style={{ ...TD, ...FIRST, fontWeight: 600 }}>
                          {u && onPick ? (
                            <button type="button" className="ch-link" style={{ fontSize: 13, fontWeight: 600, textAlign: "left" }} onClick={() => onPick(p.program_id)}>
                              {name}
                            </button>
                          ) : (
                            name
                          )}{" "}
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
                        <td style={{ ...TD, fontWeight: 700, color: scoreColor(score?.health ?? null) }} title={score?.reason ?? undefined}>{score?.health ?? "-"}</td>
                        <td style={TD}>{u ? fmtN(u.enrolled) : "-"}</td>
                        <td style={TD}>{u ? `${fmtN(u.started)} (${fmtP(rate(u.started, u.enrolled))})` : "-"}</td>
                        <td style={{ ...TD, fontWeight: 700, color: startColor(u, programNotJudged(p, adoption)) }}>{u ? fmtN(leftToStart(p)) : "-"}</td>
                        <td style={TD}>{u?.avg_sessions_per_started?.toFixed(1) ?? "-"}</td>
                        <td style={TD} title={done ? `${fmtN(done.ongoing)} ongoing, ${fmtN(done.paused)} paused` : undefined}>{done ? `${fmtN(done.completed)} (${fmtP(rate(done.completed, done.of))})` : "-"}</td>
                        <td style={{ ...TD, ...LAST }}>{u ? <ProgramLinkSelect clientId={client.id} p={p} programs={client.programs} isAdmin={isAdmin} onChanged={onChanged} /> : "-"}</td>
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
