// Questions d'un type d'entretien (liste RH) : enregistrer (PUT) ou
// revenir aux questions par défaut (DELETE). Une campagne déjà ouverte garde
// ses questions (copie figée à l'ouverture).

import { NextRequest, NextResponse } from "next/server";
import { bad, errorResponse, readJson, routeContext } from "@/lib/reviews/api";
import { resetTemplate, saveTemplate } from "@/lib/reviews/store";
import { sanitizeQuestions } from "@/lib/reviews/templates";
import { REVIEW_KINDS, type ReviewKind } from "@/lib/reviews/types";

export const dynamic = "force-dynamic";

function kindOf(v: string): ReviewKind | null {
  return REVIEW_KINDS.includes(v as ReviewKind) ? (v as ReviewKind) : null;
}

export async function PUT(req: NextRequest, { params }: { params: Promise<{ kind: string }> }) {
  try {
    const ctx = await routeContext({ admin: true });
    if (ctx instanceof NextResponse) return ctx;
    const kind = kindOf((await params).kind);
    if (!kind) return bad("Unknown type of review.");
    const body = await readJson(req);
    const questions = sanitizeQuestions(body.questions);
    if (!questions) return bad("Each question needs a label, a type and who answers it.");
    if (!questions.length) return bad("Keep at least one question.");
    await saveTemplate(kind, questions, ctx.viewer.id);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return errorResponse(e);
  }
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ kind: string }> }) {
  try {
    const ctx = await routeContext({ admin: true });
    if (ctx instanceof NextResponse) return ctx;
    const kind = kindOf((await params).kind);
    if (!kind) return bad("Unknown type of review.");
    await resetTemplate(kind);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return errorResponse(e);
  }
}
