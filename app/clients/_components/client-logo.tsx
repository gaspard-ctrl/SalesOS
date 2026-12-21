"use client";

import { useState } from "react";
import { COLORS } from "@/app/clients/_components/theme";

// Logo rond d'un client (bucket client-logos, lib/clients/logos.ts). Initiales
// quand il n'y en a pas ou que l'image ne se charge pas.

function initials(name: string): string {
  const words = name.replace(/\s+-\s+.*$/, "").split(/\s+/).filter(Boolean);
  return (words.length > 1 ? words[0][0] + words[1][0] : (words[0] ?? "?").slice(0, 2)).toUpperCase();
}

export function ClientLogo({ name, url, size, ring }: { name: string; url: string | null; size: number; ring?: string }) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const border = ring ? Math.max(2, Math.round(size / 16)) : 1;
  return (
    <span
      aria-hidden
      style={{
        width: size,
        height: size,
        flexShrink: 0,
        boxSizing: "border-box",
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        overflow: "hidden",
        borderRadius: 999,
        border: `${border}px solid ${ring ?? COLORS.line}`,
        background: COLORS.bgCard,
        color: ring ?? COLORS.ink2,
        fontSize: Math.max(8, Math.round(size * 0.36)),
        fontWeight: 700,
        lineHeight: 1,
      }}
    >
      {url && url !== failedUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={url} alt="" onError={() => setFailedUrl(url)} style={{ width: "100%", height: "100%", objectFit: "contain" }} />
      ) : (
        initials(name)
      )}
    </span>
  );
}
