// Banc des programmes de la plateforme (lib/clients/platform-programs.ts), sans
// base ni API, sur des comptes fictifs :
//   node --import ./scripts/ts-hooks/register.mjs scripts/test-platform-programs.mts

import assert from "node:assert/strict";
import { NO_PROGRAM_LINK, type AdoptionProgram } from "../lib/clients/adoption-types";
import { accountPrograms, programActions, resolveProgramLinks, scoreProgram } from "../lib/clients/platform-programs";
import { programPriority, weeklyPriorities, type ClientPortfolioItem, type PortfolioPlatformProgram } from "../lib/clients/portfolio";
import type { ClientProgram } from "../lib/clients/types";
import { usageFromRaw } from "../lib/platform/normalize";

const TODAY = "2026-12-21";
let id = 0;

function usage(enrolled: number, started: number, o: { days?: number; sessions?: number; single?: number } = {}) {
  return usageFromRaw({ company_id: 1, total_users: enrolled, users_with_atleast_a_session: started, avg_days_to_first_session: o.days ?? 14, avg_sessions_per_started_user: started ? o.sessions ?? 5 : null, single_session_no_followup: o.single ?? 0 });
}
function platform(name: string | null, u = usage(20, 16), o: Partial<AdoptionProgram> = {}): AdoptionProgram {
  return { program_id: ++id, company_id: 1, name, coaching_type: "human", launched: true, is_archived: false, start_date: "2026-01-10", client_program_id: null, client_program_name: null, orphan_link: false, usage: u, fetched_at: null, ...o };
}
function heard(name: string, status = "live", type = "humain", aliases: string[] = []): ClientProgram {
  const f = (value: unknown) => ({ value }) as never;
  return { id: `c-${name}`, name, aliases, created_by: "ai", created_at: "", fields: { status: f(status), coaching_type: f(type) } };
}
const links = (p: AdoptionProgram[], c: ClientProgram[]) => resolveProgramLinks(p, c, "Acme Group").map((x) => x.client_program_name);

const tests: Record<string, () => void> = {
  "name and alias": () => {
    assert.deepEqual(links([platform("Executive"), platform("Managers")], [heard("Executive Coaching Program"), heard("Manager Coaching Program")]), ["Executive Coaching Program", "Manager Coaching Program"]);
    assert.deepEqual(links([platform("Grow Together 2026"), platform("Other")], [heard("Development", "live", "humain", ["GROW"]), heard("Second")]), ["Development", null]);
  },
  "editions of the same program share the link": () => {
    assert.deepEqual(links([platform("Summit 3 - Coaching 2025"), platform("Summit 3 - Coaching 2024")], [heard("Summit 3"), heard("Summit 4")]), ["Summit 3", "Summit 3"]);
  },
  "doubt means no link": () => {
    assert.deepEqual(links([platform("Coaching H1 2026")], [heard("Grow", "live", "humain", ["Coaching H1 2026 Grow"]), heard("Lead", "live", "humain", ["Coaching H1 2026 Lead"])]), [null]);
    assert.deepEqual(links([platform("Classic"), platform("Flash")], [heard("On demand coaching for country leaders, Flash or Classic format")]), [null, null]);
  },
  "human and AI never match": () => {
    assert.deepEqual(links([platform("Feedback", usage(20, 10), { coaching_type: "ai" }), platform("Other")], [heard("Feedback", "live", "humain"), heard("Second")]), [null, null]);
  },
  "default: only when it is the last one": () => {
    assert.deepEqual(links([platform("default"), platform("Leadership")], [heard("Leadership"), heard("Manager track")]), ["Manager track", "Leadership"]);
    assert.deepEqual(links([platform("default"), platform("Coaching 2026")], [heard("Pilot")]), [null, null]);
    assert.deepEqual(links([platform("default")], [heard("Wave 1"), heard("Wave 2", "not_started")]), ["Wave 1"]);
  },
  "manual choice kept": () => {
    assert.equal(NO_PROGRAM_LINK, "none");
    assert.deepEqual(links([platform("Executive", undefined, { link_method: "none" })], [heard("Executive")]), [null]);
    assert.deepEqual(links([platform("Executive", undefined, { link_method: "manual", client_program_id: "c-Other", client_program_name: "Other" })], [heard("Executive"), heard("Other")]), ["Other"]);
  },
  "only programs with users, biggest first, default renamed": () => {
    const rows = accountPrograms({
      programs: [platform("Small", usage(6, 5)), platform("default", usage(0, 0)), platform("Draft", usage(9, 9), { launched: false }), platform("Old", usage(9, 9), { is_archived: true }), platform("Big", usage(50, 40))],
      clientPrograms: [],
      companyName: "Acme",
      relationship: 80,
      today: TODAY,
    });
    assert.deepEqual(rows.map((r) => r.name), ["Big", "Small"]);
    assert.deepEqual(accountPrograms({ programs: [platform("default")], clientPrograms: [heard("Manager track")], companyName: "Acme", relationship: 80, today: TODAY }).map((r) => r.name), ["Manager track"]);
  },
  "health: a few very active users do not hide a program nobody opens": () => {
    const s = scoreProgram({ usage: usage(39, 4, { sessions: 6 }), type: "ai", start_date: "2026-10-01", today: TODAY, relationship: 89 });
    assert.equal(s.usage, 13);
    assert.equal(s.health, 51);
    assert.equal(s.retention, null);
  },
  "health: full measures": () => {
    const s = scoreProgram({ usage: usage(20, 16, { days: 14, sessions: 4.8, single: 0 }), type: "human", start_date: "2026-01-10", today: TODAY, relationship: 60 });
    assert.deepEqual([s.activation, s.retention, s.usage, s.health], [100, 100, 100, 80]);
    // Flash à 3 sessions prévues : 2,4 sessions suffisent.
    assert.equal(scoreProgram({ usage: usage(20, 16, { sessions: 2.4 }), type: "human", start_date: null, today: TODAY, relationship: null, planned_sessions: 3 }).retention, 100);
  },
  "health: stops after one session do not count for AI": () => {
    const s = scoreProgram({ usage: usage(100, 90, { sessions: 2, single: 0 }), type: "ai", start_date: "2026-01-10", today: TODAY, relationship: 80 });
    assert.equal(s.retention, 50);
    assert.ok(!s.measures.some((m) => m.label.startsWith("Stopped")));
  },
  "health: not scored, with the reason": () => {
    const at = (u: ReturnType<typeof usage>, start: string) => scoreProgram({ usage: u, type: "human", start_date: start, today: TODAY, relationship: 80 });
    assert.equal(at(usage(4, 4), "2026-01-01").reason, "Fewer than 5 users");
    assert.equal(at(usage(8, 1), "2026-11-26").reason, "Too early, launched Nov 26");
    assert.equal(at(usage(8, 1), "2026-11-26").health, null);
  },
  "next step: only when it is about this program": () => {
    const c = "c-Umbrella";
    const a = platform("Feedback", undefined, { client_program_id: c });
    const b = platform("Culture", undefined, { client_program_id: c });
    const alone = platform("Sales", undefined, { client_program_id: "c-Sales" });
    const actions = [{ title: "Renew the contract", program_id: c }, { title: "Send the Feedback report", program_id: c }, { title: "Book the kickoff", program_id: "c-Sales" }, { title: "Call the sponsor", program_id: null }];
    const titles = (p: AdoptionProgram) => programActions(p, [a, b, alone], actions, "Acme").map((x) => x.title);
    assert.deepEqual(titles(a), ["Send the Feedback report"]);
    assert.deepEqual(titles(b), []);
    assert.deepEqual(titles(alone), ["Book the kickoff"]);
  },
  "priority: risk counted once, unconfirmed accounts left out": () => {
    const prog = (risk: "at_risk" | "watch" | null) => ({ id: ++id, name: "P", enrolled: 10, started: 8, score: { health: 80 }, risk, next_action: null }) as unknown as PortfolioPlatformProgram;
    const account = (name: string, base: number, risk: number, programs: PortfolioPlatformProgram[], status = "done") =>
      ({ id: name, company_name: name, enrichment_status: status, platform_programs: programs, renewal_days: null, priority: { score: base + risk, parts: { program_risk: risk } } }) as unknown as ClientPortfolioItem;
    const score = (risk: "at_risk" | "watch" | null, accountRisk: number) => programPriority(prog(risk), account("Acme", 50, accountRisk, [])).score;
    assert.deepEqual([score("at_risk", 20), score("watch", 20), score(null, 20)], [75, 70, 70]);
    assert.deepEqual([score("at_risk", 0), score("watch", 0), score(null, 0)], [75, 60, 50]);
    const list = [account("Acme", 40, 20, [prog("watch"), prog("at_risk")]), account("Umbrella", 50, 0, []), account("Globex", 90, 0, [prog(null)], "awaiting_meetings")];
    assert.deepEqual(weeklyPriorities(list, 6).map((r) => [r.c.company_name, r.p?.risk ?? null, r.priority]), [["Acme", "at_risk", 65], ["Umbrella", null, 50]]);
    // Un programme sans raison propre n'est pas nommé ; celui à risque dans les échanges l'est.
    const heardOnly = { ...account("Initech", 50, 20, [prog(null)]), programs: [{ name: "Wave 2", risk: "at_risk", status: "live" }] } as unknown as ClientPortfolioItem;
    const [row] = weeklyPriorities([heardOnly], 6);
    assert.deepEqual([row.p, row.priority, row.why], [null, 70, ["Program at risk: Wave 2"]]);
  },
};

let failed = 0;
for (const [name, run] of Object.entries(tests)) {
  try {
    run();
    console.log(`ok    ${name}`);
  } catch (e) {
    failed++;
    console.log(`FAIL  ${name}\n${e instanceof Error ? e.message : e}`);
  }
}
if (failed) process.exit(1);
console.log(`\n${Object.keys(tests).length} checks passed`);
