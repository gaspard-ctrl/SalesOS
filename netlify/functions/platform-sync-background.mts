// Collecte de l'usage plateforme (lib/platform/sync.ts) : snapshot nocturne,
// lot du lundi, ou refresh d'un client. Déclenchée par
// platform-nightly-scheduled, platform-weekly-scheduled et le bouton
// "Refresh usage" de la fiche (lib/platform/trigger.ts).
import { runPlatformJob } from "../../lib/platform/sync";
import type { RunKind } from "../../lib/platform/store";

export const config = { type: "background" };

const KINDS: RunKind[] = ["nightly", "weekly", "manual"];

export default async (req: Request) => {
  const internalSecret = process.env.INTERNAL_SECRET;
  if (!internalSecret || req.headers.get("x-internal-secret") !== internalSecret) {
    console.error("[platform-sync-bg] unauthorized");
    return;
  }
  const body = (await req.json().catch(() => ({}))) as { kind?: string; clientId?: string; by?: string | null };
  const kind = KINDS.find((k) => k === body.kind);
  if (!kind) {
    console.error("[platform-sync-bg] unknown kind:", body.kind);
    return;
  }
  try {
    const res = await runPlatformJob(kind, { clientId: body.clientId, by: body.by ?? null });
    console.log(`[platform-sync-bg] ${kind} ${res.status}: ${res.calls} calls, ${res.clients} clients${res.note ? `, ${res.note}` : ""}${res.errors.length ? `, ${res.errors.length} errors: ${res.errors.slice(0, 3).join(" · ")}` : ""}`);
  } catch (e) {
    console.error(`[platform-sync-bg] ${kind} failed:`, e instanceof Error ? e.message : e);
  }
};
