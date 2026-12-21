// Adresse de l'équipe (coachello.io, coachello.ai...). Module à part, sans
// import : lu aussi bien par lib/hubspot.ts que par des modules importés côté
// navigateur (lib/clients/health.ts).
export function isCoachelloEmail(email: string | null | undefined): boolean {
  return !!email && /@coachello\./i.test(email);
}
