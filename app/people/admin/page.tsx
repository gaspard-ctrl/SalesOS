import Link from "next/link";
import { redirect } from "next/navigation";
import { canAdmin } from "@/lib/reviews/access";
import { formatDay } from "@/lib/reviews/dates";
import { loadTemplates } from "@/lib/reviews/store";
import { KIND_LABELS } from "@/lib/reviews/templates";
import type { CampaignStatus } from "@/lib/reviews/types";
import { loadAdminCampaigns, memberOptions, reviewsContext, type AdminCampaignRow } from "@/lib/reviews/views";
import { safeLoad } from "../_components/load";
import { Chip, NoAccess, PageHead, SetupNotice } from "../_components/ui";
import { NewCampaignButton } from "./_components/new-campaign";
import { PeopleTab } from "./_components/people-tab";
import { QuestionsTab } from "./_components/questions-tab";
import { SettingsTab } from "./_components/settings-tab";

// Admin de People, réservé à la liste RH : campagnes, personnes et managers,
// questions, messages Slack et réglages. Les admins CoachelloHQ n'y ont aucun
// droit particulier.

export const dynamic = "force-dynamic";

export const metadata = { title: "People admin" };

const TABS = [
  { key: "campaigns", label: "Campaigns" },
  { key: "people", label: "People" },
  { key: "questions", label: "Questions" },
  { key: "settings", label: "Messages & settings" },
] as const;

type TabKey = (typeof TABS)[number]["key"];

export default async function ReviewsAdminPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const { tab: rawTab } = await searchParams;
  const tab: TabKey = TABS.some((t) => t.key === rawTab) ? (rawTab as TabKey) : "campaigns";

  const res = await safeLoad(async () => {
    const ctx = await reviewsContext();
    if (!ctx) redirect("/sign-in");
    if (!canAdmin(ctx.viewer)) return null;
    return {
      ctx,
      members: memberOptions(ctx.members),
      templates: tab === "questions" ? await loadTemplates() : null,
      rows: tab === "campaigns" ? await loadAdminCampaigns() : [],
    };
  });
  if (res.setupError !== null) return <SetupNotice message={res.setupError} />;
  if (!res.data) return <NoAccess message="This page is for the HR list." />;
  const { ctx, members, templates, rows } = res.data;
  const subtitle = "Campaigns, people, questions and messages. As a member of the HR list, you can also read every submitted review.";

  let body: React.ReactNode;
  if (tab === "people") {
    body = <PeopleTab members={members} hrIds={ctx.settings.hrUserIds} />;
  } else if (tab === "questions" && templates) {
    body = <QuestionsTab templates={templates.templates} customized={templates.customized} />;
  } else if (tab === "settings") {
    body = <SettingsTab settings={ctx.settings} members={members} viewerId={ctx.viewer.id} />;
  } else {
    body = (
      <>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
          <p className="rv-sub">A campaign is one type of review for a group of people, with its dates and reminders.</p>
          <NewCampaignButton members={members} today={ctx.today} reminderDays={ctx.settings.reminderDays} slackMode={ctx.settings.slackMode} />
        </div>
        <CampaignList rows={rows} />
      </>
    );
  }

  return (
    <>
      <PageHead title="Admin" subtitle={subtitle} />
      <nav className="rv-tabs" aria-label="Admin sections">
        {TABS.map((t) => (
          <Link key={t.key} href={t.key === "campaigns" ? "/people/admin" : `/people/admin?tab=${t.key}`} aria-current={tab === t.key ? "page" : undefined}>
            {t.label}
          </Link>
        ))}
      </nav>
      {body}
    </>
  );
}

const GROUPS: { status: CampaignStatus; title: string; chip: { label: string; tone: "ok" | "brand" | "neutral" } }[] = [
  { status: "open", title: "Open", chip: { label: "Open", tone: "ok" } },
  { status: "scheduled", title: "Scheduled", chip: { label: "Scheduled", tone: "brand" } },
  { status: "draft", title: "Drafts", chip: { label: "Draft", tone: "neutral" } },
  { status: "closed", title: "Closed", chip: { label: "Closed", tone: "neutral" } },
];

function CampaignList({ rows }: { rows: AdminCampaignRow[] }) {
  if (!rows.length) {
    return (
      <div className="rv-card">
        <p className="rv-big">No campaign yet</p>
        <p className="rv-sub">
          Set managers in People first, then create the first campaign: the kick-off of the year, or a year-end review. Keep Slack in Test mode for a first
          try.
        </p>
      </div>
    );
  }
  return (
    <>
      {GROUPS.map((g) => {
        const list = rows.filter((r) => r.status === g.status);
        if (!list.length) return null;
        return (
          <section key={g.status} style={{ display: "grid", gap: 8 }}>
            <h2 className="rv-h2" style={{ margin: "6px 0 0" }}>
              {g.title}
            </h2>
            <div className="rv-card" style={{ padding: "4px 18px" }}>
              {list.map((c) => {
                const pct = c.participants ? Math.round((c.completed / c.participants) * 100) : 0;
                const started = c.status === "open" || c.status === "closed";
                return (
                  <Link key={c.id} href={`/people/admin/campaigns/${c.id}`} className="rv-row">
                    <span className="rv-grow">
                      <span className="rv-strong">{c.name}</span>
                      <span className="rv-small">
                        {KIND_LABELS[c.kind]} · {started ? "opened" : "opens"} {formatDay(c.opensOn)} · due {formatDay(c.dueOn)} · {c.participants} people
                      </span>
                    </span>
                    {started ? (
                      <span style={{ width: 140, flex: "none" }} className="rv-hide-sm">
                        <span className="rv-progress" style={{ margin: "0 0 4px" }}>
                          <i style={{ width: `${pct}%` }} />
                        </span>
                        <span className="rv-small">
                          {c.completed}/{c.participants} completed
                        </span>
                      </span>
                    ) : null}
                    <Chip label={g.chip.label} tone={g.chip.tone} />
                  </Link>
                );
              })}
            </div>
          </section>
        );
      })}
    </>
  );
}
