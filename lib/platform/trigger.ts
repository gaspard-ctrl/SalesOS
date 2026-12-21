import { runPlatformJob } from "./sync";
import type { RunKind } from "./store";

// Lance un job de collecte plateforme : inline en local (pas de background
// functions), via la Background Function Netlify en prod (le lot d'un client
// enchaîne ~15 appels, et le 1er appel "programs" peut prendre 25 s à froid).
// Fire-and-forget : l'onglet Usage se met à jour quand clients.adoption change.
export async function triggerPlatformJob(
  origin: string,
  payload: { kind: RunKind; clientId?: string; by?: string | null },
): Promise<"inline" | "background"> {
  const isNetlifyEnv = !!(process.env.NETLIFY || process.env.URL || process.env.DEPLOY_URL);
  if (!isNetlifyEnv) {
    void runPlatformJob(payload.kind, { clientId: payload.clientId, by: payload.by }).catch((e) => {
      console.error(`[platform/${payload.kind}] inline run failed:`, e instanceof Error ? e.message : e);
    });
    return "inline";
  }
  const internalSecret = process.env.INTERNAL_SECRET;
  if (!internalSecret) throw new Error("INTERNAL_SECRET missing");
  try {
    const res = await fetch(`${origin}/.netlify/functions/platform-sync-background`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-internal-secret": internalSecret },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok && res.status !== 202) {
      const text = await res.text().catch(() => "");
      console.error(`[platform/${payload.kind}] bg trigger ${res.status}:`, text.slice(0, 200));
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (!msg.includes("aborted") && !msg.includes("timeout")) console.error(`[platform/${payload.kind}] bg trigger failed:`, msg);
  }
  return "background";
}
