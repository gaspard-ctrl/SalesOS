import type { Config } from "@netlify/functions";

/**
 * People (/people) : passage quotidien des jours ouvrés. Ouvre les campagnes
 * programmées dont le jour est venu, rattrape les invitations Slack pas encore
 * parties et envoie les rappels dus (lib/reviews/tick.ts).
 *
 * Lancé à 7h00, 7h30... 9h30 UTC : la route n'agit qu'à partir de 9h Paris
 * (heure d'été comme d'hiver) et ne renvoie jamais deux fois le même message,
 * donc les passages suivants de la journée ne font rien de plus.
 */
export default async () => {
  const siteUrl = process.env.URL || process.env.SITE_URL;
  const cronSecret = process.env.CRON_SECRET;
  if (!siteUrl || !cronSecret) {
    console.error("[reviews-tick] missing URL/SITE_URL or CRON_SECRET");
    return;
  }

  const t0 = Date.now();
  try {
    const res = await fetch(`${siteUrl}/api/reviews/cron/tick`, {
      method: "POST",
      headers: { authorization: `Bearer ${cronSecret}`, "content-type": "application/json" },
      body: JSON.stringify({}),
    });
    const text = await res.text();
    if (!res.ok) {
      console.error(`[reviews-tick] HTTP ${res.status}:`, text.slice(0, 500));
      return;
    }
    console.log(`[reviews-tick] done in ${Date.now() - t0}ms: ${text.slice(0, 300)}`);
  } catch (e) {
    console.error("[reviews-tick] fatal:", e instanceof Error ? e.message : e);
  }
};

export const config: Config = {
  schedule: "0,30 7-9 * * 1-5", // jours ouvrés, la route agit à partir de 9h Paris
};
