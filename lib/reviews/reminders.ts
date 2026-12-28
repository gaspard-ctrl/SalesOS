/**
 * Calcul des rappels (fonctions pures, testées par scripts/check-reviews.mts).
 *
 * Les jours de rappel sont relatifs à une échéance (défaut -3, 0, +3) :
 * échéance des évaluations pour remplir son côté, échéance des 1:1 pour clore.
 * À chaque passage on retient le DERNIER palier atteint : un palier tombé un
 * week-end part le lundi, et un passage manqué n'envoie pas deux rappels.
 * Un palier antérieur ou égal au jour d'ouverture est ignoré (l'invitation
 * vient de partir).
 */

import { addDays } from "./dates";

export function dueReminderOffset(deadline: string, offsets: number[], today: string, opensOn: string): number | null {
  let best: number | null = null;
  for (const o of [...offsets].sort((a, b) => a - b)) {
    const d = addDays(deadline, o);
    if (d <= today && d > opensOn) best = o;
  }
  return best;
}
