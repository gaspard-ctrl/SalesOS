import { redirect } from "next/navigation";
import { canAdmin } from "@/lib/reviews/access";
import { loadAdminCampaign, memberOptions, reviewsContext } from "@/lib/reviews/views";
import { safeLoad } from "../../../_components/load";
import { NoAccess, SetupNotice } from "../../../_components/ui";
import { CampaignView } from "./_components/campaign-view";

// Suivi d'une campagne (liste RH) : qui a rempli quoi, relances, échecs Slack,
// participants.

export const dynamic = "force-dynamic";

export const metadata = { title: "Campaign" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function CampaignPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID.test(id)) return <NoAccess message="Campaign not found." />;
  const res = await safeLoad(async () => {
    const ctx = await reviewsContext();
    if (!ctx) redirect("/sign-in");
    if (!canAdmin(ctx.viewer)) return { allowed: false as const };
    return {
      allowed: true as const,
      data: await loadAdminCampaign(ctx, id),
      members: memberOptions(ctx.members),
      slackMode: ctx.settings.slackMode,
    };
  });
  if (res.setupError !== null) return <SetupNotice message={res.setupError} />;
  if (!res.data.allowed) return <NoAccess message="This page is for the HR list." />;
  if (!res.data.data) return <NoAccess message="Campaign not found." />;
  return <CampaignView data={res.data.data} members={res.data.members} slackMode={res.data.slackMode} />;
}
