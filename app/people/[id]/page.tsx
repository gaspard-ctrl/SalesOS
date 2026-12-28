import Link from "next/link";
import { redirect } from "next/navigation";
import { loadPerson, reviewsContext, type PersonData } from "@/lib/reviews/views";
import { safeLoad } from "../_components/load";
import { Chip, NoAccess, PageHead, SetupNotice, StatusPair } from "../_components/ui";
import { ObjectivesEditor } from "./_components/objectives-editor";

// Progression d'une personne sur une année : une ligne par objectif, une
// colonne par rendez-vous (kick-off, Q1 à Q3, bilan), statut convenu à chaque
// check-in. Visible de la personne, de son manager actuel et de la liste RH.

export const dynamic = "force-dynamic";

export const metadata = { title: "Progress" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function PersonPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ year?: string }> }) {
  const { id } = await params;
  const { year } = await searchParams;
  const res = await safeLoad(async (): Promise<PersonData | null> => {
    const ctx = await reviewsContext();
    if (!ctx) redirect("/sign-in");
    const userId = id === "me" ? ctx.viewer.id : id;
    return UUID.test(userId) ? loadPerson(ctx, userId, year ? Number(year) : null) : null;
  });
  if (res.setupError !== null) return <SetupNotice message={res.setupError} />;
  const data = res.data;
  if (!data) return <NoAccess message="Only the person, their manager and the HR list can see this page." />;

  const base = `/people/${data.isSelf ? "me" : data.person.id}`;
  return (
    <>
      <PageHead
        crumbs={data.isSelf ? [{ href: "/people", label: "My reviews" }] : [{ href: "/people/team", label: "Team" }]}
        title={data.isSelf ? "My progress" : data.person.name}
        subtitle={[data.person.jobTitle, `Manager: ${data.person.managerName ?? "not set"}`].filter(Boolean).join(" · ")}
        right={
          <>
            {data.years.length > 1 ? (
              <div className="ds-segmented" role="group" aria-label="Year">
                {data.years.map((y) => (
                  <Link key={y} href={`${base}?year=${y}`} className="ds-segmented-item" aria-pressed={y === data.year}>
                    {y}
                  </Link>
                ))}
              </div>
            ) : null}
            {data.canEdit ? (
              <ObjectivesEditor
                employeeId={data.person.id}
                year={data.year}
                objectives={data.objectives.map((o) => ({ id: o.id, title: o.title, measure: o.measure, droppedAt: o.droppedAt, droppedReason: o.droppedReason }))}
                kickoffCompleted={data.kickoffCompleted}
              />
            ) : null}
          </>
        }
      />
      {data.lockedNote ? <p className="rv-sub">{data.lockedNote}</p> : null}

      <div className="rv-card">
        <h2>Objectives {data.year}</h2>
        {data.objectives.length ? (
          <>
            <div className="rv-table-wrap">
              <table className="rv-table rv-stack">
                <thead>
                  <tr>
                    <th>Objective</th>
                    {data.columns.map((c) => (
                      <th key={c.key}>{c.reviewId ? <Link href={`/people/r/${c.reviewId}`}>{c.label}</Link> : c.label}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.objectives.map((o) => (
                    <tr key={o.id}>
                      <td data-l="Objective">
                        {o.droppedAt ? (
                          <>
                            <s className="rv-muted">{o.title}</s>
                            <small>Dropped: {o.droppedReason}</small>
                          </>
                        ) : (
                          <>
                            <span className="rv-strong">{o.title}</span>
                            {o.measure ? <small>{o.measure}</small> : null}
                          </>
                        )}
                      </td>
                      {o.cells.map((cell, i) => (
                        <td key={data.columns[i].key} data-l={data.columns[i].label} className="nowrap">
                          {cell.kind === "status" ? (
                            <StatusPair self={cell.self} manager={cell.manager} selfName={cell.selfName} managerName={cell.managerName} />
                          ) : cell.kind === "text" ? (
                            <span className="rv-muted">{cell.text}</span>
                          ) : null}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="rv-small" style={{ marginTop: 10 }}>
              At each check-in, the status each of you gave once both sides are submitted: one chip when you agree, both when you don&apos;t. Only the manager changes this list.
            </p>
          </>
        ) : (
          <p className="rv-sub">No objectives for {data.year} yet. They are set during the kick-off{data.canEdit ? ", or here with Edit objectives" : ""}.</p>
        )}
      </div>

      <div className="rv-card">
        <h2>Reviews {data.year}</h2>
        {data.reviews.length ? (
          data.reviews.map((r) => (
            <Link key={r.reviewId} href={`/people/r/${r.reviewId}`} className="rv-row">
              <span className="rv-grow">
                <span className="rv-strong">{r.campaignName}</span>
                <span className="rv-small">{r.detail}</span>
              </span>
              <Chip label={r.chip.label} tone={r.chip.tone} />
            </Link>
          ))
        ) : (
          <p className="rv-sub">No review this year.</p>
        )}
      </div>
    </>
  );
}
