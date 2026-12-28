/**
 * Messages Slack de People (DM du bot). Jamais de contenu d'entretien : noms,
 * campagne, dates et un bouton vers la page.
 *
 * - Mode (réglage de l'admin) : off = rien ne part ; test = tout part au
 *   créateur de la campagne, préfixé du vrai destinataire ; on = envoi réel.
 * - Idempotence : une clé par review et par message (review_notifications),
 *   réservée avant l'envoi et préfixée par le mode. Un manager reçoit UN DM
 *   pour toute son équipe : on réserve la clé de chaque report, puis on envoie
 *   un seul message listant ceux qui n'avaient pas encore été annoncés.
 */

import { postMessage, type SlackBlock } from "@/lib/slack/api";
import { openUserDm, SlackDmError } from "@/lib/slack/dm";
import { stripEmDashes } from "@/lib/no-em-dash";
import { dueStatus, formatDay } from "./dates";
import { fillMessage, messageTemplate, slackEscape } from "./message-text";
import { dueReminderOffset } from "./reminders";
import { bothSubmitted } from "./status";
import { claimNotification, finishNotification } from "./store";
import { openLabel } from "./templates";
import type { Campaign, Member, MessageKey, Review, Settings } from "./types";

export function appUrl(): string {
  return (process.env.NEXT_PUBLIC_APP_URL || process.env.URL || "").replace(/\/$/, "");
}
const reviewUrl = (id: string) => `${appUrl()}/people/r/${id}`;
const teamUrl = () => `${appUrl()}/people/team`;

export interface NotifyCtx {
  settings: Settings;
  members: Member[];
}

export interface SendSummary {
  sent: number;
  failed: number;
  errors: string[];
}

const empty = (): SendSummary => ({ sent: 0, failed: 0, errors: [] });

function nameOf(ctx: NotifyCtx, id: string | null): string {
  return ctx.members.find((m) => m.userId === id)?.name ?? "";
}
const firstName = (name: string) => name.split(/\s+/)[0] ?? name;

function list(names: string[]): string {
  return names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

interface Outgoing {
  key: MessageKey;
  to: string;
  vars: Record<string, string>;
  lines?: string[];
  extra?: string;
  note?: string | null;
  button: { label: string; url: string };
}

function buildBlocks(m: Outgoing, ctx: NotifyCtx, testFor: string | null): { text: string; blocks: SlackBlock[] } {
  const body = fillMessage(messageTemplate(m.key, ctx.settings.messages), { first_name: firstName(nameOf(ctx, m.to)), ...m.vars });
  const blocks: SlackBlock[] = [];
  if (testFor) blocks.push({ type: "context", elements: [{ type: "mrkdwn", text: `:test_tube: *Test* · would go to ${slackEscape(testFor)}` }] });
  blocks.push({ type: "section", text: { type: "mrkdwn", text: body } });
  if (m.lines?.length) {
    blocks.push({ type: "section", text: { type: "mrkdwn", text: m.lines.map((l) => `• ${slackEscape(stripEmDashes(l))}`).join("\n") } });
  }
  if (m.extra) blocks.push({ type: "section", text: { type: "mrkdwn", text: stripEmDashes(m.extra) } });
  if (m.note?.trim()) blocks.push({ type: "context", elements: [{ type: "mrkdwn", text: slackEscape(stripEmDashes(m.note.trim())) }] });
  if (/^https?:\/\//.test(m.button.url)) {
    blocks.push({ type: "actions", elements: [{ type: "button", text: { type: "plain_text", text: m.button.label }, url: m.button.url, style: "primary" }] });
  }
  const text = [body, ...(m.lines ?? []).map((l) => `• ${l}`)].join("\n").replace(/\*/g, "");
  return { text: testFor ? `[Test, would go to ${testFor}] ${text}` : text, blocks };
}

async function post(to: string, text: string, blocks: SlackBlock[]): Promise<{ ok: true; ts: string } | { ok: false; error: string }> {
  try {
    const channel = await openUserDm(to);
    const res = await postMessage({ channel, text, blocks });
    return { ok: true, ts: res.ts };
  } catch (e) {
    if (e instanceof SlackDmError && e.reason === "no_slack_account") return { ok: false, error: "No Slack account" };
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * Réserve les clés, envoie un seul message pour celles obtenues, solde les
 * clés. `build` reçoit les reviews réellement à annoncer.
 */
async function deliver(args: {
  ctx: NotifyCtx;
  kind: string;
  campaign: Campaign;
  recipientId: string;
  keys: { key: string; reviewId: string }[];
  build: (reviewIds: string[]) => Outgoing;
  summary: SendSummary;
}): Promise<void> {
  const { ctx, campaign, summary } = args;
  const mode = ctx.settings.slackMode;
  if (mode === "off") return;
  const claimed: { key: string; reviewId: string; attempts: number }[] = [];
  for (const k of args.keys) {
    const key = `${mode}:${k.key}`;
    const c = await claimNotification(key, { kind: args.kind, campaignId: campaign.id, reviewId: k.reviewId, recipientId: args.recipientId });
    if (c.claimed) claimed.push({ key, reviewId: k.reviewId, attempts: c.attempts });
  }
  if (!claimed.length) return;

  const msg = args.build(claimed.map((c) => c.reviewId));
  // Mode test : jamais de DM à la vraie personne, tout part au créateur de la campagne.
  const dest = mode === "test" ? campaign.createdBy : msg.to;
  const result = dest
    ? await (async () => {
        const { text, blocks } = buildBlocks(msg, ctx, mode === "test" ? nameOf(ctx, msg.to) : null);
        return post(dest, text, blocks);
      })()
    : { ok: false as const, error: "Test mode: the campaign has no creator to send to" };

  for (const c of claimed) await finishNotification(c.key, c.attempts, result.ok ? { ok: true, ts: result.ts } : result);
  if (result.ok) summary.sent += 1;
  else {
    summary.failed += 1;
    summary.errors.push(`${nameOf(ctx, msg.to) || "Someone"}: ${result.error}`);
  }
}

const active = (reviews: Review[]) => reviews.filter((r) => !r.cancelledAt);

function byManager(reviews: Review[]): Map<string, Review[]> {
  const map = new Map<string, Review[]>();
  for (const r of reviews) {
    if (!r.managerId) continue;
    map.set(r.managerId, [...(map.get(r.managerId) ?? []), r]);
  }
  return map;
}

/** Invitations : chaque salarié, puis un DM par manager pour ses reports pas encore annoncés. */
export async function sendInvites(campaign: Campaign, reviews: Review[], ctx: NotifyCtx): Promise<SendSummary> {
  const summary = empty();
  const rs = active(reviews).filter((r) => !r.completedAt);
  for (const r of rs) {
    if (r.selfSubmittedAt) continue;
    await deliver({
      ctx,
      kind: "invite_employee",
      campaign,
      recipientId: r.employeeId,
      keys: [{ key: `inv:${r.id}:employee`, reviewId: r.id }],
      summary,
      build: () => ({
        key: "invite_employee",
        to: r.employeeId,
        vars: { campaign: campaign.name, due_date: formatDay(campaign.dueOn), manager_name: firstName(nameOf(ctx, r.managerId)) || "Your manager" },
        note: campaign.intro,
        button: { label: openLabel(campaign.kind), url: reviewUrl(r.id) },
      }),
    });
  }
  for (const [managerId, team] of byManager(rs.filter((r) => !r.managerSubmittedAt))) {
    await deliver({
      ctx,
      kind: "invite_manager",
      campaign,
      recipientId: managerId,
      // Clé par review ET par manager : une review réassignée annonce le nouveau manager.
      keys: team.map((r) => ({ key: `inv:${r.id}:manager:${managerId}`, reviewId: r.id })),
      summary,
      build: (ids) => ({
        key: "invite_manager",
        to: managerId,
        vars: {
          campaign: campaign.name,
          team: list(team.filter((r) => ids.includes(r.id)).map((r) => firstName(nameOf(ctx, r.employeeId)))),
          due_date: formatDay(campaign.dueOn),
          meeting_by: formatDay(campaign.meetingBy),
        },
        note: campaign.intro,
        button: { label: "Open my team", url: teamUrl() },
      }),
    });
  }
  return summary;
}

/** Les deux côtés sont envoyés : DM aux deux, avec l'étape suivante de chacun. */
export async function sendReady(campaign: Campaign, r: Review, ctx: NotifyCtx): Promise<SendSummary> {
  const summary = empty();
  const emp = firstName(nameOf(ctx, r.employeeId));
  const mgr = firstName(nameOf(ctx, r.managerId)) || "your manager";
  await deliver({
    ctx,
    kind: "ready",
    campaign,
    recipientId: r.employeeId,
    keys: [{ key: `ready:${r.id}:employee`, reviewId: r.id }],
    summary,
    build: () => ({
      key: "ready",
      to: r.employeeId,
      vars: { campaign: campaign.name },
      extra: `You can now read ${slackEscape(mgr)}'s assessment before your 1:1.`,
      button: { label: "Open the review", url: reviewUrl(r.id) },
    }),
  });
  if (r.managerId) {
    const managerId = r.managerId;
    await deliver({
      ctx,
      kind: "ready",
      campaign,
      recipientId: managerId,
      keys: [{ key: `ready:${r.id}:manager`, reviewId: r.id }],
      summary,
      build: () => ({
        key: "ready",
        to: managerId,
        vars: { campaign: campaign.name },
        extra: `${slackEscape(emp)}'s self-assessment is in too. Hold your 1:1 and complete the review by *${formatDay(campaign.meetingBy)}*.`,
        button: { label: "Open the review", url: reviewUrl(r.id) },
      }),
    });
  }
  return summary;
}

/** Le manager a clos la review après le 1:1 : DM au salarié. */
export async function sendCompleted(campaign: Campaign, r: Review, ctx: NotifyCtx): Promise<SendSummary> {
  const summary = empty();
  await deliver({
    ctx,
    kind: "completed",
    campaign,
    recipientId: r.employeeId,
    keys: [{ key: `done:${r.id}`, reviewId: r.id }],
    summary,
    build: () => ({
      key: "completed",
      to: r.employeeId,
      vars: { campaign: campaign.name, manager_name: firstName(nameOf(ctx, r.managerId)) || "Your manager" },
      button: { label: "Read my review", url: reviewUrl(r.id) },
    }),
  });
  return summary;
}

/**
 * Rappels d'une campagne ouverte. Planifiés (passage quotidien) : au dernier
 * palier atteint, une fois par palier. Manuels (bouton de l'admin) : tout de
 * suite, une fois par jour au plus.
 */
export async function sendReminders(
  campaign: Campaign,
  reviews: Review[],
  today: string,
  ctx: NotifyCtx,
  opts: { manual?: boolean } = {},
): Promise<SendSummary> {
  const summary = empty();
  const dueTag = opts.manual ? `now${today}` : dueReminderOffset(campaign.dueOn, campaign.reminderDays, today, campaign.opensOn);
  const meetTag = opts.manual ? `now${today}` : dueReminderOffset(campaign.meetingBy, campaign.reminderDays, today, campaign.opensOn);
  const rs = active(reviews).filter((r) => !r.completedAt);

  for (const r of rs) {
    if (r.selfSubmittedAt || dueTag === null) continue;
    await deliver({
      ctx,
      kind: "reminder_employee",
      campaign,
      recipientId: r.employeeId,
      keys: [{ key: `rem:${r.id}:employee:${dueTag}`, reviewId: r.id }],
      summary,
      build: () => ({
        key: "reminder_employee",
        to: r.employeeId,
        vars: { campaign: campaign.name, due_status: dueStatus(campaign.dueOn, today) },
        button: { label: openLabel(campaign.kind), url: reviewUrl(r.id) },
      }),
    });
  }

  for (const [managerId, team] of byManager(rs)) {
    const items: { key: string; reviewId: string; line: string }[] = [];
    for (const r of team) {
      const who = firstName(nameOf(ctx, r.employeeId));
      if (!r.managerSubmittedAt && dueTag !== null) {
        items.push({ key: `rem:${r.id}:manager:${dueTag}`, reviewId: r.id, line: `${who}: your assessment, ${dueStatus(campaign.dueOn, today)}` });
      } else if (bothSubmitted(r) && meetTag !== null) {
        items.push({
          key: `rem:${r.id}:complete:${meetTag}`,
          reviewId: r.id,
          line: `${who}: hold the 1:1 and complete the review, ${dueStatus(campaign.meetingBy, today)}`,
        });
      }
    }
    if (!items.length) continue;
    await deliver({
      ctx,
      kind: "reminder_manager",
      campaign,
      recipientId: managerId,
      keys: items.map((i) => ({ key: i.key, reviewId: i.reviewId })),
      summary,
      build: (ids) => ({
        key: "reminder_manager",
        to: managerId,
        vars: { campaign: campaign.name },
        lines: items.filter((i) => ids.includes(i.reviewId)).map((i) => i.line),
        button: { label: "Open my team", url: teamUrl() },
      }),
    });
  }
  return summary;
}

/** "Send me a test" de l'admin : le texte actuel du message, avec des valeurs d'exemple, en DM à soi. */
export async function sendTestMessage(key: MessageKey, toUserId: string, ctx: NotifyCtx): Promise<{ ok: true } | { ok: false; error: string }> {
  const sample: Outgoing = {
    key,
    to: toUserId,
    vars: { campaign: "Q2 2027 check-in", due_date: "Fri 10 Jul", meeting_by: "Fri 24 Jul", manager_name: "Hugo", team: "Camille, Inès and Tom", due_status: "due today" },
    lines: key === "reminder_manager" ? ["Inès: your assessment, due today", "Camille: hold the 1:1 and complete the review, due Fri 24 Jul"] : undefined,
    extra: key === "ready" ? "You can now read Hugo's assessment before your 1:1." : undefined,
    button: { label: "Open People", url: `${appUrl()}/people` },
  };
  const { text, blocks } = buildBlocks(sample, ctx, null);
  const res = await post(toUserId, `[Test] ${text}`, [{ type: "context", elements: [{ type: "mrkdwn", text: ":test_tube: *Test message* with sample values" }] }, ...blocks]);
  return res.ok ? { ok: true } : res;
}
