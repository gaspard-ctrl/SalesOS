// Banc des alertes d'usage (lib/clients/adoption.ts, ALERT_RULES). N'écrit RIEN
// et n'appelle jamais l'API plateforme.
//   1. cas limites de chaque seuil, sur des données fabriquées ;
//   2. rejeu des comptes reliés depuis les snapshots stockés : alertes
//      déclenchées, et scores comparés à ceux en base (ils ne doivent pas bouger).
//
// Usage : npx --yes tsx --env-file=.env.local scripts/test-usage-alerts.mts [--bounds] [--potential]

import { computeAdoption, relationOf, type AdoptionInput, type SnapshotRow } from "@/lib/clients/adoption";
import { bySeverity, type AdoptionHubspot, type ClientAdoption, type Criterion, type Potential } from "@/lib/clients/adoption-types";
import type { HealthTone, RelationshipRead } from "@/lib/clients/types";

const today = "2026-12-21";
let failed = 0;
function check(name: string, got: unknown, want: unknown) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : ` : ${JSON.stringify(got)} au lieu de ${JSON.stringify(want)}`}`);
}

type Kpi = Record<string, unknown>;
const kpi = (window_key: SnapshotRow["window_key"], payload: Kpi, type: "human" | "ai" = "human"): SnapshotRow => ({
  snapshot_date: today, source: "kpi", company_id: 1, program_id: 0, coaching_type: type, window_key,
  window_start: window_key === "cohort_mature" ? "2026-08-23" : null, window_end: window_key === "cohort_mature" ? "2026-11-20" : null,
  payload: { company_id: 1, ...payload }, fetched_at: `${today}T03:00:00Z`,
});
const rating = (window_key: SnapshotRow["window_key"], payload: Kpi): SnapshotRow => ({
  snapshot_date: today, source: "ratings", company_id: 1, program_id: 0, coaching_type: "all", window_key, window_start: null, window_end: null, payload, fetched_at: `${today}T03:00:00Z`,
});
function run(latest: SnapshotRow[], over: Partial<AdoptionInput> = {}): ClientAdoption {
  return computeAdoption({
    today, latest, past: [], programs: [], programLinks: [], clientPrograms: [], closedwonAt: "2026-01-01", phase: "running", hubspot: null,
    companies: [{ company_id: 1, name: "Test", has_human: true, has_ai: false, missing_runs: 0 }], ...over,
  });
}
const level = (a: ClientAdoption, kind: string) => {
  const c = a.criteria.find((x) => x.kind === kind);
  return !c ? "absent" : c.status === "triggered" ? c.severity : c.status;
};
const cohort = (enrolled: number, started: number, days = 20) => [
  kpi("all", { total_users: enrolled, users_with_atleast_a_session: started }),
  kpi("d30", { total_users: 0, users_with_atleast_a_session: 0 }),
  kpi("cohort_mature", { total_users: enrolled, users_with_atleast_a_session: started, avg_days_to_first_session: days }),
];

check("activation 39 % = high", level(run(cohort(100, 39)), "low_activation"), "high");
check("activation 40 % = warn", level(run(cohort(100, 40)), "low_activation"), "warn");
check("activation 59 % = warn", level(run(cohort(100, 59)), "low_activation"), "warn");
check("activation 60 % = ok", level(run(cohort(100, 60)), "low_activation"), "ok");
check("repli sur les inscrits > 30 j (4 récents, 5 anciens)", level(run([kpi("all", { total_users: 9, users_with_atleast_a_session: 1 }), kpi("d30", { total_users: 4, users_with_atleast_a_session: 0 })]), "low_activation"), "high");
check("moins de 5 inscrits anciens = non vérifié", level(run([kpi("all", { total_users: 9, users_with_atleast_a_session: 1 }), kpi("d30", { total_users: 5, users_with_atleast_a_session: 0 })]), "low_activation"), "skipped");
check("slow start 45 j = ok", level(run(cohort(100, 90, 45)), "slow_start"), "ok");
check("slow start 46 j = warn", level(run(cohort(100, 90, 46)), "slow_start"), "warn");
check("slow start muet si activation alerte", level(run(cohort(100, 30, 60)), "slow_start"), "skipped");

const credits = (used: number, start: string, end: string) =>
  run([kpi("all", { total_users: 20, users_with_atleast_a_session: 20, credits_total: 100, credits_used: used, credits_remaining: 100 - used })], {
    hubspot: { contract_start: start, contract_end: end, employees: null, fetched_at: today },
  });
// Contrat de 200 jours, écoulé à 50 %.
const half: [string, string] = ["2026-09-12", "2027-03-31"];
check("rythme 0,48 = high", level(credits(24, ...half), "under_consumption"), "high");
check("rythme 0,5 = warn", level(credits(25, ...half), "under_consumption"), "warn");
check("rythme 0,8 = ok", level(credits(40, ...half), "under_consumption"), "ok");
check("contrat écoulé < 25 % = non vérifié", level(credits(1, "2026-12-01", "2027-12-01"), "under_consumption"), "skipped");
check("crédits 90 % = info", level(credits(90, ...half), "upsell_signal"), "info");
check("crédits 90 % en fin de contrat = ok", level(credits(90, "2026-01-01", "2026-12-31"), "upsell_signal"), "ok");
check("projection 112 % = info", level(credits(56, ...half), "upsell_signal"), "info");
check("projection 104 % = ok", level(credits(52, ...half), "upsell_signal"), "ok");
check("fin dans 30 j = high", level(credits(50, "2026-02-01", "2027-01-20"), "renewal_soon"), "high");
check("fin dans 31 j = warn", level(credits(50, "2026-02-01", "2027-01-21"), "renewal_soon"), "warn");
check("fin dans 90 j = warn", level(credits(50, "2026-04-01", "2027-03-21"), "renewal_soon"), "warn");
check("fin dans 91 j = ok", level(credits(50, "2026-04-01", "2027-03-22"), "renewal_soon"), "ok");

const rated = (avg: number, count: number, prev = avg, ai = false) =>
  run([
    kpi("all", { total_users: 20, users_with_atleast_a_session: 20 }, ai ? "ai" : "human"),
    rating("d90", ai ? { avg_ai_rating: avg, ai_rating_count: count } : { avg_session_rating: avg, session_rating_count: count }),
    rating("d90_prev", ai ? { avg_ai_rating: prev, ai_rating_count: count } : { avg_session_rating: prev, session_rating_count: count }),
  ], ai ? { companies: [{ company_id: 1, name: "Test", has_human: false, has_ai: true, missing_runs: 0 }] } : {});
check("note 4,29 = high", level(rated(4.29, 5), "low_rating"), "high");
check("note 4,59 = warn", level(rated(4.59, 5), "low_rating"), "warn");
check("note 4,6 = ok", level(rated(4.6, 5), "low_rating"), "ok");
check("4 avis = non vérifié", level(rated(3, 4), "low_rating"), "skipped");
check("note AI 4,19 = warn", level(rated(4.19, 5, 4.19, true), "low_rating"), "warn");
check("note AI 3,79 = high", level(rated(3.79, 5, 3.79, true), "low_rating"), "high");
check("baisse de 0,3 = warn", level(rated(4.6, 10, 4.9), "rating_drop"), "warn");
// Potentiel (2026-12-28) : relation 50, usage 30, notes 10, effectif 10.
const sig = (p: Potential, key: string) => {
  const x = p.signals.find((k) => k.key === key);
  return x ? `${x.points ?? "-"}/${x.max}` : "absent";
};
const potSat = (a: ClientAdoption) => a.potential.signals.find((x) => x.key === "satisfaction")?.points ?? null;
check("potentiel : note 4,8 = 10, 4,79 = 6, 4,49 = 0, 9 avis = non mesuré", [potSat(rated(4.8, 10)), potSat(rated(4.79, 10)), potSat(rated(4.49, 10)), potSat(rated(5, 9))], [10, 6, 0, null]);
check("potentiel : note AI 4,5 = 10, 4,19 = 0", [potSat(rated(4.5, 10, 4.5, true)), potSat(rated(4.19, 10, 4.19, true))], [10, 0]);

const big: AdoptionHubspot = { contract_start: null, contract_end: null, employees: 25000, fetched_at: `${today}T03:00:00Z` };
const growth = (before: number, recent: number, extra: Kpi = {}, over: Partial<AdoptionInput> = {}) =>
  run([kpi("all", { total_users: before + recent, users_with_atleast_a_session: before, ...extra }), kpi("d90", { total_users: recent, users_with_atleast_a_session: 0 })], over).potential;
const pack = (total: number, used: number): Kpi => ({ credits_total: total, credits_used: used, credits_remaining: total - used });
check("usage : 90 % des crédits, tous démarrés = 15 + 15 (sessions absentes)", [sig(growth(50, 0, pack(100, 90)), "consumption"), sig(growth(50, 0, pack(100, 90)), "started")], ["15/15", "15/15"]);
check("usage : 45 % des crédits sans dates = la moitié", sig(growth(50, 0, pack(100, 45)), "consumption"), "8/15");
check("usage : 24 % utilisés à mi-contrat = projection 48 %", sig(credits(24, ...half).potential, "consumption"), "8/15");
check("usage : contrat à peine entamé = repli nouveaux inscrits", sig(credits(1, "2026-12-01", "2027-12-01").potential, "consumption"), "-/0");
check("usage : sans crédits, +20 % d'inscrits = tout", sig(growth(50, 10), "new_users"), "15/15");
check("usage : sans crédits, +10 % = la moitié", sig(growth(50, 5), "new_users"), "8/15");
check("usage : 9 crédits sur 9 = repli", sig(growth(50, 0, pack(9, 9)), "new_users"), "0/15");
check("usage : ni crédits ni base = 30 points sur les démarrés", sig(growth(9, 0), "started"), "30/30");
const deep = growth(50, 0, { ...pack(100, 90), avg_sessions_per_started_user: 4.8 });
check("usage : trois mesures = 12 / 12 / 6", ["consumption", "started", "depth"].map((k) => sig(deep, k)), ["12/12", "12/12", "6/6"]);
const fresh = run([kpi("all", { total_users: 20, users_with_atleast_a_session: 1, onboarding_completed: 8 }), kpi("d30", { total_users: 18, users_with_atleast_a_session: 1 })]).potential;
check("usage : tous inscrits depuis moins de 30 jours = onboarding", sig(fresh, "onboarded"), "15/30");
check("usage : aucun inscrit = bloc non mesuré, 12 / 12 / 6 affichés", ["consumption", "started", "depth"].map((k) => sig(run([]).potential, k)), ["-/12", "-/12", "-/6"]);

const read = (levels: Array<number | null>, blocker: "soft" | "hard" | null = null): RelationshipRead => ({
  version: 1, read_at: `${today}T10:00:00Z`, summary: "Test", meetings: ["r1"], emails: [],
  criteria: (["expansion", "openings", "value", "momentum", "means"] as const).map((key, i) => ({ key, level: levels[i], reason: "Test", quote: null, source: null })),
  blocker: blocker ? { level: blocker, reason: "Test", quote: null, source: null } : null,
});
const rel = (r: RelationshipRead | null, tone: HealthTone | null = null) => growth(50, 10, { avg_sessions_per_started_user: 4.8 }, { hubspot: big, relation: { read: r, tone } });
check("relation : 4 partout = 50, 0 partout = 0", [sig(rel(read([4, 4, 4, 4, 4])), "relationship"), sig(rel(read([0, 0, 0, 0, 0])), "relationship")], ["50/50", "0/50"]);
check("relation : 2 partout = 26 (arrondis par critère)", sig(rel(read([2, 2, 2, 2, 2])), "relationship"), "26/50");
check("relation : frein -5 et -15, jamais sous 0", [sig(rel(read([4, 4, 4, 4, 4], "soft")), "relationship"), sig(rel(read([4, 4, 4, 4, 4], "hard")), "relationship"), sig(rel(read([0, 0, 0, 1, 0], "hard")), "relationship")], ["45/50", "35/50", "0/50"]);
check("relation : critère sans preuve = noté sur les autres", sig(rel(read([null, 4, 4, 4, 4])), "relationship"), "50/50");
const tone = (score: number, level?: "explicit" | "hint" | "none"): HealthTone => ({ label: "positive", score, reason: "Test", meetings: [], ...(level ? { expansion: { level, summary: null, quote: null } } : {}) });
check("lecture provisoire : ton 80 = 16, + 30 demandée, + 15 évoquée", (["explicit", "hint", "none"] as const).map((l) => sig(rel(null, tone(80, l)), "relationship")), ["46/50", "31/50", "16/50"]);
check("lecture approfondie prioritaire sur la provisoire", sig(rel(read([0, 0, 0, 0, 0]), tone(80, "explicit")), "relationship"), "0/50");
check("sans lecture de la relation = pas de score", [rel(null).score, rel(null, tone(80)).score], [null, null]);
check("total : 26 + 30 + 10 sur 90 points mesurés = 73", [rel(read([2, 2, 2, 2, 2])).score, rel(read([2, 2, 2, 2, 2])).measured_points], [73, 90]);

// Preuves de la lecture approfondie, décidées en code (settleRead).
const { settleRead } = await import("@/lib/clients/relationship-read");
const src = [{ kind: "meeting" as const, date: null, title: null, url: null, internal: ["julie martin"], text: "00:10 Julie Martin: vous pourriez ouvrir le programme aux managers italiens\n00:20 Anna Rossi: on aimerait l'ouvrir aux managers italiens en mars\n00:30 Anna Rossi: on pourrait peut-être parler aux équipes espagnoles" }];
const lvl = (quote: string, level: number, key = "expansion") => settleRead({ [key]: { quote, level, reason: "Test" } }, src).criteria.find((c) => c.key === key)?.level;
check("preuve : extrait du client = note gardée", lvl("on aimerait l'ouvrir aux managers italiens en mars", 4), 4);
check("preuve : dit par Coachello = refusé", lvl("vous pourriez ouvrir le programme aux managers italiens", 4), null);
check("preuve : extrait inventé = refusé", lvl("nous voulons deux cents licences de plus", 4), null);
check("preuve : conditionnel = expansion plafonnée à 2, pas les ouvertures", [lvl("on pourrait peut-être parler aux équipes espagnoles", 4), lvl("on pourrait peut-être parler aux équipes espagnoles", 4, "openings")], [2, 4]);
check("preuve : note absente = non mesuré, 0 sans extrait = 0", [settleRead({}, src).criteria[0].level, lvl("", 0)], [null, 0]);
check("aucune ligne en attente de la plateforme", run(cohort(100, 70)).criteria.filter((c) => c.status === "needs_data").length, 0);
check("vérifications futures absentes", ["low_recent_activity", "no_session_21d", "credits_expiring", "early_dropoff", "negative_comments", "ai_builder_demand", "not_started_30d"].map((k) => level(run(cohort(100, 70)), k)).every((x) => x === "absent"), true);

if (!process.argv.includes("--bounds")) {
  const { db } = await import("@/lib/db");
  const store = await import("@/lib/platform/store");
  const { upgradePrograms } = await import("@/lib/clients/programs");
  const { parisToday } = await import("@/lib/platform/windows");
  const day = parisToday();
  const links = await store.loadLinks();
  const { data, error } = await db.from("clients").select("id, company_name, programs, closedwon_at, health, fields_json, adoption").in("id", [...new Set(links.map((l) => l.client_id))]).order("company_name");
  if (error) throw new Error(error.message);
  let before = 0;
  let after = 0;
  let moved = 0;
  const potentials: Array<{ name: string; old: number | null; now: number | null; detail: string }> = [];
  console.log("");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (const c of (data ?? []) as any[]) {
    const ids = links.filter((l) => l.client_id === c.id).map((l) => l.company_id);
    const [companies, snaps, programs, programLinks] = await Promise.all([store.loadCompanies(ids), store.loadClientSnapshots(ids, day), store.loadPrograms(ids), store.loadProgramLinks(c.id)]);
    const old = c.adoption as ClientAdoption | null;
    const a = computeAdoption({
      today: day, companies, latest: snaps.latest, past: snaps.past, programs, programLinks, clientPrograms: upgradePrograms(c.programs ?? null) ?? [], closedwonAt: c.closedwon_at,
      phase: c.health?.phase?.key ?? null, contractEndField: c.fields_json?.planning?.fin_contrat_le ?? null, hubspot: old?.hubspot ?? null, relation: relationOf(c.health),
    });
    const on = (x: ClientAdoption | null) => (x?.criteria ?? []).filter((k: Criterion) => k.status === "triggered");
    const now = on(a).sort(bySeverity);
    before += on(old).length;
    potentials.push({ name: String(c.company_name).slice(0, 30), old: old?.potential.score ?? null, now: a.potential.score, detail: a.potential.signals.map((x) => `${x.key} ${x.points ?? "-"}/${x.max}`).join(", ") });
    after += now.length;
    const scores = (x: ClientAdoption | null) => (x ? [x.themes.activation.score, x.themes.retention.score, x.satisfaction_score, x.usage_score, x.potential.score].join("/") : "-");
    if (old && scores(old) !== scores(a)) moved++;
    console.log(`${String(c.company_name).slice(0, 30).padEnd(30)} ${on(old).length} -> ${now.length}  ${now.map((k) => `[${k.severity}] ${k.label}`).join(", ")}${old && scores(old) !== scores(a) ? `  SCORES ${scores(old)} -> ${scores(a)}` : ""}`);
  }
  if (process.argv.includes("--potential")) console.log(potentials.sort((x, y) => (y.now ?? -1) - (x.now ?? -1)).map((x) => `${x.name.padEnd(30)} potentiel ${x.old ?? "-"} -> ${x.now ?? "-"}  (${x.detail})`).join("\n"));
  console.log(`\n${before} alertes en base, ${after} avec les règles actuelles. Scores qui bougent : ${moved}.`);
}
console.log(failed ? `\n${failed} cas en échec` : "\nTous les cas limites passent");
process.exit(failed ? 1 : 0);
