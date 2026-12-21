import type { Config } from "@netlify/functions";

/**
 * Chaque nuit à 02:00 UTC (03:00 Paris l'hiver) : usage plateforme seulement (2 appels kpi-metrics complets, plus les fenêtres des clients reliés dont l'usage a bougé). Ni IA, ni recalcul du health.
 * Le travail tourne dans platform-sync-background (lib/platform/sync.ts).
 */
export default async () => {
  const siteUrl = process.env.URL || process.env.SITE_URL;
  const secret = process.env.INTERNAL_SECRET;
  if (!siteUrl || !secret) {
    console.error("[platform-nightly] missing URL or INTERNAL_SECRET");
    return;
  }
  try {
    await fetch(`${siteUrl}/.netlify/functions/platform-sync-background`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-internal-secret": secret },
      body: JSON.stringify({ kind: "nightly" }),
      signal: AbortSignal.timeout(5000),
    });
    console.log("[platform-nightly] dispatched");
  } catch (e) {
    console.error("[platform-nightly] dispatch failed:", e instanceof Error ? e.message : e);
  }
};

export const config: Config = {
  schedule: "0 2 * * *",
};
