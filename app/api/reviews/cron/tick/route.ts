// Passage quotidien de People : appelé par netlify/functions/reviews-tick-scheduled.mts
// (Bearer CRON_SECRET, jours ouvrés, agit à partir de 9h Paris) ou par un membre de la liste RH
// (forcé, quelle que soit l'heure). Route publique dans middleware.ts, auth ici.

import { NextRequest, NextResponse } from "next/server";
import { authenticateCronOrUser } from "@/lib/cron-auth";
import { canAdmin } from "@/lib/reviews/access";
import { errorResponse } from "@/lib/reviews/api";
import { runReviewsTick } from "@/lib/reviews/tick";
import { reviewsContext } from "@/lib/reviews/views";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const auth = await authenticateCronOrUser(req);
    if (!auth) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (!auth.isCron) {
      const ctx = await reviewsContext();
      if (!ctx || !canAdmin(ctx.viewer)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const result = await runReviewsTick({ force: !auth.isCron });
    return NextResponse.json({ ok: true, ...result });
  } catch (e) {
    return errorResponse(e);
  }
}
