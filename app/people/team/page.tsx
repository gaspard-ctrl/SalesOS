import Link from "next/link";
import { redirect } from "next/navigation";
import { loadTeam, reviewsContext, type TeamData, type TeamRow } from "@/lib/reviews/views";
import { safeLoad } from "../_components/load";
import { Chip, NoAccess, PageHead, SetupNotice } from "../_components/ui";

// Vue manager : une ligne par report (review en cours, objectifs, dernier
// entretien). La liste RH voit toute l'équipe, groupée par manager.

export const dynamic = "force-dynamic";

export const metadata = { title: "Team" };

export default async function TeamPage() {
  const res = await safeLoad(async (): Promise<TeamData | null> => {
    const ctx = await reviewsContext();
    if (!ctx) redirect("/sign-in");
    return loadTeam(ctx);
  });
  if (res.setupError !== null) return <SetupNotice message={res.setupError} />;
  const data = res.data;
  if (!data) return <NoAccess message="Nobody reports to you in People yet. Admins set managers in Admin › People." />;

  return (
    <>
      <PageHead title={data.title} subtitle={data.subtitle} />
      {data.groups.map((g, i) => (
        <section key={g.title ?? i} style={{ display: "grid", gap: 10 }}>
          {g.title ? <h2 className="rv-h2" style={{ margin: "6px 0 0" }}>{g.title}</h2> : null}
          <div className="rv-card" style={{ padding: "6px 18px" }}>
            {g.rows.length ? <TeamTable rows={g.rows} /> : <p className="rv-sub" style={{ padding: "12px 0" }}>Nobody here.</p>}
          </div>
        </section>
      ))}
    </>
  );
}

function TeamTable({ rows }: { rows: TeamRow[] }) {
  return (
    <div className="rv-table-wrap">
      <table className="rv-table rv-stack">
        <thead>
          <tr>
            <th>Person</th>
            <th>Open reviews</th>
            <th>Objectives (manager&apos;s last status)</th>
            <th>Last completed</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.userId}>
              <td data-l="Person">
                <Link href={`/people/${r.userId}`} className="rv-strong">
                  {r.name}
                </Link>
                {r.jobTitle ? <small>{r.jobTitle}</small> : null}
              </td>
              <td data-l="Open reviews">
                {r.open.length ? (
                  <div style={{ display: "grid", gap: 6 }}>
                    {r.open.map((o) => (
                      <Link key={o.reviewId} href={`/people/r/${o.reviewId}`} style={{ display: "inline-flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                        <Chip label={o.chip.label} tone={o.chip.tone} />
                        <span className="rv-small" style={{ margin: 0 }}>
                          {o.campaignName}
                        </span>
                      </Link>
                    ))}
                  </div>
                ) : (
                  <span className="rv-muted">None</span>
                )}
              </td>
              <td data-l="Objectives">{r.objectives}</td>
              <td data-l="Last completed" className="nowrap">
                {r.lastCompleted ?? <span className="rv-muted">None</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
