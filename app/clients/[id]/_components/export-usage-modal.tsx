"use client";

import { useMemo, useState } from "react";
import useSWR from "swr";
import { Download, Loader2, Search } from "lucide-react";
import { COLORS } from "@/app/clients/_components/theme";
import { Checkbox } from "@/components/ui/checkbox";
import { Modal } from "@/components/ui/modal";
import { useToast } from "@/components/ui/toast";
import type { ExportCompany } from "@/lib/platform/export";
import { downloadPlatformExport, fetcher } from "./adoption-client";
import { Tag } from "./ui";

// Bouton "Export CSV" (onglet Usage d'une fiche, liste /clients) et sa modal :
// choisir les entreprises plateforme, puis un CSV d'une ligne par entreprise
// avec toutes ses données stockées (lib/platform/export.ts). Toutes cochées à
// l'ouverture. La sélection survit à la recherche : le compte du pied de page
// est le total. Un non-admin ne reçoit que les entreprises reliées à une fiche
// (filtre côté serveur).

const users = (c: ExportCompany) =>
  [c.human_users ? `${c.human_users} human` : null, c.ai_users ? `${c.ai_users} AI` : null].filter(Boolean).join(", ") || "No enrolled users";

type ExportClient = { id: string; name: string };

/** `client` : la fiche ouverte, proposée en raccourci dans le choix. */
export function ExportUsageButton({ client, label = "Export CSV" }: { client?: ExportClient; label?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="ch-btn ch-btn-sm" title="Download the platform usage of the companies you choose, one row per company" onClick={() => setOpen(true)}>
        <Download size={13} />
        {label}
      </button>
      {open && <ExportUsageModal client={client} onClose={() => setOpen(false)} />}
    </>
  );
}

function ExportUsageModal({ client, onClose }: { client?: ExportClient; onClose: () => void }) {
  const { toast } = useToast();
  const { data, error, isLoading } = useSWR<{ companies: ExportCompany[] }>("/api/platform/export", fetcher, { revalidateOnFocus: false });
  // null = pas encore touchée : tout est coché.
  const [picked, setPicked] = useState<Set<number> | null>(null);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);

  const all = useMemo(() => data?.companies ?? [], [data]);
  const selected = useMemo(() => picked ?? new Set(all.map((c) => c.company_id)), [picked, all]);
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return all.filter((c) => !needle || c.name.toLowerCase().includes(needle) || String(c.company_id) === needle || c.linked_client?.name.toLowerCase().includes(needle));
  }, [all, q]);

  const linked = all.filter((c) => c.linked_client);
  const here = client ? all.filter((c) => c.linked_client?.id === client.id) : [];
  const shownPicked = shown.filter((c) => selected.has(c.company_id)).length;
  const currentOnly = all.filter((c) => selected.has(c.company_id) && !c.linked_client).length;
  const pick = (list: ExportCompany[]) => setPicked(new Set(list.map((c) => c.company_id)));
  const toggle = (list: ExportCompany[], on: boolean) => {
    const next = new Set(selected);
    for (const c of list) {
      if (on) next.add(c.company_id);
      else next.delete(c.company_id);
    }
    setPicked(next);
  };

  async function onExport() {
    setBusy(true);
    try {
      await downloadPlatformExport([...selected]);
      toast(`${selected.size} ${selected.size > 1 ? "companies" : "company"} exported.`, "success");
      onClose();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Could not export", "error");
    } finally {
      setBusy(false);
    }
  }

  const quick = [
    { label: `All (${all.length})`, list: all },
    ...(linked.length < all.length ? [{ label: `Linked to a client (${linked.length})`, list: linked }] : []),
    ...(client && here.length ? [{ label: `${client.name} only`, list: here }] : []),
    { label: "None", list: [] },
  ];

  return (
    <Modal
      open
      onClose={onClose}
      title="Export platform data"
      description="CSV, one row per platform company, with every figure collected from the platform."
      icon={Download}
      width={620}
      footer={
        <>
          <span style={{ marginRight: "auto", fontSize: 12, color: COLORS.ink2, lineHeight: 1.45 }}>
            {data && (
              <>
                <b style={{ color: COLORS.ink0 }}>{selected.size}</b> of {all.length} companies selected
                {currentOnly > 0 && <span style={{ display: "block", color: COLORS.ink3 }}>{currentOnly} not linked to a client: current figures only</span>}
              </>
            )}
          </span>
          <button type="button" className="ch-btn ch-btn-sm" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="ch-btn ch-btn-sm ch-btn-primary" disabled={busy || selected.size === 0} onClick={() => void onExport()}>
            {busy ? <Loader2 size={13} className="animate-spin" /> : <Download size={13} />}
            Download CSV
          </button>
        </>
      }
    >
      {isLoading ? (
        <div style={{ display: "flex", alignItems: "center", gap: 8, color: COLORS.ink3, fontSize: 13 }}>
          <Loader2 size={14} className="animate-spin" /> Loading platform companies…
        </div>
      ) : error ? (
        <div style={{ color: COLORS.err, fontSize: 13 }}>{error instanceof Error ? error.message : "Could not load the companies"}</div>
      ) : all.length === 0 ? (
        <div style={{ color: COLORS.ink3, fontSize: 13 }}>No platform company to export yet. They appear after the first nightly snapshot (03:00 Paris), once linked to a client page.</div>
      ) : (
        <>
          <label className="ds-input ds-input-sm ds-input-wrap" style={{ padding: "7px 11px" }}>
            <Search size={14} style={{ color: COLORS.ink3, flexShrink: 0 }} />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search a company, a client or an id…" aria-label="Search a platform company" data-autofocus />
          </label>
          <div style={{ display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap", margin: "12px 0 8px", fontSize: 12.5 }}>
            <span style={{ color: COLORS.ink3 }}>Select</span>
            {quick.map((o) => (
              <button key={o.label} type="button" className="ch-link" style={{ fontSize: 12.5 }} onClick={() => pick(o.list)}>
                {o.label}
              </button>
            ))}
          </div>
          <div style={{ padding: "9px 0", borderTop: `1px solid ${COLORS.line}` }}>
            <Checkbox
              checked={shown.length > 0 && shownPicked === shown.length}
              indeterminate={shownPicked > 0 && shownPicked < shown.length}
              disabled={shown.length === 0}
              onChange={(on) => toggle(shown, on)}
              label={<b style={{ fontWeight: 600 }}>{q.trim() ? `${shown.length} search result${shown.length === 1 ? "" : "s"}` : "All companies"}</b>}
            />
          </div>
          <ul className="thin-scrollbar" style={{ listStyle: "none", margin: 0, padding: 0, maxHeight: "42vh", overflowY: "auto" }}>
            {shown.map((c) => (
              <li key={c.company_id} style={{ borderTop: `1px solid ${COLORS.line}` }}>
                <label style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 4px 8px 0", cursor: "pointer" }}>
                  <Checkbox checked={selected.has(c.company_id)} onChange={(on) => toggle([c], on)} />
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <span style={{ fontSize: 13, fontWeight: 600, color: COLORS.ink0 }}>{c.name}</span>
                    <span style={{ fontSize: 11.5, color: COLORS.ink3 }}> #{c.company_id}</span>
                    <span style={{ display: "block", fontSize: 12, color: COLORS.ink3, marginTop: 1 }}>
                      {users(c)}
                      {c.linked_client ? ` · linked to ${c.linked_client.name}` : ""}
                    </span>
                  </span>
                  {c.status !== "Active" && <Tag tone="warn">{c.status}</Tag>}
                </label>
              </li>
            ))}
          </ul>
        </>
      )}
    </Modal>
  );
}
