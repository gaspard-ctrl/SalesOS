"use client";

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Info } from "lucide-react";
import { COLORS, SHADOWS } from "@/app/clients/_components/theme";

// Petit bouton (i) qui montre le détail d'un score au survol (demande
// d'Arthur du 2026-12-11) : ouvert au survol ou au focus clavier, reste ouvert
// tant que la souris est sur le bouton ou sur la bulle, se ferme avec Échap.
// Un clic l'épingle (écran tactile). La bulle est rendue dans un portail en
// position fixe : jamais coupée par une carte en overflow hidden, recalée
// dans l'écran.

const WIDTH = 340;
const GAP = 8;
const MARGIN = 12;

export function InfoTip({
  children,
  label,
  size = 14,
  width = WIDTH,
  style,
}: {
  // Contenu de la bulle.
  children: React.ReactNode;
  // Nom accessible du bouton ("How the usage score is computed").
  label: string;
  size?: number;
  width?: number;
  style?: React.CSSProperties;
}) {
  const [open, setOpen] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number; above: boolean } | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const bubble = useRef<HTMLDivElement>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const id = useId();

  const cancelClose = () => {
    if (closeTimer.current) clearTimeout(closeTimer.current);
    closeTimer.current = null;
  };
  const show = () => {
    cancelClose();
    setOpen(true);
  };
  const hideSoon = () => {
    if (pinned) return;
    cancelClose();
    closeTimer.current = setTimeout(() => setOpen(false), 140);
  };
  const close = useCallback(() => {
    cancelClose();
    setPinned(false);
    setOpen(false);
  }, []);

  // Position : sous le bouton, au-dessus s'il n'y a pas la place, recalée
  // horizontalement dans la fenêtre.
  const place = useCallback(() => {
    const b = btn.current?.getBoundingClientRect();
    if (!b) return;
    const h = bubble.current?.offsetHeight ?? 220;
    const w = Math.min(width, window.innerWidth - 2 * MARGIN);
    let left = b.left + b.width / 2 - w / 2;
    left = Math.max(MARGIN, Math.min(left, window.innerWidth - w - MARGIN));
    const below = b.bottom + GAP;
    const above = b.top - GAP - h;
    const fitsBelow = below + h <= window.innerHeight - MARGIN;
    setPos({ top: fitsBelow || above < MARGIN ? below : above, left, above: !fitsBelow && above >= MARGIN });
  }, [width]);

  // Mesure après le rendu de la bulle (hauteur réelle), au frame suivant.
  useLayoutEffect(() => {
    if (!open) return;
    const raf = requestAnimationFrame(place);
    return () => cancelAnimationFrame(raf);
  }, [open, place]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    const onDown = (e: MouseEvent) => {
      if (!pinned) return;
      const t = e.target as Node;
      if (btn.current?.contains(t) || bubble.current?.contains(t)) return;
      close();
    };
    const onMove = () => place();
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onDown);
    window.addEventListener("scroll", onMove, true);
    window.addEventListener("resize", onMove);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onDown);
      window.removeEventListener("scroll", onMove, true);
      window.removeEventListener("resize", onMove);
    };
  }, [open, pinned, close, place]);

  useEffect(() => () => cancelClose(), []);

  return (
    <>
      <button
        ref={btn}
        type="button"
        aria-label={label}
        aria-expanded={open}
        aria-describedby={open ? id : undefined}
        onMouseEnter={show}
        onMouseLeave={hideSoon}
        onFocus={show}
        onBlur={hideSoon}
        onClick={(e) => {
          // Bouton posé dans une ligne cliquable ou un lien (liste /clients).
          e.stopPropagation();
          e.preventDefault();
          if (pinned) close();
          else {
            setPinned(true);
            show();
          }
        }}
        className="ch-info-tip"
        style={{
          display: "inline-grid",
          placeItems: "center",
          width: size + 6,
          height: size + 6,
          padding: 0,
          border: 0,
          borderRadius: 999,
          background: open ? COLORS.sand : "transparent",
          color: open ? COLORS.ink1 : COLORS.ink3,
          cursor: "help",
          flexShrink: 0,
          verticalAlign: "middle",
          ...style,
        }}
      >
        <Info size={size} />
      </button>
      {open &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={bubble}
            id={id}
            role="tooltip"
            onMouseEnter={show}
            onMouseLeave={hideSoon}
            onClick={(e) => e.stopPropagation()}
            style={{
              position: "fixed",
              top: pos?.top ?? -9999,
              left: pos?.left ?? -9999,
              width: Math.min(width, typeof window !== "undefined" ? window.innerWidth - 2 * MARGIN : width),
              maxHeight: "min(70vh, 560px)",
              overflowY: "auto",
              zIndex: 200,
              background: COLORS.bgCard,
              color: COLORS.ink1,
              border: `1px solid ${COLORS.lineStrong}`,
              borderRadius: 12,
              boxShadow: SHADOWS.pop,
              padding: "12px 14px",
              fontSize: 12.5,
              lineHeight: 1.5,
              textAlign: "left",
              fontWeight: 400,
              letterSpacing: 0,
              textTransform: "none",
              whiteSpace: "normal",
              cursor: "default",
            }}
          >
            {children}
          </div>,
          document.body,
        )}
    </>
  );
}
