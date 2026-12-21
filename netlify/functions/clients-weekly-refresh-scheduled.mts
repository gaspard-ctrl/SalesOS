import type { Config } from "@netlify/functions";

/**
 * Cron des clients, 04:00 UTC. Le lundi : toutes les fiches, l'équipe démarre la
 * semaine avec des données à jour (Claap, HubSpot, Slack, news, Next actions).
 * Les autres jours : seulement les fiches dont le dernier refresh a échoué, en
 * tout ou partie (crédit IA épuisé le 2026-12-21 : 22 fiches seraient restées
 * figées jusqu'au lundi suivant). Aucune en échec = rien n'est lancé.
 *
 * Déclencheur léger : il POST vers la Background Function qui fait la synchro
 * billing puis lance un refresh par client. Un scheduled function classique ne
 * tiendrait pas la durée.
 */
export default async () => {
  const siteUrl = process.env.URL || process.env.SITE_URL;
  const internalSecret = process.env.INTERNAL_SECRET;
  if (!siteUrl || !internalSecret) {
    console.error("[clients-weekly-refresh] missing URL/SITE_URL or INTERNAL_SECRET");
    return;
  }

  const mode = new Date().getUTCDay() === 1 ? "all" : "failed";
  try {
    const res = await fetch(`${siteUrl}/.netlify/functions/clients-weekly-refresh-background`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-internal-secret": internalSecret },
      body: JSON.stringify({ mode }),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok && res.status !== 202) {
      console.error(`[clients-weekly-refresh] trigger HTTP ${res.status}`);
    } else {
      console.log(`[clients-weekly-refresh] background triggered (${mode})`);
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (!msg.includes("aborted") && !msg.includes("timeout")) {
      console.error("[clients-weekly-refresh] trigger failed:", msg);
    }
  }
};

export const config: Config = {
  schedule: "0 4 * * *", // chaque jour, 04:00 UTC (complet le lundi)
};
