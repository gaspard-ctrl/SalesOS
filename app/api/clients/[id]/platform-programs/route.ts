import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { NO_PROGRAM_LINK } from "@/lib/clients/adoption-types";
import { recomputeClient } from "@/lib/platform/sync";

export const dynamic = "force-dynamic";

// POST /api/clients/[id]/platform-programs  (admin)
// Body: { program_id, client_program_id: string | null }
//
// Relie un programme plateforme à un programme de la fiche (Knowledge >
// Program scope), ou le délie (null, gardé comme tel : le rapprochement par nom
// de platform-programs.ts n'y revient pas). Plusieurs programmes plateforme
// peuvent viser le même programme de la fiche (éditions successives).
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await getAuthenticatedUser();
  if (!user) return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  if (!user.is_admin) return NextResponse.json({ error: "Admins only" }, { status: 403 });
  const { id } = await params;
  const body = (await req.json().catch(() => ({}))) as { program_id?: unknown; client_program_id?: unknown };
  const programId = Number(body.program_id);
  if (!Number.isInteger(programId)) return NextResponse.json({ error: "program_id required" }, { status: 400 });

  // Le programme doit appartenir à une entreprise reliée à ce client.
  const { data: program } = await db.from("platform_programs").select("company_id").eq("program_id", programId).maybeSingle();
  const { data: link } = program
    ? await db.from("client_platform_companies").select("client_id").eq("company_id", program.company_id).maybeSingle()
    : { data: null };
  if (!program || link?.client_id !== id) return NextResponse.json({ error: "This platform program does not belong to a platform account linked to this client." }, { status: 400 });

  const none = body.client_program_id === null || body.client_program_id === "";
  if (!none && typeof body.client_program_id !== "string") {
    return NextResponse.json({ error: "client_program_id must be a string or null" }, { status: 400 });
  }
  const { error } = await db
    .from("platform_program_links")
    .upsert(
      { program_id: programId, client_id: id, client_program_id: none ? NO_PROGRAM_LINK : body.client_program_id, method: "manual", linked_by: user.email, linked_at: new Date().toISOString() },
      { onConflict: "program_id" },
    );
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  try {
    await recomputeClient(id);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
  return NextResponse.json({ ok: true });
}
