import { redirect } from "next/navigation";
import { loadReviewPage, reviewsContext, type ReviewPageData } from "@/lib/reviews/views";
import { safeLoad } from "../../_components/load";
import { NoAccess, SetupNotice } from "../../_components/ui";
import { ReviewScreen } from "./_components/review-screen";

// Une review : le formulaire de son côté, puis la vue côte à côte, la clôture
// par le manager et l'accusé de lecture. Le contenu est filtré côté serveur
// selon le rôle (lib/reviews/access.ts).

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function ReviewPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID.test(id)) return <NoAccess message="This review doesn't exist, or you don't have access to it." />;
  const res = await safeLoad(async (): Promise<ReviewPageData | null> => {
    const ctx = await reviewsContext();
    if (!ctx) redirect("/sign-in");
    return loadReviewPage(ctx, id);
  });
  if (res.setupError !== null) return <SetupNotice message={res.setupError} />;
  if (!res.data) return <NoAccess message="This review doesn't exist, or you don't have access to it." />;
  return <ReviewScreen data={res.data} />;
}
