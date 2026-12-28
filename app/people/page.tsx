import Link from "next/link";
import { redirect } from "next/navigation";
import { loadHome, reviewsContext, type HomeData } from "@/lib/reviews/views";
import { safeLoad } from "./_components/load";
import { Chip, PageHead, SetupNotice, StatusPair } from "./_components/ui";

// Accueil de People : la prochaine étape, ce qui attend le manager, les
// objectifs de l'année avec le dernier statut de chacun, l'historique.

export const dynamic = "force-dynamic";

export default async function ReviewsHomePage() {
  const res = await safeLoad(async (): Promise<HomeData> => {
    const ctx = await reviewsContext();
    if (!ctx) redirect("/sign-in");
    return loadHome(ctx);
  });
  if (res.setupError !== null) return <SetupNotice message={res.setupError} />;
  const data = res.data;

  const subtitle = [data.jobTitle, data.managerName ? `Manager: ${data.managerName}` : null].filter(Boolean).join(" · ");

  const next = data.next ? (
    <div className="rv-card hl">
      <span className="rv-kicker">Your next step · {data.next.campaignName}</span>
      <p className="rv-big">{data.next.title}</p>
      <p className="rv-sub">{data.next.detail}</p>
      {data.next.progress != null ? (
        <div className="rv-progress" aria-label={`${data.next.progress}% of objectives updated`}>
          <i style={{ width: `${data.next.progress}%` }} />
        </div>
      ) : (
        <div style={{ height: 12 }} />
      )}
      <Link href={`/people/r/${data.next.reviewId}`} className="ch-btn ch-btn-primary">
        {data.next.action}
      </Link>
    </div>
  ) : (
    <div className="rv-card">
      <span className="rv-kicker">Your next step</span>
      <p className="rv-big">You&apos;re all set</p>
      <p className="rv-sub">{data.upcoming ?? "Nothing to do right now. You'll get a Slack message when your next review opens."}</p>
    </div>
  );

  const manager = data.isManager ? (
    <div className="rv-card">
      <span className="rv-kicker">As a manager</span>
      <p className="rv-big">
        {data.managerItems.length
          ? `${data.managerItems.length} review${data.managerItems.length > 1 ? "s" : ""} need${data.managerItems.length > 1 ? "" : "s"} you`
          : "Your team is up to date"}
      </p>
      {data.managerItems.length ? (
        <div style={{ marginTop: 6 }}>
          {data.managerItems.slice(0, 5).map((m) => (
            <Link key={m.reviewId} href={`/people/r/${m.reviewId}`} className="rv-row">
              <span className="rv-grow">
                <span className="rv-strong">{m.employeeName}</span>
                <span className="rv-small">
                  {m.detail} · {m.campaignName}
                </span>
              </span>
              <span aria-hidden="true">›</span>
            </Link>
          ))}
        </div>
      ) : (
        <p className="rv-sub">Nothing is waiting for you.</p>
      )}
      <div style={{ marginTop: 12 }}>
        <Link href="/people/team" className="ch-btn">
          Open my team
        </Link>
      </div>
    </div>
  ) : null;

  return (
    <>
      <PageHead title={`Hi ${data.firstName}`} subtitle={subtitle || undefined} />
      {manager ? (
        <div className="rv-grid2">
          {next}
          {manager}
        </div>
      ) : (
        next
      )}

      <div className="rv-card">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 10, flexWrap: "wrap" }}>
          <h2 className="rv-h2" style={{ margin: 0 }}>
            My objectives {data.objectivesYear}
          </h2>
          {data.objectives.length ? (
            <Link href={`/people/me`} className="rv-small" style={{ fontWeight: 600, color: "var(--c-brand-dark)" }}>
              See my progress ›
            </Link>
          ) : null}
        </div>
        {data.lastCheckIn ? <span className="rv-small">Your status and {data.lastCheckIn.managerFirstName}&apos;s at the {data.lastCheckIn.name}</span> : null}
        <div style={{ marginTop: 8 }}>
          {data.objectives.length ? (
            data.objectives.map((o) => (
              <div key={o.id} className="rv-row">
                <span className="rv-grow">
                  <span className="rv-strong">{o.title}</span>
                  {o.measure ? <span className="rv-small">Measured on: {o.measure}</span> : null}
                </span>
                {o.status ? (
                  <StatusPair self={o.status.self} manager={o.status.manager} selfName="You" managerName={data.lastCheckIn?.managerFirstName ?? "Manager"} />
                ) : (
                  <Chip label="Set" tone="neutral" />
                )}
              </div>
            ))
          ) : (
            <p className="rv-sub">No objectives yet. You propose yours in your kick-off, then your manager writes the agreed list after your 1:1.</p>
          )}
        </div>
      </div>

      <div className="rv-card">
        <h2>History</h2>
        {data.history.length ? (
          data.history.map((h) => (
            <Link key={h.reviewId} href={`/people/r/${h.reviewId}`} className="rv-row">
              <span className="rv-grow">
                <span className="rv-strong">{h.campaignName}</span>
                <span className="rv-small">{h.detail}</span>
              </span>
              <Chip label={h.chip.label} tone={h.chip.tone} />
            </Link>
          ))
        ) : (
          <p className="rv-sub">No past review yet.</p>
        )}
      </div>
    </>
  );
}
