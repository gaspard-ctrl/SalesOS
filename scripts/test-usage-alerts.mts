// Banc des alertes d'usage (lib/clients/adoption.ts, ALERT_RULES). N'écrit RIEN
// et n'appelle jamais l'API plateforme.
//   1. cas limites de chaque seuil, sur des données fabriquées ;
//   2. rejeu des comptes reliés depuis les snapshots stockés : alertes
//      déclenchées, et scores comparés à ceux en base (ils ne doivent pas bouger).
//
// Usage : node --env-file=.env.local --no-warnings --import ./scripts/ts-hooks/register.mjs scripts/test-usage-alerts.mts [--bounds] [--potential]

import { computeAdoption, relationOf, type AdoptionInput, type SnapshotRow } from "@/lib/clients/adoption";
import { bySeverity, type AdoptionHubspot, type ClientAdoption, type Criterion, type Potential } from "@/lib/clients/adoption-types";
import type { HealthTone } from "@/lib/clients/types";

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
const potSat = (a: ClientAdoption) => a.potential.signals.find((x) => x.key === "satisfaction")?.points ?? null;
check("potentiel : note 4,8 = 10", potSat(rated(4.8, 10)), 10);
check("potentiel : note 4,79 = 6", potSat(rated(4.79, 10)), 6);
check("potentiel : note 4,49 = 0", potSat(rated(4.49, 10)), 0);
check("potentiel : 9 avis = non mesuré", potSat(rated(5, 9)), null);
check("potentiel : note AI 4,5 = 10", potSat(rated(4.5, 10, 4.5, true)), 10);
check("potentiel : note AI 4,19 = 0", potSat(rated(4.19, 10, 4.19, true)), 0);
const first = (a: ClientAdoption) => `${a.potential.signals[0].key} ${a.potential.signals[0].points ?? "-"}`;
const growth = (before: number, recent: number, extra: Kpi = {}, over: Partial<AdoptionInput> = {}) =>
  run([kpi("all", { total_users: before + recent, users_with_atleast_a_session: before, ...extra }), kpi("d90", { total_users: recent, users_with_atleast_a_session: 0 })], over);
check("potentiel : 5 signaux, 100 points", rated(5, 10).potential.signals.map((x) => `${x.key} ${x.max}`), ["new_users 30", "expansion 25", "headcount 25", "relationship 10", "satisfaction 10"]);
check("potentiel : +20 % d'inscrits = 30", first(growth(50, 10)), "new_users 30");
check("potentiel : +18 % d'inscrits = 20", first(growth(50, 9)), "new_users 20");
check("potentiel : +10 % d'inscrits = 20", first(growth(50, 5)), "new_users 20");
check("potentiel : +8 % d'inscrits = 8", first(growth(50, 4)), "new_users 8");
check("potentiel : personne en 90 jours = 0", first(growth(50, 0)), "new_users 0");
check("potentiel : 9 inscrits avant = non mesuré", first(growth(9, 9)), "new_users -");
check("potentiel : 9 crédits sur 9 = nouveaux inscrits", first(growth(50, 0, { credits_total: 9, credits_used: 9, credits_remaining: 0 })), "new_users 0");
check("potentiel : 10 crédits sur 10 = crédits", first(growth(50, 0, { credits_total: 10, credits_used: 10, credits_remaining: 0 })), "consumption 30");
check("potentiel : crédits datés = crédits", first(credits(24, ...half)), "consumption 0");
check("potentiel : 60 % sans dates = nouveaux inscrits", first(growth(50, 10, { credits_total: 100, credits_used: 60, credits_remaining: 40 })), "new_users 30");

// Relation avec le client (2026-12-22) : ton et expansion du dernier refresh.
const tone = (label: "positive" | "neutral" | "negative", expansion?: HealthTone["expansion"]): HealthTone => ({
  label, score: label === "positive" ? 80 : label === "neutral" ? 60 : 30, reason: "Test", meetings: [{ recording_id: "r1", title: "QBR", date: "2026-12-10T10:00:00Z" }], ...(expansion !== undefined ? { expansion } : {}),
});
const exp = (level: "explicit" | "hint" | "none"): HealthTone["expansion"] => ({ level, summary: level === "none" ? null : "Roll out to the sales managers", quote: level === "none" ? null : "on aimerait l'ouvrir aux managers commerciaux", source: level === "none" ? null : { kind: "meeting", date: "2026-12-10T10:00:00Z", title: "QBR" } });
const big: AdoptionHubspot = { contract_start: null, contract_end: null, employees: 25000, fetched_at: `${today}T03:00:00Z` };
const pot = (relation: AdoptionInput["relation"], over: Partial<AdoptionInput> = {}) => growth(25, 35, {}, { hubspot: big, relation, ...over }).potential;
const pts = (p: Potential, key: string) => p.signals.find((x) => x.key === key)?.points ?? null;
check("potentiel : expansion demandée = 25", pts(pot({ tone: tone("positive", exp("explicit")) }), "expansion"), 25);
check("potentiel : intérêt seulement = 12", pts(pot({ tone: tone("positive", exp("hint")) }), "expansion"), 12);
check("potentiel : aucune expansion = 0", pts(pot({ tone: tone("positive", exp("none")) }), "expansion"), 0);
check("potentiel : extrait non prouvé = non mesuré", pts(pot({ tone: tone("positive", null) }), "expansion"), null);
check("potentiel : ancien jugement = non mesuré", pts(pot({ tone: tone("positive") }), "expansion"), null);
check("potentiel : ton positif 10, neutre 4, négatif 0", ["positive", "neutral", "negative"].map((l) => pts(pot({ tone: tone(l as "positive", exp("none")) }), "relationship")), [10, 4, 0]);
check("potentiel : pas d'échange = relation non mesurée", [pts(pot({ tone: null }), "expansion"), pts(pot({ tone: null }), "relationship")], [null, null]);
check("potentiel : grand compte, croissance, demande d'expansion, ravi = 100", pot({ tone: tone("positive", exp("explicit")) }).score, 100);
check("potentiel : même compte sans expansion = 65 / 90 = 72", pot({ tone: tone("positive", exp("none")) }).score, 72);
check("potentiel : même compte, client négatif sans expansion = 55 / 90 = 61", pot({ tone: tone("negative", exp("none")) }).score, 61);
check("potentiel : points mesurés", [pot({ tone: tone("positive", exp("none")) }).measured_points, pot({ tone: null }).measured_points], [90, 55]);
// Taille et notes seules, sans mesure de la demande : pas de score (cas du grand compte à 100 du 2026-12-22).
const noDemand = growth(5, 3, {}, { hubspot: big, relation: { tone: null } }).potential;
check("potentiel : sans mesure de la demande = pas de score", [noDemand.score, noDemand.signals.filter((x) => x.status === "scored").map((x) => x.key)], [null, ["headcount"]]);
const sizeAndMood = growth(5, 3, {}, { hubspot: big, relation: { tone: tone("positive") } }).potential;
check("potentiel : taille + ton sans expansion lue = pas de score", sizeAndMood.score, null);
check("potentiel : expansion lue suffit comme demande", growth(5, 3, {}, { hubspot: big, relation: { tone: tone("positive", exp("hint")) } }).potential.score, Math.round(((12 + 25 + 10) / 60) * 100));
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
