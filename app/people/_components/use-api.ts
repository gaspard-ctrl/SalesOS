"use client";

// Appels aux routes /api/reviews depuis les composants client : erreur
// affichée en toast (message de la route), rafraîchissement de la page
// serveur après une écriture réussie.

import { useCallback, useState } from "react";
import { useRouter } from "next/navigation";
import { useToast } from "@/components/ui/toast";

export type ApiResult = { ok?: boolean; error?: string; missing?: string[]; slack?: { sent: number; failed: number; errors: string[] } | null; slackMode?: string } & Record<
  string,
  unknown
>;

export function useReviewsApi() {
  const router = useRouter();
  const { toast } = useToast();
  const [busy, setBusy] = useState<string | null>(null);

  const call = useCallback(
    async (key: string, url: string, method: string, body?: unknown, opts: { refresh?: boolean; success?: string; quiet?: boolean } = {}): Promise<ApiResult | null> => {
      setBusy(key);
      try {
        const res = await fetch(url, {
          method,
          headers: { "content-type": "application/json" },
          body: body === undefined ? undefined : JSON.stringify(body),
        });
        const json = ((await res.json().catch(() => ({}))) ?? {}) as ApiResult;
        if (!res.ok) {
          if (!opts.quiet) toast(json.error ?? "Something went wrong. Try again in a moment.", "error");
          return { ...json, ok: false };
        }
        if (opts.success) toast(opts.success, "success");
        if (opts.refresh !== false) router.refresh();
        return { ...json, ok: true };
      } catch {
        if (!opts.quiet) toast("Network error. Check your connection and try again.", "error");
        return null;
      } finally {
        setBusy(null);
      }
    },
    [router, toast],
  );

  const refresh = useCallback(() => router.refresh(), [router]);
  return { call, busy, toast, refresh };
}

/** Phrase de toast sur ce que Slack a fait (selon le mode). */
export function slackSentence(r: ApiResult | null): string {
  if (!r) return "";
  if (r.slackMode === "off") return " Slack is off: no message was sent.";
  const s = r.slack;
  if (!s) return "";
  const sent = s.sent ? ` ${s.sent} Slack message${s.sent > 1 ? "s" : ""} sent${r.slackMode === "test" ? " to you (test mode)" : ""}.` : "";
  const failed = s.failed ? ` ${s.failed} failed: ${s.errors.slice(0, 2).join("; ")}.` : "";
  return sent + failed;
}
