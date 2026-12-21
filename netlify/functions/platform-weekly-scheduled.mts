import type { Config } from "@netlify/functions";

/**
 * Chaque lundi à 03:00 UTC (04:00 Paris l'hiver) : programmes, fenêtres de dates et ratings des entreprises plateforme reliées à un client, plus HubSpot (dates du contrat, effectif, deals d'expansion). Recalcule les scores d'usage et le health, une heure avant le refresh des fiches (clients-weekly-refresh-scheduled).
 * Le travail tourne dans platform-sync-background (lib/platform/sync.ts).
 */
export default async () => {
  const siteUrl = process.env.URL || process.env.SITE_URL;
  const secret = process.env.INTERNAL_SECRET;
  if (!siteUrl || !secret) {
    console.error("[platform-weekly] missing URL or INTERNAL_SECRET");
    return;
  }
  try {
    await fetch(`${siteUrl}/.netlify/functions/platform-sync-background`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-internal-secret": secret },
      body: JSON.stringify({ kind: "weekly" }),
      signal: AbortSignal.timeout(5000),
    });
    console.log("[platform-weekly] dispatched");
  } catch (e) {
    console.error("[platform-weekly] dispatch failed:", e instanceof Error ? e.message : e);
  }
};

export const config: Config = {
  schedule: "0 3 * * 1",
};
