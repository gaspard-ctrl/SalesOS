"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { COLORS } from "@/app/clients/_components/theme";
import type { ClientPortfolioItem } from "@/lib/clients/portfolio";
import { ClientLogo } from "./client-logo";
import { fmtEur } from "../[id]/_components/ui";

// Vue Map de /clients (maquette "Validated v2", remarque de Juliette) : chaque
// compte placé selon sa santé (horizontal) et son potentiel (vertical), bulle =
// logo cerclé de la couleur de sa zone, taille = facturé de l'année. Quatre
// zones : Fix, then grow / Grow / At risk / Keep healthy. Un compte sans score
// Potentiel (non relié à la plateforme, trop peu de signaux) est listé sous la
// carte, jamais placé à 0. La hauteur suit l'écran : la carte tient entière
// sous l'en-tête, axe Health compris. À droite, les quatre zones se partagent
// exactement la hauteur de la carte : repliées, elles montrent les logos ; en
// ouvrir une déroule sa liste, juste à sa taille (elle défile au-delà du tiers
// de la hauteur), et les trois autres se partagent le reste.

// Hauteur d'écran moins l'en-tête, les marges et les graduations.
const MAP_HEIGHT = "clamp(340px, calc(100dvh - 224px), 1000px)";
// Marges internes de la carte (graduations comprises) et sa bordure.
const MAP_PAD = { top: 18, bottom: 40 };
const CARD_HEIGHT = `calc(${MAP_HEIGHT} + ${MAP_PAD.top + MAP_PAD.bottom + 2}px)`;
const GAP = 12;
// Logos montrés sur une zone repliée.
const PREVIEW = 7;
// Hauteurs des cartes de zone en px (celles des styles plus bas) : titre et
// explication ; idem avec la rangée de logos ; une ligne de liste.
const ZONE_TEXT = 86;
const ZONE_FULL = 122;
const ROW = 32;
const HEALTH_T = 70;
const POTENTIAL_T = 60;

type Zone = { key: string; title: string; why: string; color: string; bg: string };
const ZONES: Record<"fix" | "grow" | "risk" | "keep", Zone> = {
  fix: { key: "fix", title: "Fix, then grow", why: "Real potential, but usage or relationship must be fixed before talking expansion.", color: COLORS.warn, bg: "#fffbeb" },
  grow: { key: "grow", title: "Grow", why: "Healthy with room to grow: the expansion conversation.", color: COLORS.info, bg: "#f6f3ff" },
  risk: { key: "risk", title: "At risk", why: "Low health and little potential: secure the account first.", color: COLORS.err, bg: "#fef5f5" },
  keep: { key: "keep", title: "Keep healthy", why: "Healthy, little room left: keep the relationship warm.", color: COLORS.ok, bg: "#f2faf5" },
};

function zoneOf(h: number, p: number): Zone {
  if (p >= POTENTIAL_T) return h >= HEALTH_T ? ZONES.grow : ZONES.fix;
  return h >= HEALTH_T ? ZONES.keep : ZONES.risk;
}

type Bubble = { id: string; h: number; p: number; d: number };

/**
 * Centres des bulles en px, écartées juste assez pour ne plus se couvrir. Les
 * scores Potentiel tombent souvent sur les mêmes valeurs (100, 70...) : sans ça,
 * des logos disparaissent les uns sous les autres. Une bulle ne quitte jamais
 * sa zone ni le plan ; les vrais scores restent dans l'infobulle et les listes.
 */
function spread(bubbles: Bubble[], w: number, h: number): Map<string, { x: number; y: number }> {
  const tx = (HEALTH_T / 100) * w;
  const ty = (1 - POTENTIAL_T / 100) * h;
  const nodes = bubbles.map((b) => {
    const r = b.d / 2;
    const right = b.h >= HEALTH_T;
    const top = b.p >= POTENTIAL_T;
    const x0 = (b.h / 100) * w;
    const y0 = (1 - b.p / 100) * h;
    return { id: b.id, r, x: x0, y: y0, minX: right ? Math.max(tx, r) : r, maxX: right ? w - r : Math.min(tx, w - r), minY: top ? r : Math.max(ty, r), maxY: top ? Math.min(ty, h - r) : h - r };
  });
  const clamp = (n: (typeof nodes)[number]) => {
    n.x = Math.min(n.maxX, Math.max(n.minX, n.x));
    n.y = Math.min(n.maxY, Math.max(n.minY, n.y));
  };
  nodes.forEach(clamp);
  for (let step = 0; step < 200; step++) {
    let moved = false;
    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        const a = nodes[i];
        const b = nodes[j];
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        let dist = Math.hypot(dx, dy);
        const need = a.r + b.r + 3;
        if (dist >= need - 0.5) continue;
        if (dist < 0.01) {
          // Même point : direction fixe par paire, pour un placement stable d'un affichage à l'autre.
          dx = Math.cos(i + j * 2.4);
          dy = Math.sin(i + j * 2.4);
          dist = 1;
        }
        const push = (need - dist) / 2 / dist;
        a.x -= dx * push;
        a.y -= dy * push;
        b.x += dx * push;
        b.y += dy * push;
        clamp(a);
        clamp(b);
        moved = true;
      }
    }
    if (!moved) break;
  }
  return new Map(nodes.map((n) => [n.id, { x: n.x, y: n.y }]));
}

const billedOf = (c: ClientPortfolioItem) => c.billed_current_year ?? 0;

export function ClientsMap({ clients }: { clients: ClientPortfolioItem[] }) {
  const [hover, setHover] = useState<string | null>(null);
  const [openZone, setOpenZone] = useState<string | null>(null);
  const plotRef = useRef<HTMLDivElement>(null);
  const [plot, setPlot] = useState<{ w: number; h: number } | null>(null);
  useEffect(() => {
    const el = plotRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setPlot({ w: e.contentRect.width, h: e.contentRect.height }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const { placed, unplaced, bubbles, groups } = useMemo(() => {
    // Les plus grosses bulles d'abord, pour que les petites restent cliquables par-dessus.
    const placed = clients.filter((c) => c.health && c.potential?.score != null).sort((a, b) => billedOf(b) - billedOf(a));
    const maxBilled = Math.max(1, ...placed.map(billedOf));
    return {
      placed,
      unplaced: clients.filter((c) => !(c.health && c.potential?.score != null)),
      bubbles: new Map<string, Bubble>(placed.map((c) => [c.id, { id: c.id, h: c.health!.score, p: c.potential!.score!, d: 30 + Math.sqrt(billedOf(c) / maxBilled) * 30 }])),
      groups: (Object.values(ZONES) as Zone[]).map((zone) => ({ zone, items: placed.filter((c) => zoneOf(c.health!.score, c.potential!.score!).key === zone.key) })),
    };
  }, [clients]);
  const centers = useMemo(() => (plot && plot.w > 0 && plot.h > 0 ? spread([...bubbles.values()], plot.w, plot.h) : null), [bubbles, plot]);

  // Place de chaque zone repliée, pour ne montrer que ce qui y tient en entier.
  const total = plot ? plot.h + MAP_PAD.top + MAP_PAD.bottom + 2 : null;
  const listMax = total ? Math.round(total * 0.34) : 260;
  const openItems = groups.find((g) => g.zone.key === openZone)?.items.length ?? 0;
  const openHeight = openZone ? ZONE_TEXT + Math.min(openItems * ROW + 8, listMax) : 0;
  const closedCount = groups.length - (openZone ? 1 : 0);
  const room = total ? (total - openHeight - GAP * (groups.length - 1)) / closedCount : ZONE_FULL;

  return (
    <div style={{ display: "flex", gap: GAP, flexWrap: "wrap", alignItems: "flex-start" }}>
      <section aria-label="Health versus potential" className="ds-card" style={{ flex: "999 1 640px", minWidth: 0, borderRadius: 14, padding: `${MAP_PAD.top}px 20px ${MAP_PAD.bottom}px 52px` }}>
        <div ref={plotRef} style={{ position: "relative", width: "100%", height: MAP_HEIGHT }}>
          {/* Zones */}
          <div style={{ position: "absolute", left: 0, top: 0, width: `${HEALTH_T}%`, height: `${100 - POTENTIAL_T}%`, background: ZONES.fix.bg }} />
          <div style={{ position: "absolute", left: `${HEALTH_T}%`, top: 0, right: 0, height: `${100 - POTENTIAL_T}%`, background: ZONES.grow.bg }} />
          <div style={{ position: "absolute", left: 0, top: `${100 - POTENTIAL_T}%`, width: `${HEALTH_T}%`, bottom: 0, background: ZONES.risk.bg }} />
          <div style={{ position: "absolute", left: `${HEALTH_T}%`, top: `${100 - POTENTIAL_T}%`, right: 0, bottom: 0, background: ZONES.keep.bg }} />
          {(
            [
              [ZONES.fix, { left: 8, top: 6 }],
              [ZONES.grow, { right: 8, top: 6 }],
              [ZONES.risk, { left: 8, bottom: 6 }],
              [ZONES.keep, { right: 8, bottom: 6 }],
            ] as Array<[Zone, React.CSSProperties]>
          ).map(([z, pos]) => (
            <span key={z.key} style={{ position: "absolute", fontSize: 12, fontWeight: 600, color: z.color, ...pos }}>
              {z.title}
            </span>
          ))}
          <div style={{ position: "absolute", left: 0, right: 0, bottom: 0, top: 0, border: `1px solid ${COLORS.line}` }} />
          {/* Axes */}
          <span style={{ position: "absolute", left: "50%", bottom: -30, transform: "translateX(-50%)", fontSize: 12.5, fontWeight: 600, color: COLORS.ink2 }}>Health score →</span>
          <span style={{ position: "absolute", left: -44, top: "50%", transform: "translateY(-50%) rotate(-90deg)", transformOrigin: "center", fontSize: 12.5, fontWeight: 600, color: COLORS.ink2, whiteSpace: "nowrap" }}>
            Potential →
          </span>
          {[0, 40, 70, 100].map((x) => (
            <span key={x} style={{ position: "absolute", left: `${x}%`, bottom: -16, transform: "translateX(-50%)", fontSize: 10.5, color: COLORS.ink3 }}>
              {x}
            </span>
          ))}
          {[0, 60, 100].map((y) => (
            <span key={y} style={{ position: "absolute", top: `${100 - y}%`, left: -22, transform: "translateY(-50%)", fontSize: 10.5, color: COLORS.ink3 }}>
              {y}
            </span>
          ))}
          {/* Bulles */}
          {placed.map((c) => {
            const h = c.health!.score;
            const p = c.potential!.score!;
            const d = bubbles.get(c.id)!.d;
            const at = centers?.get(c.id);
            const z = zoneOf(h, p);
            const active = hover === c.id;
            return (
              <Link
                key={c.id}
                href={`/clients/${c.id}`}
                onMouseEnter={() => setHover(c.id)}
                onMouseLeave={() => setHover(null)}
                onFocus={() => setHover(c.id)}
                onBlur={() => setHover(null)}
                aria-label={`${c.company_name}: health ${h}, potential ${p}`}
                style={{
                  position: "absolute",
                  // Position brute le temps de mesurer le plan (premier rendu).
                  left: at ? at.x - d / 2 : `clamp(0px, calc(${h}% - ${d / 2}px), calc(100% - ${d}px))`,
                  top: at ? at.y - d / 2 : `clamp(0px, calc(${100 - p}% - ${d / 2}px), calc(100% - ${d}px))`,
                  width: d,
                  height: d,
                  borderRadius: 999,
                  boxShadow: active ? "0 4px 14px rgba(0,0,0,0.28)" : "0 1px 4px rgba(0,0,0,0.14)",
                  zIndex: active ? 3 : 1,
                }}
              >
                <ClientLogo name={c.company_name} url={c.logo_url} size={d} ring={z.color} />
              </Link>
            );
          })}
          {placed.map((c) => {
            if (hover !== c.id) return null;
            const at = centers?.get(c.id);
            return (
              <div
                key={`tip-${c.id}`}
                style={{
                  position: "absolute",
                  left: `min(calc(${at ? `${at.x}px` : `${c.health!.score}%`} + 34px), calc(100% - 210px))`,
                  top: `clamp(0px, calc(${at ? `${at.y}px` : `${100 - c.potential!.score!}%`} - 100px), calc(100% - 74px))`,
                  width: 200,
                  zIndex: 5,
                  background: COLORS.bgCard,
                  border: `1px solid ${COLORS.lineStrong}`,
                  borderRadius: 10,
                  padding: "8px 10px",
                  fontSize: 12,
                  boxShadow: "0 6px 20px rgba(0,0,0,0.12)",
                  pointerEvents: "none",
                }}
              >
                <div style={{ fontWeight: 700, color: COLORS.ink0 }}>{c.company_name}</div>
                <div style={{ color: COLORS.ink2, marginTop: 2 }}>
                  Health {c.health!.score} · Potential {c.potential!.score} ({c.potential!.level})
                </div>
                <div style={{ color: COLORS.ink3 }}>{c.billed_current_year != null ? `${fmtEur(c.billed_current_year)} billed this year` : "Not in the revenue sheet"}</div>
              </div>
            );
          })}
        </div>
      </section>

      <aside style={{ flex: "1 1 280px", minWidth: 0, height: CARD_HEIGHT, display: "flex", flexDirection: "column", gap: GAP }}>
        {groups.map((g) => {
          const open = openZone === g.zone.key;
          const showWhy = open || room >= ZONE_TEXT;
          const showLogos = !open && room >= ZONE_FULL && g.items.length > 0;
          return (
            <section
              key={g.zone.key}
              className="ds-card"
              style={{ borderRadius: 14, display: "flex", flexDirection: "column", minHeight: 0, overflow: "hidden", flex: open ? "0 0 auto" : "1 1 0" }}
            >
              <button
                type="button"
                aria-expanded={open}
                disabled={g.items.length === 0}
                onClick={() => setOpenZone(open ? null : g.zone.key)}
                style={{
                  flex: open ? "0 0 auto" : "1 1 auto",
                  minHeight: 0,
                  overflow: "hidden",
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "stretch",
                  gap: 4,
                  width: "100%",
                  padding: "12px 16px",
                  border: 0,
                  borderRadius: 13,
                  outlineOffset: -2,
                  background: "transparent",
                  font: "inherit",
                  textAlign: "left",
                  cursor: g.items.length ? "pointer" : "default",
                }}
              >
                <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <span style={{ width: 9, height: 9, borderRadius: 99, background: g.zone.color, flexShrink: 0 }} />
                  <span style={{ fontSize: 14, fontWeight: 700, color: COLORS.ink0, flex: 1 }}>{g.zone.title}</span>
                  <span style={{ fontSize: 12.5, fontWeight: 600, color: COLORS.ink2, fontVariantNumeric: "tabular-nums" }}>{g.items.length}</span>
                  {g.items.length > 0 && <ChevronDown size={15} style={{ color: COLORS.ink3, flexShrink: 0, transform: open ? "rotate(180deg)" : "none", transition: "transform 0.15s" }} />}
                </span>
                {showWhy && <span style={{ fontSize: 12, color: COLORS.ink3, lineHeight: 1.45 }}>{g.zone.why}</span>}
                {showLogos && (
                  <span style={{ display: "flex", alignItems: "center", marginTop: "auto", paddingTop: 6 }}>
                    {g.items.slice(0, PREVIEW).map((c, i) => (
                      <span key={c.id} title={c.company_name} style={{ display: "inline-flex", marginLeft: i ? -6 : 0 }}>
                        <ClientLogo name={c.company_name} url={c.logo_url} size={28} />
                      </span>
                    ))}
                    {g.items.length > PREVIEW && <span style={{ marginLeft: 8, fontSize: 12, color: COLORS.ink3 }}>+{g.items.length - PREVIEW}</span>}
                  </span>
                )}
              </button>
              {open && (
                <div style={{ maxHeight: listMax, overflowY: "auto", padding: "0 8px 8px" }}>
                  {g.items.map((c) => (
                    <Link
                      key={c.id}
                      href={`/clients/${c.id}`}
                      onMouseEnter={() => setHover(c.id)}
                      onMouseLeave={() => setHover(null)}
                      style={{ display: "flex", alignItems: "center", gap: 8, padding: "5px 8px", borderRadius: 8, background: hover === c.id ? COLORS.bgSoft : "transparent", fontSize: 12.5, color: COLORS.ink1, textDecoration: "none" }}
                    >
                      <ClientLogo name={c.company_name} url={c.logo_url} size={22} />
                      <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{c.company_name}</span>
                      <span title="Health · Potential" style={{ color: COLORS.ink3, fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>
                        {c.health!.score} · {c.potential!.score}
                      </span>
                    </Link>
                  ))}
                </div>
              )}
            </section>
          );
        })}
      </aside>

      {unplaced.length > 0 && (
        <section className="ds-card" style={{ flex: "1 1 100%", minWidth: 0, borderRadius: 14, padding: "14px 16px" }}>
          <h2 style={{ margin: 0, fontSize: 14, fontWeight: 700, color: COLORS.ink0 }}>Not on the map ({unplaced.length})</h2>
          <p style={{ margin: "4px 0 10px", fontSize: 12, color: COLORS.ink3, lineHeight: 1.45 }}>No potential score yet: not linked to the platform, usage not collected yet, or fewer than 2 measurable signals.</p>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(190px, 1fr))", gap: "6px 14px" }}>
            {unplaced.map((c) => (
              <Link key={c.id} href={`/clients/${c.id}`} title={c.company_name} style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0, padding: "3px 0", fontSize: 12.5, color: COLORS.ink1, textDecoration: "none" }}>
                <ClientLogo name={c.company_name} url={c.logo_url} size={24} />
                <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{c.company_name}</span>
              </Link>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
