// Chargement des données d'une page /people : la migration absente devient un
// message explicite (SetupNotice), toute autre erreur remonte (page d'erreur).
// Le JSX se construit hors du try/catch (règle react-hooks/error-boundaries).

import { ReviewsSetupError } from "@/lib/reviews/types";

export async function safeLoad<T>(fn: () => Promise<T>): Promise<{ data: T; setupError: null } | { data: null; setupError: string }> {
  try {
    return { data: await fn(), setupError: null };
  } catch (e) {
    if (e instanceof ReviewsSetupError) return { data: null, setupError: e.message };
    throw e;
  }
}
