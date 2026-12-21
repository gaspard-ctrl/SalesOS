"use client";

import { useMemo, useState } from "react";
import useSWR from "swr";
import { Download, Loader2, Search } from "lucide-react";
import { COLORS } from "@/app/clients/_components/theme";
import { Checkbox } from "@/components/ui/checkbox";
import { Modal } from "@/components/ui/modal";
import { useToast } from "@/components/ui/toast";
import type { ExportCompany, ExportProgram } from "@/lib/platform/export";
import { downloadPlatformExport, fetcher } from "./adoption-client";
import { Tag } from "./ui";

// Bouton "Export CSV" (onglet Usage d'une fiche, liste /clients) et sa modal :
// une ligne par entreprise plateforme (toutes ses données stockées) ou une ligne
// par programme (demande d'Arthur du 2026-12-21), puis le choix des lignes. Code
// de l'export : lib/platform/export.ts. Tout est coché à l'ouverture. La
// sélection survit à la recherche et au changement de granularité : le compte du
// pied de page est le total. Un non-admin ne reçoit que les entreprises reliées
// à une fiche (filtre côté serveur).

type By = "company" | "program";
// Ligne à cocher, entreprise ou programme.
type Item = { id: number; name: string; ref: string | null; sub: string; warning: string | null; client: { id: string; name: string } | null; search: string };

const MODES: Record<By, { label: string; one: string; many: string; note: string; placeholder: string }> = {
  company: {
    label: "Company",
    one: "company",
    many: "companies",
    note: "Every figure collected for the whole company: current, by period, credits and ratings.",
    placeholder: "Search a company, a client or an id…",
  },
  program: {
    label: "Program",
    one: "program",
    many: "programs",
    note: "Users enrolled and started, onboarding and sessions, all time. Credits, ratings and periods only exist per company, and AI usage only shows on AI programs.",
    placeholder: "Search a program, a client or an id…",
  },
};

const users = (c: ExportCompany) =>
  [c.human_users ? `${c.human_users} human` : null, c.ai_users ? `${c.ai_users} AI` : null].filter(Boolean).join(", ") || "No enrolled users";

const search = (...parts: Array<string | null | undefined>) => parts.filter(Boolean).join("\n").toLowerCase();

const companyItem = (c: ExportCompany): Item => ({
  id: c.company_id,
  name: c.name,
  ref: `#${c.company_id}`,
  sub: `${users(c)}${c.linked_client ? ` · linked to ${c.linked_client.name}` : ""}`,
  warning: c.status === "Active" ? null : c.status,
  client: c.linked_client,
  search: search(c.name, c.linked_client?.name),
});

const programItem = (p: ExportProgram): Item => ({
  id: p.program_id,
  name: p.name,
  ref: null,
  sub: `${p.company_name} · ${p.type} · ${p.users} ${p.users === 1 ? "user" : "users"}`,
  warning: null,
  client: p.linked_client,
  search: search(p.name, p.platform_name, p.company_name, p.linked_client.name),
});

type ExportClient = { id: string; name: string };
type ExportProgramRef = { id: number; name: string };

/**
 * `client` : la fiche ouverte, proposée en raccourci dans le choix.
 * `program` : le programme sur lequel l'onglet Usage est filtré ; la modal
 * s'ouvre alors par programme et le propose aussi en raccourci.
 */
export function ExportUsageButton({ client, program, label = "Export CSV" }: { client?: ExportClient; program?: ExportProgramRef; label?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="ch-btn ch-btn-sm" title="Download the platform usage, one row per company or per program" onClick={() => setOpen(true)}>
        <Download size={13} />
        {label}
      </button>
      {open && <ExportUsageModal client={client} program={program} onClose={() => setOpen(false)} />}
    </>
  );
}

type ExportChoices = { companies: ExportCompany[]; programs: ExportProgram[]; programs_without_users: number };

function ExportUsageModal({ client, program, onClose }: { client?: ExportClient; program?: ExportProgramRef; onClose: () => void }) {
  const { toast } = useToast();
  const { data, error, isLoading } = useSWR<ExportChoices>("/api/platform/export", fetcher, { revalidateOnFocus: false });
  const [by, setBy] = useState<By>(program ? "program" : "company");
  // Une sélection par granularité. null = pas encore touchée : tout est coché.
  const [picks, setPicks] = useState<Record<By, Set<number> | null>>({ company: null, program: null });
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const mode = MODES[by];

  const items = useMemo<Record<By, Item[]>>(() => ({ company: (data?.companies ?? []).map(companyItem), program: (data?.programs ?? []).map(programItem) }), [data]);
  const all = items[by];
  const picked = picks[by];
  const selected = useMemo(() => picked ?? new Set(all.map((x) => x.id)), [picked, all]);
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return all.filter((x) => !needle || x.search.includes(needle) || String(x.id) === needle);
  }, [all, q]);

  const linked = all.filter((x) => x.client);
  const here = client ? all.filter((x) => x.client?.id === client.id) : [];
  const filtered = program && by === "program" ? all.filter((x) => x.id === program.id) : [];
  const shownPicked = shown.filter((x) => selected.has(x.id)).length;
  const currentOnly = all.filter((x) => selected.has(x.id) && !x.client).length;
  const leftOut = by === "program" ? data?.programs_without_users ?? 0 : 0;
  const setPicked = (next: Set<number>) => setPicks((prev) => ({ ...prev, [by]: next }));
  const pick = (list: Item[]) => setPicked(new Set(list.map((x) => x.id)));
  const toggle = (list: Item[], on: boolean) => {
    const next = new Set(selected);
    for (const x of list) {
      if (on) next.add(x.id);
      else next.delete(x.id);
    }
    setPicked(next);
  };

  async function onExport() {
    setBusy(true);
    try {
      await downloadPlatformExport(by, [...selected]);
      toast(`${selected.size} ${selected.size > 1 ? mode.many : mode.one} exported.`, "success");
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
    ...(program && filtered.length ? [{ label: `${program.name} only`, list: filtered }] : []),
    ...(q.trim() && shown.length ? [{ label: `Search results only (${shown.length})`, list: shown }] : []),
    { label: "None", list: [] },
  ];

  return (
    <Modal
      open
      onClose={onClose}
      title="Export platform data"
      description="CSV of the figures collected from the platform."
      icon={Download}
      width={620}
      footer={
        <>
          <span style={{ marginRight: "auto", fontSize: 12, color: COLORS.ink2, lineHeight: 1.45 }}>
            {data && (
              <>
                <b style={{ color: COLORS.ink0 }}>{selected.size}</b> of {all.length} {mode.many} selected
                {currentOnly > 0 && <span style={{ display: "block", color: COLORS.ink3 }}>{currentOnly} not linked to a client: current figures only</span>}
                {leftOut > 0 && <span style={{ display: "block", color: COLORS.ink3 }}>{leftOut} more without users, left out</span>}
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
      <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
        <span style={{ fontSize: 12.5, color: COLORS.ink3 }}>One row per</span>
        {/* Fond en dur : la modal est rendue hors de la page, sans ses variables CSS. */}
        <div className="ch-seg" role="group" aria-label="One row per" style={{ background: COLORS.bgPage }}>
          {(["company", "program"] as const).map((k) => (
            <button key={k} type="button" aria-pressed={by === k} onClick={() => setBy(k)}>
              {MODES[k].label}
            </button>
          ))}
        </div>
      </div>
      {/* Deux lignes réservées : la modal ne bouge pas quand on change de granularité. */}
      <p style={{ margin: "8px 0 12px", minHeight: 35, fontSize: 12, color: COLORS.ink2, lineHeight: 1.45 }}>{mode.note}</p>
      {isLoading ? (
        <div style={{ display: "flex", alignItems: "center", gap: 8, color: COLORS.ink3, fontSize: 13 }}>
          <Loader2 size={14} className="animate-spin" /> Loading platform data…
        </div>
      ) : error ? (
        <div style={{ color: COLORS.err, fontSize: 13 }}>{error instanceof Error ? error.message : "Could not load the companies and programs"}</div>
      ) : all.length === 0 ? (
        <div style={{ color: COLORS.ink3, fontSize: 13 }}>
          {by === "program"
            ? "No program to export yet. Programs are collected every Monday, for the platform companies linked to a client page."
            : "No platform company to export yet. They appear after the first nightly snapshot (03:00 Paris), once linked to a client page."}
        </div>
      ) : (
        <>
          <label className="ds-input ds-input-sm ds-input-wrap" style={{ padding: "7px 11px" }}>
            <Search size={14} style={{ color: COLORS.ink3, flexShrink: 0 }} />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={mode.placeholder} aria-label={`Search a platform ${mode.one}`} data-autofocus />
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
              label={<b style={{ fontWeight: 600 }}>{q.trim() ? `${shown.length} search result${shown.length === 1 ? "" : "s"}` : `All ${mode.many}`}</b>}
            />
          </div>
          <ul className="thin-scrollbar" style={{ listStyle: "none", margin: 0, padding: 0, maxHeight: "42vh", overflowY: "auto" }}>
            {shown.map((x) => (
              <li key={x.id} style={{ borderTop: `1px solid ${COLORS.line}` }}>
                <label style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 4px 8px 0", cursor: "pointer" }}>
                  <Checkbox checked={selected.has(x.id)} onChange={(on) => toggle([x], on)} />
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <span style={{ fontSize: 13, fontWeight: 600, color: COLORS.ink0 }}>{x.name}</span>
                    {x.ref && <span style={{ fontSize: 11.5, color: COLORS.ink3 }}> {x.ref}</span>}
                    <span style={{ display: "block", fontSize: 12, color: COLORS.ink3, marginTop: 1 }}>{x.sub}</span>
                  </span>
                  {x.warning && <Tag tone="warn">{x.warning}</Tag>}
                </label>
              </li>
            ))}
          </ul>
        </>
      )}
    </Modal>
  );
}
