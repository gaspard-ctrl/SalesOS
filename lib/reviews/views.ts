/**
 * Données des pages de /reviews, déjà filtrées par les règles d'accès
 * (access.ts). Les pages (Server Components) appellent ces fonctions
 * directement ; les écritures passent par les routes app/api/reviews/.
 */

import { cache } from "react";
import { getAuthenticatedUser, type DbUser } from "@/lib/auth";
import {
  buildViewer,
  canAdmin,
  canEditObjectives,
  canReadPerson,
  currentManagerOf,
  redactReview,
  roleFor,
  sideOf,
  type ReviewView,
  type Viewer,
} from "./access";
import { formatDay, formatShort, monthLabel, todayParis } from "./dates";
import { bothSubmitted, objectivesForCampaign, reviewStatus, sideStarted, statusLabel } from "./status";
import { listCampaigns, listNotifications, listObjectives, listReviews, loadMembers, loadSettings } from "./store";
import { isStarStatus, KIND_LABELS, objectiveStatusText, type Tone } from "./templates";
import type {
  Campaign,
  CampaignStatus,
  Member,
  Objective,
  Review,
  ReviewKind,
  ReviewQuestion,
  ReviewRole,
  ReviewStatus,
  Settings,
  Side,
} from "./types";

export interface ReviewsContext {
  user: DbUser;
  viewer: Viewer;
  settings: Settings;
  members: Member[];
  today: string;
}

/**
 * Utilisateur connecté + réglages + membres. null = pas connecté. `cache` :
 * le layout et la page d'une même requête ne relisent pas deux fois la base.
 */
export const reviewsContext = cache(async (): Promise<ReviewsContext | null> => {
  const user = await getAuthenticatedUser();
  if (!user) return null;
  const [settings, members] = await Promise.all([loadSettings(), loadMembers()]);
  return { user, viewer: buildViewer(user, settings, members), settings, members, today: todayParis() };
});

const firstName = (name: string | null | undefined) => (name ?? "").split(/\s+/)[0] ?? "";
const nameOf = (members: Member[], id: string | null) => members.find((m) => m.userId === id)?.name ?? "";
const byOpens = (campaigns: Map<string, Campaign>) => (a: Review, b: Review) =>
  (campaigns.get(b.campaignId)?.opensOn ?? "").localeCompare(campaigns.get(a.campaignId)?.opensOn ?? "");

export interface Chip {
  label: string;
  tone: Tone;
}

function chipFor(r: Review, perspective: "employee" | "manager" | "neutral", members: Member[]): Chip {
  return statusLabel(reviewStatus(r), perspective, { employee: firstName(nameOf(members, r.employeeId)), manager: firstName(nameOf(members, r.managerId)) });
}

/** Statut d'un objectif vu par chacun : deux avis, jamais fusionnés en un "statut convenu". */
export interface StatusPairView {
  self: string | null;
  manager: string | null;
}

/** Statuts de chaque objectif à la dernière review révélée de l'année (les deux côtés envoyés). */
function lastStatuses(reviews: Review[], campaigns: Map<string, Campaign>, year: number): { map: Map<string, StatusPairView>; campaign: Campaign | null; review: Review | null } {
  const revealed = reviews
    .filter((r) => !r.cancelledAt && bothSubmitted(r) && campaigns.get(r.campaignId)?.year === year && campaigns.get(r.campaignId)?.kind !== "kickoff")
    .sort(byOpens(campaigns));
  const map = new Map<string, StatusPairView>();
  const r = revealed[0];
  if (!r) return { map, campaign: null, review: null };
  const ids = new Set([...Object.keys(r.managerAnswers.objectives ?? {}), ...Object.keys(r.selfAnswers.objectives ?? {})]);
  for (const id of ids) {
    const self = r.selfAnswers.objectives?.[id]?.status ?? null;
    const manager = r.managerAnswers.objectives?.[id]?.status ?? null;
    if (self || manager) map.set(id, { self, manager });
  }
  return { map, campaign: campaigns.get(r.campaignId) ?? null, review: r };
}

// ---------------------------------------------------------------- Accueil

export interface NextStep {
  reviewId: string;
  campaignName: string;
  title: string;
  detail: string;
  action: string;
  progress: number | null;
}

export interface ManagerItem {
  reviewId: string;
  employeeName: string;
  campaignName: string;
  detail: string;
}

export interface HistoryItem {
  reviewId: string;
  campaignName: string;
  detail: string;
  chip: Chip;
}

export interface HomeData {
  firstName: string;
  jobTitle: string | null;
  managerName: string | null;
  next: NextStep | null;
  upcoming: string | null;
  isManager: boolean;
  managerItems: ManagerItem[];
  objectivesYear: number;
  /** Dernier check-in révélé de l'année et prénom du manager de cette review. */
  lastCheckIn: { name: string; managerFirstName: string } | null;
  objectives: { id: string; title: string; measure: string | null; status: StatusPairView | null }[];
  history: HistoryItem[];
}

export async function loadHome(ctx: ReviewsContext): Promise<HomeData> {
  const { viewer, members, today } = ctx;
  const me = members.find((m) => m.userId === viewer.id);
  const [campaignList, mine, asManager] = await Promise.all([
    listCampaigns(),
    listReviews({ employeeIds: [viewer.id] }),
    listReviews({ managerId: viewer.id }),
  ]);
  const campaigns = new Map(campaignList.map((c) => [c.id, c]));
  const myObjectivesAll = await listObjectives({ employeeIds: [viewer.id] });

  const live = mine.filter((r) => !r.cancelledAt && !r.acknowledgedAt && campaigns.get(r.campaignId)?.status === "open").sort(byOpens(campaigns)).reverse();
  const pick =
    live.find((r) => !r.selfSubmittedAt) ??
    live.find((r) => r.completedAt && !r.acknowledgedAt) ??
    live.find((r) => bothSubmitted(r) && !r.completedAt) ??
    live.find((r) => r.selfSubmittedAt) ??
    // Une review close sans accusé de lecture reste une action à faire.
    mine.find((r) => !r.cancelledAt && r.completedAt && !r.acknowledgedAt) ??
    null;

  let next: NextStep | null = null;
  if (pick) {
    const c = campaigns.get(pick.campaignId)!;
    const mgr = firstName(nameOf(members, pick.managerId)) || "your manager";
    if (!pick.selfSubmittedAt) {
      if (c.kind === "kickoff") {
        next = { reviewId: pick.id, campaignName: c.name, title: "Prepare your kick-off", detail: `Set your objectives with ${mgr}. Due ${formatDay(c.dueOn)}.`, action: sideStarted(pick.selfAnswers) ? "Continue" : "Start", progress: null };
      } else {
        const objs = objectivesForCampaign(myObjectivesAll, c);
        const done = objs.filter((o) => pick.selfAnswers.objectives?.[o.id]?.status).length;
        next = {
          reviewId: pick.id,
          campaignName: c.name,
          title: `Fill in your ${c.kind === "quarterly" ? `Q${c.quarter} check-in` : "year-end review"}`,
          detail: `Self-assessment due ${formatDay(c.dueOn)}${objs.length ? ` · ${done} of ${objs.length} objectives updated` : ""}`,
          action: sideStarted(pick.selfAnswers) ? "Continue" : "Start",
          progress: objs.length ? Math.round((done / objs.length) * 100) : null,
        };
      }
    } else if (pick.completedAt) {
      next = { reviewId: pick.id, campaignName: c.name, title: "Read your review summary", detail: `${mgr} completed it on ${formatShort(pick.completedAt)}. Acknowledge it once read.`, action: "Read and acknowledge", progress: null };
    } else if (bothSubmitted(pick)) {
      next = { reviewId: pick.id, campaignName: c.name, title: "Ready for your 1:1", detail: `Both assessments are in. ${mgr} completes the review after your 1:1, by ${formatDay(c.meetingBy)}.`, action: "Open", progress: null };
    } else {
      next = { reviewId: pick.id, campaignName: c.name, title: "Submitted", detail: `Waiting for ${mgr}: their answers appear once they submit.`, action: "Open", progress: null };
    }
  }

  const upcomingCampaign = campaignList
    .filter((c) => c.status === "scheduled" && c.participantIds.includes(viewer.id))
    .sort((a, b) => a.opensOn.localeCompare(b.opensOn))[0];

  const managerItems: ManagerItem[] = asManager
    .filter((r) => !r.cancelledAt && campaigns.get(r.campaignId)?.status === "open" && (!r.managerSubmittedAt || (bothSubmitted(r) && !r.completedAt)))
    .sort(byOpens(campaigns))
    .map((r) => {
      const c = campaigns.get(r.campaignId)!;
      return {
        reviewId: r.id,
        employeeName: nameOf(members, r.employeeId),
        campaignName: c.name,
        detail: bothSubmitted(r) ? `Hold the 1:1 and complete, by ${formatDay(c.meetingBy)}` : `Your assessment, due ${formatDay(c.dueOn)}`,
      };
    });

  const years = [...new Set(myObjectivesAll.map((o) => o.year))].sort((a, b) => b - a);
  const objectivesYear = years[0] ?? Number(today.slice(0, 4));
  const { map, campaign: lastCampaign, review: lastReview } = lastStatuses(mine, campaigns, objectivesYear);

  const history = mine
    .filter((r) => !r.cancelledAt && r.id !== pick?.id)
    .sort(byOpens(campaigns))
    .map((r): HistoryItem => {
      const c = campaigns.get(r.campaignId)!;
      const overall = overallRating(c, r);
      return {
        reviewId: r.id,
        campaignName: c.name,
        detail: r.completedAt
          ? `Completed ${formatShort(r.completedAt)}${r.acknowledgedAt ? " · acknowledged" : ""}${overall ? ` · overall: ${overall.toLowerCase()}` : ""}`
          : c.status === "open"
            ? `Due ${formatDay(c.dueOn)}`
            : "Not completed",
        chip: chipFor(r, "employee", members),
      };
    });

  return {
    firstName: firstName(viewer.name),
    jobTitle: me?.jobTitle ?? null,
    managerName: me?.managerId ? nameOf(members, me.managerId) : null,
    next,
    upcoming: upcomingCampaign ? `${upcomingCampaign.name} opens on ${formatDay(upcomingCampaign.opensOn)}.` : null,
    isManager: viewer.reportIds.length > 0,
    managerItems,
    objectivesYear,
    lastCheckIn:
      lastCampaign && lastReview ? { name: lastCampaign.name, managerFirstName: firstName(nameOf(members, lastReview.managerId)) || "Manager" } : null,
    objectives: myObjectivesAll
      .filter((o) => o.year === objectivesYear && !o.droppedAt)
      .map((o) => ({ id: o.id, title: o.title, measure: o.measure, status: map.get(o.id) ?? null })),
    history,
  };
}

/** Évaluation globale du manager au bilan (question "performance" côté manager), si révélée. */
function overallRating(c: Campaign, r: Review): string | null {
  if (c.kind !== "year_end" || !bothSubmitted(r)) return null;
  const q = (c.questions ?? []).find((x) => x.type === "performance" && x.audience === "manager");
  const v = q ? r.managerAnswers.values?.[q.id] : null;
  return typeof v === "string" ? v : null;
}

// ---------------------------------------------------------------- Page d'une review

export interface PersonRef {
  id: string;
  name: string;
  firstName: string;
  jobTitle: string | null;
}

export interface ReviewObjective {
  id: string;
  title: string;
  measure: string | null;
  droppedAt: string | null;
  droppedReason: string | null;
  createdAt: string;
}

export interface ReviewPageData {
  role: ReviewRole;
  mySide: Side | null;
  status: ReviewStatus;
  chip: Chip;
  review: ReviewView;
  campaign: Pick<Campaign, "id" | "name" | "kind" | "year" | "quarter" | "status" | "dueOn" | "meetingBy" | "intro"> & { kindLabel: string };
  questions: ReviewQuestion[];
  employee: PersonRef;
  manager: PersonRef | null;
  /**
   * Objectifs officiels : ceux suivis à l'ouverture (check-in, bilan) ou toute
   * la liste de l'année (kick-off : déjà là avant, puis la liste convenue).
   * Les propositions de chacun au kick-off sont dans ses réponses.
   */
  objectives: ReviewObjective[];
  previous: { id: string; name: string; detail: string } | null;
  /**
   * Rappel dans le formulaire : ce que CE viewer a répondu à son dernier
   * check-in ou bilan pour cette personne (son côté, envoyé, écrit par lui) :
   * statut de chaque objectif, notes en étoiles des critères.
   */
  previousMine: { name: string; objectives: Record<string, string>; values: Record<string, number> } | null;
  canSeeProgress: boolean;
  today: string;
}

function personRef(members: Member[], id: string | null): PersonRef | null {
  const m = members.find((x) => x.userId === id);
  if (!m) return null;
  return { id: m.userId, name: m.name, firstName: firstName(m.name), jobTitle: m.jobTitle };
}

export async function loadReviewPage(ctx: ReviewsContext, reviewId: string): Promise<ReviewPageData | null> {
  const { viewer, members, today } = ctx;
  const [review] = await listReviews({ ids: [reviewId] });
  if (!review) return null;
  const currentManager = currentManagerOf(members, review.employeeId);
  const role = roleFor(viewer, review, currentManager);
  if (role === "none") return null;

  const [campaignList, otherReviews, objectives] = await Promise.all([
    listCampaigns(),
    listReviews({ employeeIds: [review.employeeId] }),
    listObjectives({ employeeIds: [review.employeeId] }),
  ]);
  const campaigns = new Map(campaignList.map((c) => [c.id, c]));
  const campaign = campaigns.get(review.campaignId);
  if (!campaign) return null;

  const yearObjectives = objectives.filter((o) => o.year === campaign.year);
  const formObjectives = campaign.kind === "kickoff" ? yearObjectives : objectivesForCampaign(yearObjectives, campaign);
  const mySide = sideOf(role, viewer.id, review);
  const prev = otherReviews
    .filter((r) => r.id !== review.id && !r.cancelledAt && (campaigns.get(r.campaignId)?.opensOn ?? "") < campaign.opensOn)
    .sort(byOpens(campaigns))[0];
  const perspective = role === "employee" ? "employee" : role === "manager" ? "manager" : "neutral";
  const mineBefore = mySide
    ? otherReviews
        .filter((r) => {
          const c = campaigns.get(r.campaignId);
          if (r.id === review.id || r.cancelledAt || !c || c.kind === "kickoff" || c.opensOn >= campaign.opensOn) return false;
          return mySide === "self" ? !!r.selfSubmittedAt : !!r.managerSubmittedAt && r.managerId === viewer.id;
        })
        .sort(byOpens(campaigns))[0]
    : undefined;
  const mineAnswers = mineBefore ? (mySide === "self" ? mineBefore.selfAnswers : mineBefore.managerAnswers) : null;

  return {
    role,
    mySide,
    status: reviewStatus(review),
    chip: chipFor(review, perspective, members),
    review: redactReview(review, role, viewer.id),
    campaign: {
      id: campaign.id,
      name: campaign.name,
      kind: campaign.kind,
      year: campaign.year,
      quarter: campaign.quarter,
      status: campaign.status,
      dueOn: campaign.dueOn,
      meetingBy: campaign.meetingBy,
      intro: campaign.intro,
      kindLabel: KIND_LABELS[campaign.kind],
    },
    questions: campaign.questions ?? [],
    employee: personRef(members, review.employeeId) ?? { id: review.employeeId, name: "Unknown", firstName: "Unknown", jobTitle: null },
    manager: personRef(members, review.managerId),
    objectives: formObjectives.map((o) => ({ id: o.id, title: o.title, measure: o.measure, droppedAt: o.droppedAt, droppedReason: o.droppedReason, createdAt: o.createdAt })),
    previous:
      prev
        ? {
            id: prev.id,
            name: campaigns.get(prev.campaignId)?.name ?? "Previous review",
            detail: prev.completedAt ? `Completed ${formatShort(prev.completedAt)}` : "Not completed",
          }
        : null,
    previousMine:
      mineBefore && mineAnswers
        ? {
            name: campaigns.get(mineBefore.campaignId)?.name ?? "Last review",
            objectives: Object.fromEntries(Object.entries(mineAnswers.objectives ?? {}).flatMap(([id, o]) => (o.status ? [[id, o.status]] : []))),
            values: Object.fromEntries(Object.entries(mineAnswers.values ?? {}).filter((e): e is [string, number] => typeof e[1] === "number")),
          }
        : null,
    canSeeProgress: canReadPerson(viewer, review.employeeId, currentManager),
    today,
  };
}

// ---------------------------------------------------------------- Équipe

export interface TeamRow {
  userId: string;
  name: string;
  jobTitle: string | null;
  open: { reviewId: string; campaignName: string; chip: Chip }[];
  objectives: string;
  lastCompleted: string | null;
}

export interface TeamData {
  title: string;
  subtitle: string;
  groups: { title: string | null; rows: TeamRow[] }[];
}

export async function loadTeam(ctx: ReviewsContext): Promise<TeamData | null> {
  const { viewer, members } = ctx;
  if (!viewer.reportIds.length && !viewer.isHr) return null;
  const campaignList = await listCampaigns();
  const campaigns = new Map(campaignList.map((c) => [c.id, c]));

  const groups: { title: string | null; ids: string[] }[] = [];
  if (viewer.reportIds.length) groups.push({ title: viewer.isHr ? "Your direct reports" : null, ids: viewer.reportIds });
  if (viewer.isHr) {
    const managers = [...new Set(members.filter((m) => m.active && m.managerId && m.managerId !== viewer.id).map((m) => m.managerId!))];
    for (const mid of managers.sort((a, b) => nameOf(members, a).localeCompare(nameOf(members, b)))) {
      groups.push({ title: `Reports of ${nameOf(members, mid)}`, ids: members.filter((m) => m.active && m.managerId === mid).map((m) => m.userId) });
    }
    const orphans = members.filter((m) => m.active && !m.managerId).map((m) => m.userId);
    if (orphans.length) groups.push({ title: "No manager set", ids: orphans });
  }
  const allIds = [...new Set(groups.flatMap((g) => g.ids))];
  const [reviews, objectives] = await Promise.all([listReviews({ employeeIds: allIds }), listObjectives({ employeeIds: allIds })]);
  const year = Number(ctx.today.slice(0, 4));

  const row = (id: string): TeamRow => {
    const m = members.find((x) => x.userId === id);
    const rs = reviews.filter((r) => r.employeeId === id && !r.cancelledAt);
    const open = rs.filter((r) => campaigns.get(r.campaignId)?.status === "open" && !r.acknowledgedAt);
    const last = rs.filter((r) => r.completedAt).sort((a, b) => (b.completedAt ?? "").localeCompare(a.completedAt ?? ""))[0];
    const objYear = Math.max(year, ...objectives.filter((o) => o.employeeId === id).map((o) => o.year));
    const objs = objectives.filter((o) => o.employeeId === id && o.year === objYear && !o.droppedAt);
    const { map } = lastStatuses(rs, campaigns, objYear);
    // Statut du manager au dernier check-in révélé ; les avis différents sont comptés à part.
    const counts = new Map<string, number>();
    let differing = 0;
    for (const o of objs) {
      const pair = map.get(o.id);
      const s = pair?.manager ?? pair?.self ?? "set";
      counts.set(s, (counts.get(s) ?? 0) + 1);
      if (pair?.self && pair.manager && pair.self !== pair.manager) differing += 1;
    }
    const objectivesText = objs.length
      ? [...counts].map(([s, n]) => (isStarStatus(s) ? `${n} rated ${objectiveStatusText(s)}` : `${n} ${s.toLowerCase()}`)).join(" · ") +
        (differing ? ` (${differing} seen differently by ${firstName(m?.name)})` : "")
      : "No objectives yet";
    return {
      userId: id,
      name: m?.name ?? "Unknown",
      jobTitle: m?.jobTitle ?? null,
      open: open.map((r) => ({
        reviewId: r.id,
        campaignName: campaigns.get(r.campaignId)?.name ?? "",
        chip: chipFor(r, r.managerId === viewer.id || currentManagerOf(members, id) === viewer.id ? "manager" : "neutral", members),
      })),
      objectives: objectivesText,
      lastCompleted: last ? formatShort(last.completedAt) : null,
    };
  };

  const openCampaigns = campaignList.filter((c) => c.status === "open");
  return {
    title: viewer.isHr ? "Team" : "My team",
    subtitle: openCampaigns.length
      ? openCampaigns.map((c) => `${c.name}: assessments due ${formatDay(c.dueOn)}, 1:1s by ${formatDay(c.meetingBy)}`).join(" · ")
      : "No campaign open right now.",
    groups: groups.map((g) => ({ title: g.title, rows: g.ids.map(row).sort((a, b) => a.name.localeCompare(b.name)) })),
  };
}

// ---------------------------------------------------------------- Progression d'une personne

/** Cellule de la grille : statut donné par chacun (deux avis, affichés tels quels). */
export type CellView =
  | { kind: "empty" }
  | { kind: "text"; text: string }
  | { kind: "status"; self: string | null; manager: string | null; selfName: string; managerName: string };

export interface PersonColumn {
  key: string;
  label: string;
  reviewId: string | null;
}

export interface PersonData {
  person: PersonRef & { managerName: string | null };
  year: number;
  years: number[];
  canEdit: boolean;
  /** Kick-off de l'année clos : un objectif ne se supprime plus, il s'abandonne. */
  kickoffCompleted: boolean;
  lockedNote: string | null;
  columns: PersonColumn[];
  objectives: { id: string; title: string; measure: string | null; droppedAt: string | null; droppedReason: string | null; cells: CellView[] }[];
  reviews: { reviewId: string; campaignName: string; detail: string; chip: Chip }[];
  isSelf: boolean;
}

const COLUMN_DEFS: { key: string; label: string; kind: ReviewKind; quarter: number | null }[] = [
  { key: "kickoff", label: "Kick-off", kind: "kickoff", quarter: null },
  { key: "q1", label: "Q1", kind: "quarterly", quarter: 1 },
  { key: "q2", label: "Q2", kind: "quarterly", quarter: 2 },
  { key: "q3", label: "Q3", kind: "quarterly", quarter: 3 },
  { key: "year_end", label: "Year-end", kind: "year_end", quarter: null },
];

export async function loadPerson(ctx: ReviewsContext, userId: string, yearParam: number | null): Promise<PersonData | null> {
  const { viewer, members, today } = ctx;
  const member = members.find((m) => m.userId === userId);
  if (!member) return null;
  if (!canReadPerson(viewer, userId, member.managerId)) return null;

  const [campaignList, reviews, objectives] = await Promise.all([
    listCampaigns(),
    listReviews({ employeeIds: [userId] }),
    listObjectives({ employeeIds: [userId] }),
  ]);
  const campaigns = new Map(campaignList.map((c) => [c.id, c]));
  const live = reviews.filter((r) => !r.cancelledAt);
  const years = [
    ...new Set([
      Number(today.slice(0, 4)),
      ...objectives.map((o) => o.year),
      ...live.map((r) => campaigns.get(r.campaignId)?.year).filter((y): y is number => !!y),
    ]),
  ].sort((a, b) => b - a);
  const year = yearParam && years.includes(yearParam) ? yearParam : (years.find((y) => objectives.some((o) => o.year === y)) ?? years[0]);

  const kickoff = live.find((r) => campaigns.get(r.campaignId)?.kind === "kickoff" && campaigns.get(r.campaignId)?.year === year);
  // Liste officielle : le manager actuel seulement, jamais le salarié ni la liste RH.
  const canEdit = canEditObjectives(viewer, member.managerId);
  const isSelf = viewer.id === userId;

  const columns = COLUMN_DEFS.map((def) => {
    const matching = campaignList.filter((c) => c.kind === def.kind && c.year === year && (def.quarter == null || c.quarter === def.quarter));
    const review = live.find((r) => matching.some((c) => c.id === r.campaignId)) ?? null;
    const planned = !review ? matching.find((c) => (c.status === "scheduled" || c.status === "draft") && c.participantIds.includes(userId)) ?? null : null;
    return { def, review, campaign: review ? campaigns.get(review.campaignId)! : planned };
  });

  const mgrFirst = (r: Review) => firstName(nameOf(members, r.managerId)) || "Manager";
  const objectiveRows = objectives
    .filter((o) => o.year === year)
    .sort((a, b) => a.position - b.position)
    .map((o: Objective) => ({
      id: o.id,
      title: o.title,
      measure: o.measure,
      droppedAt: o.droppedAt,
      droppedReason: o.droppedReason,
      cells: columns.map(({ def, review, campaign }): CellView => {
        if (o.droppedAt && campaign && o.droppedAt.slice(0, 10) <= campaign.opensOn) return { kind: "text", text: "Dropped" };
        if (def.kind === "kickoff") {
          if (!review) return { kind: "text", text: `Added ${formatShort(o.createdAt)}` };
          if (!review.completedAt) return { kind: "text", text: "In progress" };
          return { kind: "text", text: o.createdAt <= review.completedAt ? "Set" : `Added ${formatShort(o.createdAt)}` };
        }
        if (!campaign) return { kind: "empty" };
        if (!review) return { kind: "text", text: monthLabel(campaign.opensOn) };
        if (!bothSubmitted(review)) return { kind: "text", text: "In progress" };
        const self = review.selfAnswers.objectives?.[o.id]?.status ?? null;
        const mgr = review.managerAnswers.objectives?.[o.id]?.status ?? null;
        if (!self && !mgr) return { kind: "empty" };
        return { kind: "status", self, manager: mgr, selfName: firstName(member.name), managerName: mgrFirst(review) };
      }),
    }));

  const yearReviews = live
    .filter((r) => campaigns.get(r.campaignId)?.year === year)
    .sort(byOpens(campaigns))
    .map((r) => {
      const c = campaigns.get(r.campaignId)!;
      const overall = overallRating(c, r);
      const perspective = isSelf ? "employee" : r.managerId === viewer.id || member.managerId === viewer.id ? "manager" : "neutral";
      return {
        reviewId: r.id,
        campaignName: c.name,
        detail: r.completedAt
          ? `Completed ${formatShort(r.completedAt)}${r.acknowledgedAt ? " · acknowledged" : ""}${overall ? ` · overall: ${overall.toLowerCase()}` : ""}`
          : bothSubmitted(r)
            ? `Both assessments in, 1:1 by ${formatDay(c.meetingBy)}`
            : c.status === "open"
              ? `Due ${formatDay(c.dueOn)}`
              : "Not completed",
        chip: chipFor(r, perspective, members),
      };
    });

  return {
    person: { ...(personRef(members, userId) as PersonRef), managerName: member.managerId ? nameOf(members, member.managerId) || null : null },
    year,
    years,
    canEdit,
    kickoffCompleted: !!kickoff?.completedAt,
    lockedNote: isSelf
      ? `You propose your objectives in your kick-off; ${firstName(nameOf(members, member.managerId)) || "your manager"} writes the agreed list after your 1:1. To change one during the year, talk to them.`
      : null,
    columns: columns.map(({ def, review }) => ({ key: def.key, label: def.label, reviewId: review?.id ?? null })),
    objectives: objectiveRows,
    reviews: yearReviews,
    isSelf,
  };
}

// ---------------------------------------------------------------- Admin

export interface AdminCampaignRow {
  id: string;
  name: string;
  kind: ReviewKind;
  status: CampaignStatus;
  opensOn: string;
  dueOn: string;
  meetingBy: string;
  participants: number;
  completed: number;
}

export interface MemberOption {
  userId: string;
  name: string;
  jobTitle: string | null;
  active: boolean;
  managerId: string | null;
  managerName: string | null;
  hasSlack: boolean;
}

export function memberOptions(members: Member[]): MemberOption[] {
  return members.map((m) => ({
    userId: m.userId,
    name: m.name,
    jobTitle: m.jobTitle,
    active: m.active,
    managerId: m.managerId,
    managerName: m.managerId ? nameOf(members, m.managerId) || null : null,
    hasSlack: !!m.slackUserId,
  }));
}

export async function loadAdminCampaigns(): Promise<AdminCampaignRow[]> {
  const campaigns = await listCampaigns();
  const reviews = await listReviews({ campaignIds: campaigns.map((c) => c.id) });
  return campaigns.map((c) => {
    const rs = reviews.filter((r) => r.campaignId === c.id && !r.cancelledAt);
    return {
      id: c.id,
      name: c.name,
      kind: c.kind,
      status: c.status,
      opensOn: c.opensOn,
      dueOn: c.dueOn,
      meetingBy: c.meetingBy,
      participants: c.status === "draft" || c.status === "scheduled" ? c.participantIds.length : rs.length,
      completed: rs.filter((r) => r.completedAt).length,
    };
  });
}

export interface SideState {
  submittedAt: string | null;
  started: boolean;
}

export interface AdminReviewRow {
  reviewId: string;
  employeeId: string;
  employeeName: string;
  managerId: string | null;
  managerName: string | null;
  self: SideState;
  manager: SideState;
  chip: Chip;
  slack: { text: string; failed: boolean } | null;
  canOpen: boolean;
  cancelled: boolean;
  completed: boolean;
  pending: boolean;
}

export interface AdminCampaignData {
  campaign: Campaign & { kindLabel: string; createdByName: string | null };
  rows: AdminReviewRow[];
  participants: { userId: string; name: string; hasManager: boolean }[];
  stats: { total: number; self: number; manager: number; completed: number };
}

const NOTIFICATION_LABELS: Record<string, string> = {
  invite_employee: "Invited",
  invite_manager: "Manager invited",
  reminder_employee: "Reminder",
  reminder_manager: "Manager reminder",
  ready: "Both notified",
  completed: "Summary sent",
};

export async function loadAdminCampaign(ctx: ReviewsContext, campaignId: string): Promise<AdminCampaignData | null> {
  const { viewer, members } = ctx;
  const campaign = (await listCampaigns()).find((c) => c.id === campaignId);
  if (!campaign) return null;
  const [reviews, notifications] = await Promise.all([listReviews({ campaignIds: [campaignId] }), listNotifications(campaignId)]);

  const rows = reviews
    .map((r): AdminReviewRow => {
      const notes = notifications.filter((n) => n.reviewId === r.id);
      const failure = notes.find((n) => !n.sentAt && n.error);
      const last = notes.find((n) => n.sentAt && (n.kind.endsWith("employee") || n.kind === "ready" || n.kind === "completed")) ?? notes.find((n) => n.sentAt);
      const role = roleFor(viewer, r, currentManagerOf(members, r.employeeId));
      return {
        reviewId: r.id,
        employeeId: r.employeeId,
        employeeName: nameOf(members, r.employeeId) || "Unknown",
        managerId: r.managerId,
        managerName: nameOf(members, r.managerId) || null,
        self: { submittedAt: r.selfSubmittedAt, started: sideStarted(r.selfAnswers) },
        manager: { submittedAt: r.managerSubmittedAt, started: sideStarted(r.managerAnswers) },
        chip: chipFor(r, "neutral", members),
        slack: failure
          ? { text: `${failure.recipientId === r.employeeId ? "" : `${firstName(nameOf(members, failure.recipientId))}: `}failed (${failure.error})`, failed: true }
          : last
            ? { text: `${NOTIFICATION_LABELS[last.kind] ?? "Sent"} ${formatShort(last.sentAt)}${last.key.startsWith("test:") ? " (test)" : ""}`, failed: false }
            : null,
        canOpen: role === "employee" || role === "manager" || role === "hr",
        cancelled: !!r.cancelledAt,
        completed: !!r.completedAt,
        pending: !r.cancelledAt && !r.completedAt,
      };
    })
    .sort((a, b) => a.employeeName.localeCompare(b.employeeName));

  const live = reviews.filter((r) => !r.cancelledAt);
  return {
    campaign: { ...campaign, kindLabel: KIND_LABELS[campaign.kind], createdByName: nameOf(members, campaign.createdBy) || null },
    rows,
    participants: campaign.participantIds.map((id) => {
      const m = members.find((x) => x.userId === id);
      return { userId: id, name: m?.name ?? "Unknown", hasManager: !!m?.managerId };
    }),
    stats: {
      total: live.length,
      self: live.filter((r) => r.selfSubmittedAt).length,
      manager: live.filter((r) => r.managerSubmittedAt).length,
      completed: live.filter((r) => r.completedAt).length,
    },
  };
}

export { canAdmin };
