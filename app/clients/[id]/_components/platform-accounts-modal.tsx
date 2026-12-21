"use client";

import { useEffect, useMemo, useState } from "react";
import useSWR from "swr";
import { Link2, Loader2, Search, Unlink, X } from "lucide-react";
import { COLORS, SHADOWS } from "@/app/clients/_components/theme";
import { useToast } from "@/components/ui/toast";
import type { PlatformCompanyOption } from "@/lib/platform/links";
import { linkPlatformCompany, unlinkPlatformCompany } from "./adoption-client";
import { Tag } from "./ui";

// Modal "Platform accounts" (admin) : relier la fiche à une ou plusieurs
// entreprises de la plateforme Coachello (Enedis + Enedis-Pilot). Suggestions
// par nom en tête, jamais reliées sans un clic. Une entreprise déjà reliée à
// une autre fiche est signalée et non reliable ici.

type Resp = { options: PlatformCompanyOption[]; suggested: number[] };
type StatusResp = {
  mode: string;
  key_configured: boolean;
  cap: number;
  calls_today: number | null;
  runs: Array<{ id: string; kind: string; started_at: string; status: string; calls: number; errors: string[] }>;
  companies: number;
  linked: number;
  unlinked_with_usage: Array<{ company_id: number; name: string; human_users: number | null; ai_users: number | null }>;
  expired_linked: Array<{ company_id: number; name: string }>;
  setup_error: string | null;
};

// Pied de la modal : l'état de la collecte (plan §9, tableau "Platform data").
function PlatformStatus() {
  const { data } = useSWR<StatusResp>("/api/platform/status", fetcher, { revalidateOnFocus: false });
  if (!data) return null;
  const fmt = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Paris" });
  return (
    <div style={{ marginTop: 22, paddingTop: 14, borderTop: `1px solid ${COLORS.line}`, fontSize: 12, color: COLORS.ink2, lineHeight: 1.55 }}>
      <div style={{ fontSize: 11, fontWeight: 600, letterSpacing: "0.05em", textTransform: "uppercase", color: COLORS.ink3, marginBottom: 4 }}>Platform data</div>
      {data.setup_error ? (
        <div style={{ color: COLORS.err }}>{data.setup_error}</div>
      ) : (
        <>
          <div>
            Setting <b>{data.mode}</b> · key {data.key_configured ? "set" : <b style={{ color: COLORS.err }}>missing</b>} · {data.calls_today ?? "-"} of {data.cap} platform calls today · {data.linked} of{" "}
            {data.companies} companies linked
          </div>
          {data.runs.slice(0, 4).map((r) => (
            <div key={r.id} style={{ color: r.status === "ok" ? COLORS.ink2 : r.status === "running" ? COLORS.info : COLORS.warn }}>
              {fmt(r.started_at)} · {r.kind} · {r.status} · {r.calls} calls{r.errors?.length ? ` · ${r.errors[0]}` : ""}
            </div>
          ))}
          {data.unlinked_with_usage.length > 0 && (
            <div style={{ marginTop: 4 }}>
              With usage but linked to no client page: {data.unlinked_with_usage.slice(0, 8).map((c) => c.name).join(", ")}
              {data.unlinked_with_usage.length > 8 ? `, +${data.unlinked_with_usage.length - 8}` : ""}
            </div>
          )}
          {data.expired_linked.length > 0 && <div style={{ color: COLORS.warn }}>Expired on the platform: {data.expired_linked.map((c) => c.name).join(", ")}</div>}
        </>
      )}
    </div>
  );
}

async function fetcher<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? `HTTP ${res.status}`);
  }
  return res.json() as Promise<T>;
}

function users(o: Pick<PlatformCompanyOption, "human_users" | "ai_users">): string {
  const parts: string[] = [];
  if (o.human_users) parts.push(`${o.human_users} human`);
  if (o.ai_users) parts.push(`${o.ai_users} AI`);
  return parts.length ? `${parts.join(", ")} users` : "No enrolled users";
}

export function PlatformAccountsModal({
  clientId,
  clientName,
  onClose,
  onChanged,
}: {
  clientId: string;
  clientName: string;
  onClose: () => void;
  onChanged: () => void;
}) {
  const { toast } = useToast();
  const { data, error, isLoading, mutate } = useSWR<Resp>(`/api/clients/${clientId}/platform-links`, fetcher, { revalidateOnFocus: false });
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState<number | null>(null);
  const [firstRun, setFirstRun] = useState(false);

  async function runFirstSnapshot() {
    setFirstRun(true);
    try {
      const res = await fetch("/api/platform/status", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ run: "nightly" }) });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(json.error ?? `HTTP ${res.status}`);
      toast("Snapshot started. Platform companies appear here in about a minute.", "success");
      setTimeout(() => void mutate(), 60_000);
    } catch (e) {
      toast(e instanceof Error ? e.message : "Could not start the snapshot", "error");
      setFirstRun(false);
    }
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const { linked, suggested, rest } = useMemo(() => {
    const opts = data?.options ?? [];
    const sugg = new Set(data?.suggested ?? []);
    const needle = q.trim().toLowerCase();
    const match = (o: PlatformCompanyOption) => !needle || o.name.toLowerCase().includes(needle) || String(o.company_id) === needle;
    return {
      linked: opts.filter((o) => o.linked_here),
      suggested: opts.filter((o) => sugg.has(o.company_id) && match(o)),
      rest: opts.filter((o) => !o.linked_here && !sugg.has(o.company_id) && match(o)).slice(0, needle ? 60 : 25),
    };
  }, [data, q]);

  async function act(o: PlatformCompanyOption, link: boolean) {
    setBusy(o.company_id);
    try {
      if (link) {
        const res = await linkPlatformCompany(clientId, o.company_id);
        toast(res.collecting ? `${o.name} linked. Collecting its windows, ratings and programs (about a minute).` : `${o.name} linked.`, "success");
      } else {
        await unlinkPlatformCompany(clientId, o.company_id);
        toast(`${o.name} unlinked.`, "success");
      }
      await mutate();
      onChanged();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Could not save", "error");
    } finally {
      setBusy(null);
    }
  }

  const row = (o: PlatformCompanyOption, kind: "linked" | "suggested" | "other") => {
    const takenElsewhere = !!o.linked_client && !o.linked_here;
    return (
      <li key={o.company_id} style={{ display: "flex", alignItems: "center", gap: 10, padding: "10px 0", borderTop: `1px solid ${COLORS.line}` }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
            <span style={{ fontSize: 13.5, fontWeight: 600, color: COLORS.ink0 }}>{o.name}</span>
            <span style={{ fontSize: 11.5, color: COLORS.ink3 }}>#{o.company_id}</span>
            {kind === "suggested" && <Tag tone="info">Name match {Math.round(o.match * 100)}%</Tag>}
            {o.missing_runs >= 2 && <Tag tone="warn">Expired on platform</Tag>}
            {o.excluded && <Tag>{o.excluded_reason ?? "Excluded"}</Tag>}
          </div>
          <div style={{ fontSize: 12, color: COLORS.ink3, marginTop: 2 }}>
            {users(o)}
            {o.subscription_method ? ` · ${o.subscription_method.replace(/_/g, " ")}` : ""}
            {takenElsewhere ? ` · linked to ${o.linked_client?.name}` : ""}
          </div>
        </div>
        {o.linked_here ? (
          <button type="button" className="ch-btn ch-btn-sm" disabled={busy !== null} onClick={() => void act(o, false)}>
            {busy === o.company_id ? <Loader2 size={13} className="animate-spin" /> : <Unlink size={13} />}
            Unlink
          </button>
        ) : (
          <button type="button" className="ch-btn ch-btn-sm ch-btn-primary" disabled={busy !== null || takenElsewhere} title={takenElsewhere ? "Unlink it from the other client first" : undefined} onClick={() => void act(o, true)}>
            {busy === o.company_id ? <Loader2 size={13} className="animate-spin" /> : <Link2 size={13} />}
            Link
          </button>
        )}
      </li>
    );
  };

  const section = (title: string, items: PlatformCompanyOption[], kind: "linked" | "suggested" | "other", empty?: string) => (
    <div style={{ marginTop: 16 }}>
      <div style={{ fontSize: 11, fontWeight: 600, letterSpacing: "0.05em", textTransform: "uppercase", color: COLORS.ink3 }}>{title}</div>
      {items.length === 0 ? (
        empty ? <div style={{ fontSize: 12.5, color: COLORS.ink3, paddingTop: 8 }}>{empty}</div> : null
      ) : (
        <ul style={{ listStyle: "none", margin: "4px 0 0", padding: 0 }}>{items.map((o) => row(o, kind))}</ul>
      )}
    </div>
  );

  return (
    <div role="presentation" onClick={onClose} style={{ position: "fixed", inset: 0, background: "rgba(17,17,24,0.42)", display: "grid", placeItems: "center", padding: 20, zIndex: 80 }}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="platform-accounts-title"
        onClick={(e) => e.stopPropagation()}
        style={{ width: "100%", maxWidth: 620, background: COLORS.bgCard, borderRadius: 16, boxShadow: SHADOWS.pop, padding: 24, maxHeight: "calc(100vh - 40px)", overflowY: "auto" }}
      >
        <div style={{ display: "flex", alignItems: "flex-start", gap: 10 }}>
          <div style={{ flex: 1 }}>
            <h3 id="platform-accounts-title" style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>
              Platform accounts of {clientName}
            </h3>
            <div style={{ fontSize: 12.5, color: COLORS.ink3, marginTop: 3, lineHeight: 1.5 }}>
              Link the Coachello platform companies of this client. Several companies are added up (users and credits), rates are recomputed on the totals.
            </div>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="ch-btn ch-btn-sm ch-btn-ghost" style={{ padding: 4 }}>
            <X size={16} />
          </button>
        </div>

        <label className="ds-input ds-input-sm ds-input-wrap" style={{ marginTop: 16, padding: "7px 11px" }}>
          <Search size={14} style={{ color: COLORS.ink3, flexShrink: 0 }} />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search a platform company or id…" aria-label="Search a platform company" autoFocus />
        </label>

        {isLoading ? (
          <div style={{ display: "flex", alignItems: "center", gap: 8, color: COLORS.ink3, fontSize: 13, marginTop: 18 }}>
            <Loader2 size={14} className="animate-spin" /> Loading platform companies…
          </div>
        ) : error ? (
          <div style={{ color: COLORS.err, fontSize: 13, marginTop: 18 }}>{error instanceof Error ? error.message : "Could not load"}</div>
        ) : (data?.options.length ?? 0) === 0 ? (
          <div style={{ color: COLORS.ink3, fontSize: 13, marginTop: 18, lineHeight: 1.5 }}>
            No platform company known yet. They appear after the first nightly snapshot (03:00 Paris), once the platform API key is set.
            <div style={{ marginTop: 10 }}>
              <button type="button" className="ch-btn ch-btn-sm ch-btn-primary" disabled={firstRun} onClick={() => void runFirstSnapshot()}>
                {firstRun ? <Loader2 size={13} className="animate-spin" /> : null}
                Run the first snapshot now
              </button>
              <span style={{ fontSize: 12, marginLeft: 8 }}>2 calls to the platform, about a minute.</span>
            </div>
          </div>
        ) : (
          <>
            {section("Linked to this client", linked, "linked", "None yet.")}
            {suggested.length > 0 && section("Suggested from the name", suggested, "suggested")}
            {section(q ? "Search results" : "Other platform companies", rest, "other", q ? "No match." : undefined)}
          </>
        )}
        <PlatformStatus />
      </div>
    </div>
  );
}
