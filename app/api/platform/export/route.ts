import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { toCsv } from "@/lib/csv/write";
import { listExportCompanies, listExportPrograms, loadPlatformExport, loadProgramExport } from "@/lib/platform/export";
import { adoptionVisible, loadAdoptionMode } from "@/lib/platform/mode";
import { MIGRATION_HINT, isMissingTable } from "@/lib/platform/store";
import { parisToday } from "@/lib/platform/windows";

export const dynamic = "force-dynamic";

// /api/platform/export
//   Accès : comme l'onglet Usage (réglage platform_adoption). Un non-admin n'a
//   que les entreprises reliées à une fiche client, déjà lisibles sur les
//   fiches ; les autres (prospects, tests) restent réservées aux admins.
//
//   GET                   : entreprises et programmes à proposer dans le choix
//   POST { company_ids }  : CSV, une ligne par entreprise, toutes les données
//                           stockées (lib/platform/export.ts)
//   POST { program_ids }  : CSV, une ligne par programme, chiffres depuis le
//                           début. Les programmes n'existent que pour les
//                           entreprises reliées : même liste pour tous.
//   Aucun appel à l'API plateforme.

function fail(e: unknown) {
  const m = e instanceof Error ? e.message : String(e);
  const missing = isMissingTable(m) || m === MIGRATION_HINT;
  return NextResponse.json({ error: missing ? MIGRATION_HINT : m }, { status: missing ? 503 : 500 });
}

async function guard(): Promise<{ refused: NextResponse } | { refused: null; linkedOnly: boolean }> {
  const user = await getAuthenticatedUser();
  if (!user) return { refused: NextResponse.json({ error: "Not authenticated" }, { status: 401 }) };
  if (!adoptionVisible(await loadAdoptionMode(), user.is_admin)) {
    return { refused: NextResponse.json({ error: "Platform usage is not available for your account." }, { status: 403 }) };
  }
  return { refused: null, linkedOnly: !user.is_admin };
}

export async function GET() {
  const access = await guard();
  if (access.refused) return access.refused;
  try {
    const [companies, { programs, without_users }] = await Promise.all([listExportCompanies({ linkedOnly: access.linkedOnly }), listExportPrograms()]);
    return NextResponse.json({ companies, programs, programs_without_users: without_users });
  } catch (e) {
    return fail(e);
  }
}

export async function POST(req: NextRequest) {
  const access = await guard();
  if (access.refused) return access.refused;
  const body = (await req.json().catch(() => ({}))) as { company_ids?: unknown; program_ids?: unknown };
  const byProgram = Array.isArray(body.program_ids);
  const list = byProgram ? body.program_ids : body.company_ids;
  const asked = new Set<unknown>(Array.isArray(list) ? list : []);
  if (asked.size === 0) return NextResponse.json({ error: `Select at least one ${byProgram ? "program" : "company"}.` }, { status: 400 });
  try {
    // Repart de la liste autorisée : un id hors périmètre est ignoré.
    const { columns, rows } = byProgram
      ? await loadProgramExport([...asked].filter((id): id is number => typeof id === "number"))
      : await loadPlatformExport((await listExportCompanies({ linkedOnly: access.linkedOnly })).map((c) => c.company_id).filter((id) => asked.has(id)));
    if (rows.length === 0) return NextResponse.json({ error: `None of these ${byProgram ? "programs" : "companies"} can be exported.` }, { status: 404 });
    const csv = toCsv(columns.map((c) => c.label), rows.map((r) => columns.map((c) => r.cells[c.key])));
    const slug = rows.length === 1 ? `${rows[0].name.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").toLowerCase() || rows[0].id}-` : "";
    return new NextResponse(csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="platform-${byProgram ? "programs" : "data"}-${slug}${parisToday()}.csv"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (e) {
    return fail(e);
  }
}
