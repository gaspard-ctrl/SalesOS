// Mode de facturation d'une entreprise plateforme (`subscription_method` de
// kpi-metrics, déjà collecté chaque nuit). Mêmes libellés que l'admin
// dashboard de la plateforme (subscriptionOptions), pour que le CSM retrouve
// les mêmes mots des deux côtés. Pur, sans I/O (importable partout).
//
// Sens (admin dashboard, CompanyInsightsTab et CompanyProfileForm) :
//   - license      : licences achetées d'avance, plafond = credits_total ;
//   - license_used : seules les licences utilisées sont comptées, sans plafond
//                    ni expiration (pas de total) ;
//   - credit       : pack de crédits acheté d'avance ;
//   - credit_lock  : pack de crédits avec une limite fixée sur la plateforme ;
//   - post_billing : facturé après usage, sans plafond (pas de total).
// "mixed" = plusieurs entreprises plateforme reliées avec des modes différents
// (lib/platform/normalize.ts, sumUsage).

export type BillingMode = {
  method: string;
  label: string;
  // Unité affichée : "license" pour les deux modes licence, "credit" sinon.
  unit: "license" | "credit";
  // false = facturé à l'usage : pas de total acheté, donc ni % ni rythme.
  capped: boolean;
  explain: string;
};

const MODES: Record<string, Omit<BillingMode, "method">> = {
  // 1 licence = 1 coaché dans 1 programme pour N séances, consommée à la 1re
  // séance de chaque bloc (Notion "Credits & session entitlements" §6 bis).
  license: { label: "License", unit: "license", capped: true, explain: "Prepaid licenses: 1 license = 1 coachee in 1 program for a set number of sessions, used at the coachee's first session (and again at each new block of sessions). New bookings are blocked when none are left." },
  license_used: { label: "License used", unit: "license", capped: false, explain: "Pay as you go: nothing is blocked, the licenses used (1 per coachee per block of sessions) are counted for billing, with no total and no expiry." },
  credit: { label: "Credit", unit: "credit", capped: true, explain: "Credit pack bought upfront: usage is capped at the credits purchased." },
  credit_lock: { label: "Credit lock", unit: "credit", capped: true, explain: "Credit pack bought upfront, with a credit limit set on the platform." },
  post_billing: { label: "Post billing", unit: "credit", capped: false, explain: "Billed after use: the credits used are invoiced, with no cap, so there is no total to compare with." },
  mixed: { label: "Mixed", unit: "credit", capped: true, explain: "Several platform accounts with different billing methods are added up." },
};

/** null si la plateforme ne donne pas de mode (compte AI seul, pas encore collecté). */
export function billingMode(method: string | null | undefined): BillingMode | null {
  if (!method) return null;
  const m = MODES[method];
  if (m) return { method, ...m };
  // Mode inconnu (ajouté côté plateforme) : affiché tel quel plutôt que caché.
  const label = method.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
  return { method, label, unit: /licen[cs]e/.test(method) ? "license" : "credit", capped: true, explain: `Billing method "${label}" on the platform.` };
}

/** "Licenses" / "Credits" (majuscule) ou "licenses" / "credits". */
export function billingUnit(mode: BillingMode | null, capital = false): string {
  const w = mode?.unit === "license" ? "licenses" : "credits";
  return capital ? w[0].toUpperCase() + w.slice(1) : w;
}
