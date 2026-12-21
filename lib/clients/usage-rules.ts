// Barèmes de l'usage plateforme, communs au score du compte (adoption.ts) et à
// celui d'un programme (platform-programs.ts) : une règle changée ici change aux
// deux endroits. Pur, importable côté navigateur. Doc : health-score.md §3.

export const SCORE_RULES = {
  // % des inscrits qui ont démarré : 100 dès full.
  started: { full: 80, weight: 60 },
  // Jours avant la 1re session : 100 jusqu'à full, 0 à partir de zero.
  first_session: { full: 14, zero: 45, weight: 20 },
  // Sessions par user démarré : 100 dès share x les sessions prévues par coaché,
  // à défaut le nombre supposé du type.
  sessions: { share: 0.8, assumed: { human: 6, ai: 5 }, weight: 20 },
  // % arrêtés après une session, parmi les démarrés.
  stopped: { full: 5, zero: 30, weight: 15 },
} as const;

export const clamp = (n: number, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, n));

/** Note linéaire : `good` (ou mieux) = 100, `bad` (ou pire) = 0. */
export function linear(x: number, bad: number, good: number): number {
  if (good > bad) return Math.round(clamp(((x - bad) / (good - bad)) * 100));
  return Math.round(clamp(((bad - x) / (bad - good)) * 100));
}
