/**
 * Contrôle des règles de People (code lib/reviews) (fonctions pures, aucune base ni Slack) :
 * révélation à l'aveugle, brouillons privés, admin CoachelloHQ sans droit, liste RH,
 * droits sur les objectifs, statuts, validation, calcul des rappels, textes
 * des messages sans tiret long.
 *
 * Usage : node --no-warnings --import ./scripts/ts-hooks/register.mjs scripts/check-reviews.mts
 */

import { buildViewer, canAdmin, canEditHrList, canEditObjectives, canReadPerson, redactReview, roleFor } from "@/lib/reviews/access";
import { addDays, dueStatus, formatDay, isWeekend } from "@/lib/reviews/dates";
import { fillMessage, messageTemplate } from "@/lib/reviews/message-text";
import { dueReminderOffset } from "@/lib/reviews/reminders";
import {
  missingAnswers,
  normalizeAnswers,
  objectivesForCampaign,
  questionsForSide,
  reviewStatus,
  sanitizeAnswers,
  sanitizeObjectiveList,
  statusLabel,
} from "@/lib/reviews/status";
import { DEFAULT_MESSAGES, DEFAULT_TEMPLATES, MESSAGE_KEYS, objectiveScale, objectiveStatusText, sanitizeQuestions } from "@/lib/reviews/templates";
import type { Campaign, Member, Objective, Review, Settings } from "@/lib/reviews/types";

let failures = 0;
function check(name: string, ok: boolean) {
  if (!ok) failures++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}`);
}

// ---------- Données d'exemple
const member = (userId: string, managerId: string | null): Member => ({
  userId,
  name: `${userId[0].toUpperCase()}${userId.slice(1)} Example`,
  email: `${userId}@example.com`,
  slackUserId: "U1",
  configured: true,
  managerId,
  active: true,
  jobTitle: null,
});
// "admin" = un admin CoachelloHQ (users.is_admin) : People ne lit pas ce drapeau, il n'a aucun droit particulier.
const members = [member("emp", "mgr"), member("mgr", "boss"), member("boss", null), member("hr", null), member("admin", null), member("other", "boss")];
const settings: Settings = { hrUserIds: ["hr"], slackMode: "test", messages: {}, reminderDays: [-3, 0, 3], history: [], updatedAt: null };
const viewer = (id: string) => buildViewer({ id, name: id, email: `${id}@example.com` }, settings, members);

const campaign: Campaign = {
  id: "c1",
  kind: "quarterly",
  year: 2027,
  quarter: 2,
  name: "Q2 2027 check-in",
  intro: null,
  status: "open",
  opensOn: "2027-06-29",
  dueOn: "2027-07-10",
  meetingBy: "2027-07-24",
  reminderDays: [-3, 0, 3],
  participantIds: ["emp"],
  questions: DEFAULT_TEMPLATES.quarterly,
  createdBy: "hr",
  createdAt: "2027-06-29T07:00:00Z",
  openedAt: "2027-06-29T07:00:00Z",
  closedAt: null,
};
const objectives: Objective[] = [
  { id: "o1", employeeId: "emp", year: 2027, title: "Grow renewals", measure: null, position: 0, droppedAt: null, droppedReason: null, createdAt: "2027-01-10T00:00:00Z", updatedAt: "2027-01-10T00:00:00Z" },
  { id: "o2", employeeId: "emp", year: 2027, title: "Dropped in Q1", measure: null, position: 1, droppedAt: "2027-04-14T10:00:00Z", droppedReason: "Deprioritized", createdAt: "2027-01-10T00:00:00Z", updatedAt: "2027-04-14T10:00:00Z" },
  { id: "o3", employeeId: "emp", year: 2027, title: "Dropped later", measure: null, position: 2, droppedAt: "2027-07-20T10:00:00Z", droppedReason: "Later", createdAt: "2027-01-10T00:00:00Z", updatedAt: "2027-07-20T10:00:00Z" },
];
const base: Review = {
  id: "r1",
  campaignId: "c1",
  employeeId: "emp",
  managerId: "mgr",
  selfAnswers: { objectives: { o1: { status: "On track" } }, values: { q1: "Self draft" } },
  selfSubmittedAt: null,
  managerAnswers: { objectives: {}, values: { q4: "Manager draft" } },
  managerSubmittedAt: null,
  meetingOn: null,
  summary: "Secret summary",
  completedAt: null,
  employeeComment: null,
  acknowledgedAt: null,
  cancelledAt: null,
  createdAt: "",
  updatedAt: "",
};

// ---------- Rôles
check("employee role", roleFor(viewer("emp"), base, "mgr") === "employee");
check("manager role", roleFor(viewer("mgr"), base, "mgr") === "manager");
check("current manager role (manager changed since)", roleFor(viewer("boss"), { ...base, managerId: "other" }, "boss") === "manager");
check("hr role", roleFor(viewer("hr"), base, "mgr") === "hr");
check("CoachelloHQ admin outside HR = no access", roleFor(viewer("admin"), base, "mgr") === "none");
check("someone else = none", roleFor(viewer("other"), base, "mgr") === "none");
check("HR on their own review = employee rule", roleFor(viewer("hr"), { ...base, employeeId: "hr", managerId: "boss" }, "boss") === "employee");

// ---------- Révélation à l'aveugle et brouillons
const asEmp = redactReview(base, "employee", "emp");
check("employee sees own draft", asEmp.selfAnswers?.values?.q1 === "Self draft");
check("employee does not see manager draft", asEmp.managerAnswers === null);
const asMgr = redactReview(base, "manager", "mgr");
check("manager sees own draft", asMgr.managerAnswers?.values?.q4 === "Manager draft");
check("manager does not see employee draft", asMgr.selfAnswers === null);
const selfSubmitted = { ...base, selfSubmittedAt: "2027-07-05T10:00:00Z" };
check("manager does not see submitted self side before submitting theirs", redactReview(selfSubmitted, "manager", "mgr").selfAnswers === null);
check("HR sees a submitted side", redactReview(selfSubmitted, "hr", "hr").selfAnswers !== null);
check("HR never sees a draft", redactReview(selfSubmitted, "hr", "hr").managerAnswers === null);
const both = { ...selfSubmitted, managerSubmittedAt: "2027-07-06T10:00:00Z" };
check("both submitted: employee sees manager side", redactReview(both, "employee", "emp").managerAnswers !== null);
check("both submitted: manager sees employee side", redactReview(both, "manager", "mgr").selfAnswers !== null);
const asNone = redactReview({ ...both, completedAt: "2027-07-20T10:00:00Z", employeeComment: "c" }, "none", "admin");
check("no access: no answers", asNone.selfAnswers === null && asNone.managerAnswers === null);
check("no access: no summary nor comment", asNone.summary === null && asNone.employeeComment === null);
check("summary hidden until completed", redactReview(both, "employee", "emp").summary === null);
check("summary visible once completed", redactReview({ ...both, completedAt: "2027-07-20T10:00:00Z" }, "employee", "emp").summary === "Secret summary");

// ---------- Personnes, objectifs, liste RH
check("person page: self", canReadPerson(viewer("emp"), "emp", "mgr"));
check("person page: manager", canReadPerson(viewer("mgr"), "emp", "mgr"));
check("person page: HR", canReadPerson(viewer("hr"), "emp", "mgr"));
check("person page: CoachelloHQ admin outside HR refused", !canReadPerson(viewer("admin"), "emp", "mgr"));
check("official objectives: the current manager edits them", canEditObjectives(viewer("mgr"), "mgr"));
check("official objectives: the employee never edits nor deletes them", !canEditObjectives(viewer("emp"), "mgr"));
check("official objectives: HR reads, does not edit", !canEditObjectives(viewer("hr"), "mgr"));
check("official objectives: CoachelloHQ admin refused", !canEditObjectives(viewer("admin"), "mgr"));
check("official objectives: nobody when no manager is set", !canEditObjectives(viewer("mgr"), null));
check("People admin: the HR list", canAdmin(viewer("hr")));
check("People admin: not a CoachelloHQ admin", !canAdmin(viewer("admin")));
check("People admin: not a manager", !canAdmin(viewer("mgr")));
check("HR list: editable by its members", canEditHrList(viewer("hr")));
check("HR list: not by a CoachelloHQ admin", !canEditHrList(viewer("admin")));
check("HR list empty: nobody edits it in the app (set once in the database)", !canEditHrList(buildViewer({ id: "admin", name: "a", email: "a@x" }, { ...settings, hrUserIds: [] }, members)));

// ---------- Statuts et validation
check("status todo", reviewStatus(base) === "todo");
check("status waiting manager", reviewStatus(selfSubmitted) === "waiting_manager");
check("status ready", reviewStatus(both) === "ready");
check("status completed", reviewStatus({ ...both, completedAt: "x" }) === "completed");
check("status acknowledged", reviewStatus({ ...both, completedAt: "x", acknowledgedAt: "y" }) === "acknowledged");
check("label from the manager's view", statusLabel("waiting_manager", "manager", { employee: "Emp", manager: "Mgr" }).label === "Waiting for you");
const forCampaign = objectivesForCampaign(objectives, campaign).map((o) => o.id);
check("objective dropped before opening is not asked", !forCampaign.includes("o2"));
check("objective dropped after opening is still asked", forCampaign.includes("o3"));
const missing = missingAnswers(campaign, base, "self", objectives);
check("missing: status of o3 and the star criteria, open questions optional", missing.includes("objective:o3") && missing.includes("quality") && missing.includes("wellbeing") && !missing.includes("q6"));
const missingMgr = missingAnswers(campaign, base, "manager", objectives);
check("missing: manager side rates the same criteria", missingMgr.slice(0, 2).join() === "objective:o1,objective:o3" && missingMgr.includes("growth") && missingMgr.length === 9);
const clean = sanitizeAnswers(
  {
    objectives: { o1: { status: "Bogus" }, o3: { status: "At risk", comment: "c" }, zz: { status: "On track" } },
    values: { q6: "text", quality: 9, wellbeing: 2, q5: "not mine", hack: "x" },
    comments: { wellbeing: "Heavy month", q6: "not a star question" },
  },
  questionsForSide(DEFAULT_TEMPLATES.quarterly, "self"),
  ["o1", "o3"],
  objectiveScale("quarterly"),
);
check("sanitize keeps known objectives and valid statuses only", !clean.objectives?.o1 && clean.objectives?.o3?.status === "At risk" && !clean.objectives?.zz);
check(
  "sanitize drops out-of-range stars and other side's questions",
  clean.values?.q6 === "text" && clean.values?.quality === undefined && clean.values?.wellbeing === 2 && clean.values?.q5 === undefined && clean.values?.hack === undefined,
);
check("sanitize keeps a comment under a star question only", clean.comments?.wellbeing === "Heavy month" && clean.comments?.q6 === undefined);
check("sanitize questions refuses a duplicate id", sanitizeQuestions([...DEFAULT_TEMPLATES.quarterly, DEFAULT_TEMPLATES.quarterly[0]]) === null);
const kickoff = { ...campaign, kind: "kickoff" as const, questions: DEFAULT_TEMPLATES.kickoff };
check("kick-off: each side must propose at least one objective", missingAnswers(kickoff, base, "self", objectives).includes("objectives"));
check(
  "kick-off: own proposals are enough, official list not needed",
  !missingAnswers(kickoff, { ...base, selfAnswers: { proposals: [{ title: "Grow renewals" }], values: { k1: "x" } } }, "self", []).includes("objectives"),
);
check(
  "kick-off: the manager's proposals don't count for the employee's side",
  missingAnswers(kickoff, { ...base, managerAnswers: { proposals: [{ title: "Mine" }] } }, "self", []).includes("objectives"),
);
const kq = DEFAULT_TEMPLATES.kickoff.filter((q) => q.audience === "employee");
check("proposals kept at the kick-off", sanitizeAnswers({ proposals: [{ title: "A", measure: "m" }, { title: "" }] }, kq, [], [], true).proposals?.length === 1);
check("proposals dropped outside the kick-off", sanitizeAnswers({ proposals: [{ title: "A" }] }, kq, [], [], false).proposals === undefined);
check("at most 8 proposals", (sanitizeAnswers({ proposals: Array.from({ length: 12 }, (_, i) => ({ title: `O${i}` })) }, kq, [], [], true).proposals ?? []).length === 8);
// Bug du 2026-12-28 : les objectifs proposés étaient enregistrés puis jetés à la relecture.
const reread = normalizeAnswers(JSON.parse(JSON.stringify({ proposals: [{ title: "A", measure: "m" }], comments: { quality: "c", bad: 3 }, values: { quality: 4 } })));
check("answers read back keep the proposals", reread.proposals?.[0]?.title === "A" && reread.proposals?.[0]?.measure === "m");
check("answers read back keep the star comments", reread.comments?.quality === "c" && reread.comments?.bad === undefined && reread.values?.quality === 4);
check("answers read back from nothing", JSON.stringify(normalizeAnswers(null)) === JSON.stringify({ objectives: {}, values: {} }));
check("agreed list keeps ids and drops empty titles", JSON.stringify(sanitizeObjectiveList([{ id: "o1", title: "Kept" }, { title: " " }], false)) === JSON.stringify([{ id: "o1", title: "Kept" }]));

// ---------- Bilan : objectifs notés en étoiles, mêmes critères qu'au check-in
const yearEnd = { ...campaign, kind: "year_end" as const, questions: DEFAULT_TEMPLATES.year_end };
const yeClean = sanitizeAnswers({ objectives: { o1: { status: "4" }, o3: { status: "Achieved" } } }, [], ["o1", "o3"], objectiveScale("year_end"));
check("year-end: objective rated 1 to 5 stars", yeClean.objectives?.o1?.status === "4" && !yeClean.objectives?.o3);
check(
  "year-end: every objective needs a rating",
  missingAnswers(yearEnd, { ...base, selfAnswers: { objectives: { o1: { status: "5" } } } }, "self", objectives).includes("objective:o3") &&
    !missingAnswers(yearEnd, { ...base, selfAnswers: { objectives: { o1: { status: "5" } } } }, "self", objectives).includes("objective:o1"),
);
check("star status shown as n/5", objectiveStatusText("4") === "4/5" && objectiveStatusText("On track") === "On track");
const criteriaIds = (kind: "quarterly" | "year_end") => DEFAULT_TEMPLATES[kind].filter((q) => q.type === "score").map((q) => q.id).join();
check("same star criteria at check-ins and year-end", criteriaIds("quarterly") === criteriaIds("year_end") && criteriaIds("quarterly").split(",").length === 7);
check("star criteria answered by both sides", DEFAULT_TEMPLATES.quarterly.filter((q) => q.type === "score").every((q) => q.audience === "both" && q.required));
check("default questions valid", (["kickoff", "quarterly", "year_end"] as const).every((k) => sanitizeQuestions(DEFAULT_TEMPLATES[k])?.length === DEFAULT_TEMPLATES[k].length));
check("no em dash in default questions", Object.values(DEFAULT_TEMPLATES).flat().every((q) => !/[—–]/.test(`${q.label}${q.help ?? ""}`)));

// ---------- Rappels
check("J-3 reached", dueReminderOffset("2027-07-10", [-3, 0, 3], "2027-07-07", "2027-06-29") === -3);
check("between steps: latest reached", dueReminderOffset("2027-07-10", [-3, 0, 3], "2027-07-09", "2027-06-29") === -3);
check("on the deadline", dueReminderOffset("2027-07-10", [-3, 0, 3], "2027-07-10", "2027-06-29") === 0);
check("weekend step caught up on Monday", isWeekend("2027-07-10") && dueReminderOffset("2027-07-10", [-3, 0, 3], "2027-07-12", "2027-06-29") === 0);
check("step on or before opening skipped", dueReminderOffset("2027-07-10", [-3, 0, 3], "2027-07-08", "2027-07-07") === null);
check("nothing before the first step", dueReminderOffset("2027-07-10", [-3, 0, 3], "2027-07-01", "2027-06-29") === null);
check("due status today", dueStatus("2027-07-10", "2027-07-10") === "due today");
check("due status late", dueStatus("2027-07-10", "2027-07-13") === "3 days late (was due Sat 10 Jul)");
check("date format", formatDay("2027-07-10") === "Sat 10 Jul" && addDays("2027-07-30", 3) === "2027-08-02");

// ---------- Messages
check("no em dash in default messages", MESSAGE_KEYS.every((k) => !/[—–]/.test(DEFAULT_MESSAGES[k])));
check("edited text replaces the default", messageTemplate("ready", { ready: "Custom" }) === "Custom");
check("variables filled and escaped", fillMessage("Hi {first_name} {missing}", { first_name: "A <b>&" }) === "Hi A &lt;b&gt;&amp; {missing}");
check("em dash typed by an admin is removed", !fillMessage("One — two", {}).includes("—"));

console.log(failures ? `\n${failures} check(s) failed` : "\nAll checks passed");
process.exit(failures ? 1 : 0);
