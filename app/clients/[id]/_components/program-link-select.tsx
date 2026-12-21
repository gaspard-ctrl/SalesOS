"use client";

import { useState } from "react";
import { COLORS } from "@/app/clients/_components/theme";
import { useToast } from "@/components/ui/toast";
import type { AdoptionProgram } from "@/lib/clients/adoption-types";
import { platformProgramName } from "@/lib/clients/platform-programs";
import type { ClientProgram } from "@/lib/clients/types";
import { linkPlatformProgram } from "./adoption-client";
import { Tag } from "./ui";

// Programme des échanges qui correspond à un programme de la plateforme
// (onglet Usage et Knowledge > Program scope). Trouvé tout seul par le nom
// (lib/clients/platform-programs.ts) ; un admin le corrige ici, et son choix est
// gardé, "None" compris.
export function ProgramLinkSelect({
  clientId,
  p,
  programs,
  isAdmin,
  onChanged,
  emptyLabel = "None",
}: {
  clientId: string;
  p: AdoptionProgram;
  programs: ClientProgram[] | null | undefined;
  isAdmin: boolean;
  onChanged: () => void;
  emptyLabel?: string;
}) {
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  if (!isAdmin) {
    if (p.orphan_link) return <Tag tone="warn">Program removed</Tag>;
    return <span style={{ color: p.client_program_name ? COLORS.ink1 : COLORS.ink2 }}>{p.client_program_name ?? emptyLabel}</span>;
  }
  return (
    <select
      aria-label={`Program from the conversations matching ${platformProgramName(p)}`}
      title={p.link_method === "name" ? "Matched by name. Pick another one to correct it." : undefined}
      value={p.orphan_link ? "__orphan" : p.client_program_id ?? ""}
      disabled={busy}
      onChange={async (e) => {
        const v = e.target.value;
        if (v === "__orphan") return;
        setBusy(true);
        try {
          await linkPlatformProgram(clientId, p.program_id, v || null);
          onChanged();
        } catch (err) {
          toast(err instanceof Error ? err.message : "Could not save", "error");
        } finally {
          setBusy(false);
        }
      }}
      style={{ font: "inherit", fontSize: 12.5, height: 28, padding: "0 6px", border: `1px solid ${COLORS.lineStrong}`, borderRadius: 8, background: COLORS.bgCard, color: p.client_program_id ? COLORS.ink0 : COLORS.ink2, maxWidth: 200 }}
    >
      <option value="">{emptyLabel}</option>
      {p.orphan_link && <option value="__orphan">Program removed</option>}
      {(programs ?? []).map((cp) => (
        <option key={cp.id} value={cp.id}>
          {cp.name}
        </option>
      ))}
    </select>
  );
}
