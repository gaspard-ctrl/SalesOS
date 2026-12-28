import type { Metadata } from "next";
import { canAdmin } from "@/lib/reviews/access";
import { reviewsContext } from "@/lib/reviews/views";
import { ReviewsHeader } from "./_components/reviews-header";

// People (entretiens et objectifs) : section à part sur la même URL (comme /pot), sans la sidebar ni la
// pastille CoachelloAI (masquées par components/sidebar.tsx et
// components/ask-widget.tsx). Thème .ch-reviews : accent rose Coachello.
export const metadata: Metadata = { title: "People" };

export const dynamic = "force-dynamic";

export default async function ReviewsLayout({ children }: { children: React.ReactNode }) {
  let nav = { team: false, teamLabel: "My team", admin: false };
  try {
    const ctx = await reviewsContext();
    if (ctx) {
      nav = {
        team: ctx.viewer.reportIds.length > 0 || ctx.viewer.isHr,
        teamLabel: ctx.viewer.isHr ? "Team" : "My team",
        admin: canAdmin(ctx.viewer),
      };
    }
  } catch {
    // Tables absentes : chaque page affiche l'erreur qui nomme la migration.
  }
  return (
    <div className="ch-reviews">
      <div className="rv-page">
        <ReviewsHeader showTeam={nav.team} teamLabel={nav.teamLabel} showAdmin={nav.admin} />
        <div className="rv-main">{children}</div>
      </div>
    </div>
  );
}
