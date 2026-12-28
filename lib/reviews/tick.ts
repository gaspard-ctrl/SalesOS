/**
 * Passage quotidien de People (cron des jours ouvrés, à partir de 9h Paris) :
 * ouvre les campagnes programmées dont le jour est venu, rattrape les
 * invitations pas encore parties (échec Slack, campagne ouverte en mode Off
 * puis passée en On) et envoie les rappels dus. Idempotent : relancé deux fois
 * le même jour, il n'envoie rien de plus.
 */

import { openCampaign } from "./campaigns";
import { isWeekend, parisHour, todayParis } from "./dates";
import { sendInvites, sendReminders, type SendSummary } from "./notify";
import { listCampaigns, listReviews, loadMembers, loadSettings } from "./store";

export interface TickResult {
  today: string;
  skipped: string | null;
  mode: string | null;
  opened: string[];
  sent: number;
  failed: number;
  errors: string[];
}

export async function runReviewsTick(opts: { force?: boolean; now?: Date } = {}): Promise<TickResult> {
  const now = opts.now ?? new Date();
  const today = todayParis(now);
  const result: TickResult = { today, skipped: null, mode: null, opened: [], sent: 0, failed: 0, errors: [] };
  if (!opts.force) {
    if (isWeekend(today)) return { ...result, skipped: "weekend" };
    if (parisHour(now) < 9) return { ...result, skipped: "before 9:00 Paris" };
  }

  const [settings, members, campaigns] = await Promise.all([loadSettings(), loadMembers(), listCampaigns()]);
  const ctx = { settings, members };
  result.mode = settings.slackMode;
  const add = (s: SendSummary) => {
    result.sent += s.sent;
    result.failed += s.failed;
    result.errors.push(...s.errors);
  };

  for (const c of campaigns.filter((x) => x.status === "scheduled" && x.opensOn <= today)) {
    try {
      const opened = await openCampaign(c.id, ctx, today);
      result.opened.push(c.name);
      add(opened.summary);
    } catch (e) {
      result.errors.push(`${c.name}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  const open = (await listCampaigns()).filter((c) => c.status === "open");
  for (const c of open) {
    const reviews = await listReviews({ campaignIds: [c.id] });
    add(await sendInvites(c, reviews, ctx));
    add(await sendReminders(c, reviews, today, ctx));
  }
  return result;
}
