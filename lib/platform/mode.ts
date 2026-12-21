// Mode de l'usage plateforme (réglage platform_adoption, guide_defaults
// hubspot_cutover, "on" par défaut depuis le 2026-12-11). Lecture en échec =
// "shadow" : la collecte continue et le score affiché reste la relation seule.

import { getCutoverSetting } from "@/lib/hubspot/cutover";
import type { AdoptionMode } from "@/lib/clients/adoption-types";

export async function loadAdoptionMode(): Promise<AdoptionMode> {
  try {
    return await getCutoverSetting("platform_adoption");
  } catch (e) {
    console.warn("[platform/mode] setting unreadable, using shadow:", e instanceof Error ? e.message : e);
    return "shadow";
  }
}

/** L'usage est-il visible pour cet utilisateur ? off : personne ; shadow : admins ; on : tous. */
export function adoptionVisible(mode: AdoptionMode, isAdmin: boolean): boolean {
  return mode === "on" || (mode === "shadow" && isAdmin);
}
