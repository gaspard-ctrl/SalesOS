/**
 * Ouvre le DM du bot avec un utilisateur CoachelloHQ : users.slack_user_id,
 * sinon recherche Slack par email. Partagé par les Agents (lib/agents/slack.ts)
 * et Reviews (lib/reviews/notify.ts), qui formulent chacun leur message d'erreur.
 */

import { db } from "@/lib/db";
import { lookupSlackIdByEmail } from "@/lib/slack/lookup";

export type SlackDmFailure = "not_configured" | "no_slack_account" | "open_failed";

export class SlackDmError extends Error {
  readonly reason: SlackDmFailure;
  readonly slackError: string | null;
  constructor(reason: SlackDmFailure, message: string, slackError: string | null = null) {
    super(message);
    this.reason = reason;
    this.slackError = slackError;
  }
}

export async function openUserDm(userId: string): Promise<string> {
  const token = process.env.SLACK_BOT_TOKEN;
  if (!token) throw new SlackDmError("not_configured", "Slack is not configured (SLACK_BOT_TOKEN missing).");
  const { data: user } = await db.from("users").select("email, slack_user_id").eq("id", userId).maybeSingle();
  const memberId = (user?.slack_user_id as string | null) || (user?.email ? await lookupSlackIdByEmail(user.email as string) : null);
  if (!memberId) throw new SlackDmError("no_slack_account", "No Slack account found for this person.");
  const res = await fetch("https://slack.com/api/conversations.open", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify({ users: memberId }),
  });
  const dm = (await res.json()) as { ok: boolean; error?: string; channel?: { id?: string } };
  if (!dm.ok || !dm.channel?.id) {
    throw new SlackDmError("open_failed", `Could not open the Slack DM (${dm.error ?? "unknown error"}).`, dm.error ?? null);
  }
  return dm.channel.id;
}
