"use client";

// Page d'une review. Ce que la personne voit dépend de son rôle et de l'état :
// - son côté à remplir (brouillon sauvegardé en continu, puis envoi) ;
// - son côté envoyé, l'autre encore caché (évaluations à l'aveugle) ;
// - les deux côtés révélés, puis le compte-rendu du manager et l'accusé de lecture ;
// - pour la liste RH : tout ce qui est envoyé, jamais les brouillons (filtré côté serveur).

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Banner } from "@/components/ui/banner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { formatDay, formatShort } from "@/lib/reviews/dates";
import { MAX_PROPOSALS, questionsForSide } from "@/lib/reviews/status";
import { isStarStatus, objectiveScale, objectiveStatusText, PERFORMANCE_SCALE } from "@/lib/reviews/templates";
import type { Answers, ProposedObjective, ReviewQuestion, Side } from "@/lib/reviews/types";
import type { ReviewPageData } from "@/lib/reviews/views";
import { Chip, ObjectiveChip, PageHead, StarIcon, Stars, Steps } from "../../../_components/ui";
import { slackSentence, useReviewsApi } from "../../../_components/use-api";

export function ReviewScreen({ data }: { data: ReviewPageData }) {
  const { review, campaign, role, mySide, employee, manager } = data;
  const both = !!(review.selfSubmittedAt && review.managerSubmittedAt);
  const mySubmittedAt = mySide === "self" ? review.selfSubmittedAt : mySide === "manager" ? review.managerSubmittedAt : null;
  const isOpen = campaign.status === "open" && !review.cancelledAt;

  const crumbs = role === "employee" ? [{ href: "/people", label: "My reviews" }] : [{ href: "/people/team", label: "Team" }];

  let main: React.ReactNode;
  if (review.cancelledAt) {
    main = (
      <>
        <Banner tone="neutral" title="This review was cancelled">
          No more reminders. What was submitted stays in the history.
        </Banner>
        <Partial data={data} />
      </>
    );
  } else if (mySide && isOpen && !both && !mySubmittedAt) {
    main = <SideForm data={data} side={mySide} />;
  } else if (mySide && isOpen && !both && mySubmittedAt) {
    main = <SubmittedOwn data={data} side={mySide} />;
  } else if (both) {
    main = (
      <>
        <Revealed data={data} />
        <Closing data={data} />
      </>
    );
  } else {
    main = <Partial data={data} />;
  }

  return (
    <>
      <PageHead
        crumbs={crumbs}
        title={role === "employee" ? campaign.name : `${campaign.name} · ${employee.name}`}
        subtitle={[employee.name, employee.jobTitle, `Manager: ${manager?.name ?? "not set"}`].filter(Boolean).join(" · ")}
        right={<Chip label={data.chip.label} tone={data.chip.tone} />}
      />
      <Steps status={data.status} />
      <div className="rv-split">
        <div className="rv-col">{main}</div>
        <aside className="rv-col">
          <ContextPanel data={data} />
        </aside>
      </div>
    </>
  );
}

// ------------------------------------------------------------------ Formulaire

function emptyAnswers(a: Answers | null): Answers {
  return {
    objectives: { ...(a?.objectives ?? {}) },
    proposals: [...(a?.proposals ?? [])],
    values: { ...(a?.values ?? {}) },
    comments: { ...(a?.comments ?? {}) },
  };
}

function SideForm({ data, side }: { data: ReviewPageData; side: Side }) {
  const { review, campaign } = data;
  const { call, busy, toast, refresh } = useReviewsApi();
  const [answers, setAnswers] = useState<Answers>(() => emptyAnswers(side === "self" ? review.selfAnswers : review.managerAnswers));
  const latest = useRef(answers);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [save, setSave] = useState<"idle" | "pending" | "saving" | "saved" | "error">("idle");
  const [missing, setMissing] = useState<string[]>([]);
  const url = `/api/reviews/r/${review.id}`;

  const persist = useCallback(
    async (next: Answers) => {
      setSave("saving");
      const r = await call("save", url, "PATCH", { side, answers: next }, { refresh: false, quiet: true });
      setSave(r?.ok ? "saved" : "error");
    },
    [call, side, url],
  );

  // Brouillon pas encore envoyé au départ de la page : envoyé quand même.
  useEffect(() => {
    return () => {
      if (timer.current) {
        clearTimeout(timer.current);
        void fetch(url, {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ side, answers: latest.current }),
          keepalive: true,
        }).catch(() => undefined);
      }
    };
  }, [side, url]);

  const update = (fn: (a: Answers) => Answers, clears: string) => {
    const next = fn(latest.current);
    latest.current = next;
    setAnswers(next);
    setMissing((m) => m.filter((x) => x !== clears));
    setSave("pending");
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      timer.current = null;
      void persist(next);
    }, 900);
  };

  const setObjective = (id: string, patch: { status?: string; comment?: string }) =>
    update((a) => ({ ...a, objectives: { ...a.objectives, [id]: { ...(a.objectives?.[id] ?? {}), ...patch } } }), `objective:${id}`);
  const setValue = (qid: string, value: string | number) => update((a) => ({ ...a, values: { ...a.values, [qid]: value } }), qid);
  const setComment = (qid: string, comment: string) => update((a) => ({ ...a, comments: { ...a.comments, [qid]: comment } }), `comment:${qid}`);

  const submit = async () => {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    const r = await call("submit", url, "POST", { action: "submit", side, answers: latest.current }, { refresh: false, quiet: true });
    if (!r) {
      toast("Network error. Check your connection and try again.", "error");
      return;
    }
    if (!r.ok) {
      setMissing(r.missing ?? []);
      toast(r.error ?? "Could not submit.", "error");
      requestAnimationFrame(() => document.querySelector(".rv-invalid-anchor")?.scrollIntoView({ behavior: "smooth", block: "center" }));
      return;
    }
    const other = side === "self" ? (data.manager?.firstName ?? "Your manager") : data.employee.firstName;
    toast(
      r.ready
        ? `Submitted. Both sides are in: you can now read each other's answers.${slackSentence(r)}`
        : `Submitted. ${other} sees your answers once they submit theirs.`,
      "success",
    );
    refresh();
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const questions = questionsForSide(data.questions, side);
  const rated = questions.filter((q) => q.type === "score");
  const others = questions.filter((q) => q.type !== "score");
  const scale = objectiveScale(campaign.kind);
  const stars = campaign.kind === "year_end";
  const prev = data.previousMine;
  const field = (q: ReviewQuestion) => (
    <QuestionField
      key={q.id}
      q={q}
      value={answers.values?.[q.id]}
      comment={answers.comments?.[q.id] ?? ""}
      previous={prev?.values[q.id] ? { name: prev.name, value: prev.values[q.id] } : null}
      invalid={missing.includes(q.id)}
      onChange={(v) => setValue(q.id, v)}
      onComment={(c) => setComment(q.id, c)}
    />
  );
  const saveLabel =
    save === "saving" ? "Saving…" : save === "saved" ? "✓ Saved" : save === "error" ? "Not saved, check your connection" : save === "pending" ? "Editing…" : "Your answers are saved as you type";

  return (
    <>
      <div className="rv-card">
        {campaign.kind === "kickoff" ? (
          <ProposalsEditor
            data={data}
            side={side}
            proposals={answers.proposals ?? []}
            invalid={missing.includes("objectives")}
            onChange={(list) => update((a) => ({ ...a, proposals: list }), "objectives")}
          />
        ) : (
          <>
            <h2>{side === "self" ? "Your objectives" : `${data.employee.firstName}'s objectives`}</h2>
            {data.objectives.length ? (
              <p className="rv-sub" style={{ marginBottom: 6 }}>
                {stars ? "Rate each objective from 1 to 5 stars, with a comment if useful." : "Give each objective a status, with a comment if useful."}
              </p>
            ) : (
              <p className="rv-sub">No objectives were set for {campaign.year}. Skip to the questions.</p>
            )}
            {data.objectives.map((o) => {
              const v = answers.objectives?.[o.id] ?? {};
              const invalid = missing.includes(`objective:${o.id}`);
              const before = prev?.objectives[o.id];
              return (
                <div key={o.id} className={`rv-objective${invalid ? " invalid rv-invalid-anchor" : ""}`}>
                  <div>
                    <span className="rv-strong">{o.title}</span>
                    {o.measure ? <span className="rv-small">Measured on: {o.measure}</span> : null}
                    {before ? (
                      <span className="rv-prev">
                        Your answer at the {prev?.name}: {objectiveStatusText(before)}
                      </span>
                    ) : null}
                  </div>
                  {stars ? (
                    <StarInput value={isStarStatus(v.status) ? Number(v.status) : 0} onChange={(n) => setObjective(o.id, { status: String(n) })} label={`Rating of ${o.title}`} />
                  ) : (
                    <Choices options={scale} value={v.status ?? null} onChange={(s) => setObjective(o.id, { status: s })} label={`Status of ${o.title}`} />
                  )}
                  <Textarea
                    minRows={2}
                    value={v.comment ?? ""}
                    placeholder="Comment (optional)"
                    aria-label={`Comment on ${o.title}`}
                    onChange={(e) => setObjective(o.id, { comment: e.target.value })}
                  />
                  {invalid ? <p className="rv-error">{stars ? "Pick a rating." : "Pick a status."}</p> : null}
                </div>
              );
            })}
          </>
        )}

        {rated.length ? (
          <>
            <h2 style={{ marginTop: 22 }}>Rate from 1 to 5 stars</h2>
            <p className="rv-sub" style={{ marginBottom: 6 }}>
              {side === "self" ? "How you see yourself" : `How you see ${data.employee.firstName}`} on each point, with a comment if useful.
            </p>
            {rated.map(field)}
          </>
        ) : null}
        {others.length ? (
          <>
            <h2 style={{ marginTop: 22 }}>Questions</h2>
            {others.map(field)}
          </>
        ) : null}
      </div>

      <div className="rv-bar">
        <span className="rv-small" style={{ margin: 0, color: save === "error" ? "#b42318" : save === "saved" ? "#0b7a50" : undefined, fontWeight: 600 }}>
          {saveLabel}
        </span>
        <Button variant="primary" onClick={submit} loading={busy === "submit"}>
          Submit my assessment
        </Button>
      </div>
    </>
  );
}

/** Choix exclusif qui passe à la ligne sur mobile (statuts, échelle de performance). */
function Choices({ options, value, onChange, label }: { options: readonly string[]; value: string | null; onChange: (v: string) => void; label: string }) {
  return (
    <div className="ds-segmented" role="group" aria-label={label} style={{ flexWrap: "wrap", maxWidth: "100%" }}>
      {options.map((o) => (
        <button key={o} type="button" className="ds-segmented-item" aria-pressed={value === o} onClick={() => onChange(o)}>
          {o}
        </button>
      ))}
    </div>
  );
}

/** Saisie de 1 à 5 étoiles : clic, survol, flèches du clavier. */
function StarInput({ value, onChange, label }: { value: number; onChange: (n: number) => void; label: string }) {
  const [hover, setHover] = useState(0);
  return (
    <span
      className="rv-starinput"
      role="radiogroup"
      aria-label={label}
      onMouseLeave={() => setHover(0)}
      onKeyDown={(e) => {
        if (e.key === "ArrowRight" || e.key === "ArrowUp") {
          e.preventDefault();
          onChange(Math.min(5, (value || 0) + 1));
        }
        if (e.key === "ArrowLeft" || e.key === "ArrowDown") {
          e.preventDefault();
          onChange(Math.max(1, (value || 1) - 1));
        }
      }}
    >
      {[1, 2, 3, 4, 5].map((n) => (
        <button
          key={n}
          type="button"
          role="radio"
          aria-checked={value === n}
          aria-label={`${n} star${n > 1 ? "s" : ""}`}
          tabIndex={value ? (value === n ? 0 : -1) : n === 1 ? 0 : -1}
          onMouseEnter={() => setHover(n)}
          onClick={() => onChange(n)}
        >
          <StarIcon filled={n <= value} preview={n > value && n <= hover} size={26} />
        </button>
      ))}
      <span className="rv-small" style={{ margin: "0 0 0 6px" }}>
        {value ? `${value}/5` : "Not rated"}
      </span>
    </span>
  );
}

function QuestionField({
  q,
  value,
  comment,
  previous,
  invalid,
  onChange,
  onComment,
}: {
  q: ReviewQuestion;
  value: string | number | undefined;
  comment: string;
  previous: { name: string; value: number } | null;
  invalid: boolean;
  onChange: (v: string | number) => void;
  onComment: (c: string) => void;
}) {
  const id = `q-${q.id}`;
  return (
    <div className={`rv-field${invalid ? " rv-invalid-anchor" : ""}`}>
      <label className="rv-field-label" htmlFor={q.type === "text" ? id : undefined}>
        {q.label}
        {q.required ? <em> *</em> : null}
      </label>
      {q.help ? <p className="rv-small" style={{ margin: "-2px 0 8px" }}>{q.help}</p> : null}
      {q.type === "text" ? (
        <Textarea id={id} minRows={3} value={typeof value === "string" ? value : ""} invalid={invalid} placeholder="Your answer" onChange={(e) => onChange(e.target.value)} />
      ) : q.type === "score" ? (
        <>
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <StarInput value={typeof value === "number" ? value : 0} onChange={onChange} label={q.label} />
            {previous ? (
              <span className="rv-prev">
                Your rating at the {previous.name}: {previous.value}/5
              </span>
            ) : null}
          </div>
          <Textarea minRows={2} value={comment} placeholder="Comment (optional)" aria-label={`Comment on ${q.label}`} onChange={(e) => onComment(e.target.value)} />
        </>
      ) : (
        <Choices options={PERFORMANCE_SCALE} value={typeof value === "string" ? value : null} onChange={onChange} label={q.label} />
      )}
      {invalid ? <p className="rv-error">{q.type === "score" ? "Pick a rating." : "Required."}</p> : null}
    </div>
  );
}

// ------------------------------------------------------------------ Objectifs du kick-off

/**
 * Kick-off : les objectifs que CE côté propose, dans son propre brouillon.
 * L'autre côté écrit les siens ; on compare au 1:1, puis le manager écrit la
 * liste convenue. Personne ne modifie ce que l'autre a écrit, et le salarié ne
 * touche jamais à la liste officielle de l'année.
 */
function ProposalsEditor({
  data,
  side,
  proposals,
  invalid,
  onChange,
}: {
  data: ReviewPageData;
  side: Side;
  proposals: ProposedObjective[];
  invalid: boolean;
  onChange: (list: ProposedObjective[]) => void;
}) {
  const other = side === "self" ? (data.manager?.firstName ?? "Your manager") : data.employee.firstName;
  const rows: ProposedObjective[] = proposals.length ? proposals : [{ title: "", measure: "" }];
  const set = (i: number, patch: Partial<ProposedObjective>) => onChange(rows.map((p, j) => (j === i ? { ...p, ...patch } : p)));
  const existing = data.objectives.filter((o) => !o.droppedAt);
  return (
    <div className={invalid ? "rv-invalid-anchor" : undefined}>
      <h2>{side === "self" ? `Objectives you propose for ${data.campaign.year}` : `Objectives you propose for ${data.employee.firstName} in ${data.campaign.year}`}</h2>
      <p className="rv-sub" style={{ marginBottom: 12 }}>
        3 to 5 objectives, each with how it will be measured. {other} writes their own proposals at the same time: you compare them at the 1:1, then{" "}
        {side === "self" ? `${other} writes the agreed list` : "you write the agreed list"}.
      </p>
      {existing.length ? (
        <div className="rv-card soft" style={{ marginBottom: 12, padding: "12px 14px" }}>
          <span className="rv-strong">Already set for {data.campaign.year}</span>
          {existing.map((o) => (
            <span key={o.id} className="rv-small">
              {o.title}
              {o.measure ? ` · ${o.measure}` : ""}
            </span>
          ))}
        </div>
      ) : null}
      {rows.map((p, i) => (
        <div key={i} className="rv-define">
          <Input value={p.title} placeholder="Objective" aria-label={`Objective ${i + 1}`} onChange={(e) => set(i, { title: e.target.value })} />
          <Input value={p.measure ?? ""} placeholder="How we'll measure it" aria-label={`How objective ${i + 1} is measured`} onChange={(e) => set(i, { measure: e.target.value })} />
          <Button variant="ghost" onClick={() => onChange(rows.filter((_, j) => j !== i))} disabled={rows.length === 1 && !p.title && !p.measure} aria-label={`Remove objective ${i + 1}`}>
            Remove
          </Button>
        </div>
      ))}
      {rows.length < MAX_PROPOSALS ? (
        <Button size="sm" onClick={() => onChange([...rows, { title: "", measure: "" }])}>
          Add an objective
        </Button>
      ) : null}
      {invalid ? <p className="rv-error">Propose at least one objective.</p> : null}
    </div>
  );
}

function ProposalsCard({ title, proposals }: { title: string; proposals: ProposedObjective[] | undefined }) {
  const list = (proposals ?? []).filter((p) => p.title?.trim());
  return (
    <div className="rv-card">
      <h2>{title}</h2>
      {list.length ? (
        list.map((p, i) => (
          <div key={i} className="rv-row">
            <span className="rv-grow">
              <span className="rv-strong">{p.title}</span>
              {p.measure ? <span className="rv-small">Measured on: {p.measure}</span> : null}
            </span>
          </div>
        ))
      ) : (
        <p className="rv-sub">No objective proposed.</p>
      )}
    </div>
  );
}

/** Liste convenue au kick-off : les objectifs officiels créés à la clôture (ceux abandonnés plus tard restent, barrés). */
function AgreedObjectivesCard({ data }: { data: ReviewPageData }) {
  const at = data.review.completedAt ?? "";
  const agreed = data.objectives.filter((o) => o.createdAt <= at);
  return (
    <div className="rv-card">
      <h2>Agreed objectives for {data.campaign.year}</h2>
      {agreed.length ? (
        agreed.map((o) => (
          <div key={o.id} className="rv-row">
            <span className="rv-grow">
              {o.droppedAt ? <s className="rv-muted">{o.title}</s> : <span className="rv-strong">{o.title}</span>}
              <span className="rv-small">
                {o.droppedAt ? `Dropped ${formatShort(o.droppedAt)}: ${o.droppedReason ?? ""}` : o.measure ? `Measured on: ${o.measure}` : ""}
              </span>
            </span>
          </div>
        ))
      ) : (
        <p className="rv-sub">No objective recorded.</p>
      )}
      <p className="rv-small" style={{ marginTop: 10 }}>
        Written by {data.manager?.firstName ?? "the manager"} after the 1:1. Only {data.manager?.firstName ?? "the manager"} can change this list during the year.
      </p>
    </div>
  );
}

// ------------------------------------------------------------------ Lecture

function formatValue(q: ReviewQuestion, v: string | number | undefined): React.ReactNode {
  if (v == null || v === "") return <span className="rv-muted">No answer</span>;
  if (q.type === "score" && typeof v === "number") return <Stars value={v} label={q.label} />;
  return String(v);
}

/** Une réponse : valeur (texte, étoiles, niveau) et, sous une note en étoiles, son commentaire. */
function AnswerValue({ q, answers }: { q: ReviewQuestion; answers: Answers | null | undefined }) {
  const comment = q.type === "score" ? answers?.comments?.[q.id] : undefined;
  return (
    <>
      <p className="rv-answer">{formatValue(q, answers?.values?.[q.id])}</p>
      {comment ? <p className="rv-answer rv-pre" style={{ marginTop: 4 }}>{comment}</p> : null}
    </>
  );
}

function AnswersCard({ title, questions, answers }: { title: string; questions: ReviewQuestion[]; answers: Answers | null }) {
  return (
    <div className="rv-card">
      <h2>{title}</h2>
      {questions.length ? (
        questions.map((q) => (
          <div key={q.id} className="rv-q">
            <span className="rv-small" style={{ margin: 0 }}>
              {q.label}
            </span>
            <AnswerValue q={q} answers={answers} />
          </div>
        ))
      ) : (
        <p className="rv-sub">No questions on this side.</p>
      )}
    </div>
  );
}

/**
 * Questions posées aux deux côtés, révélées : les deux réponses côte à côte,
 * question par question. Un écart de 2 étoiles ou plus est signalé (sujet du 1:1).
 */
function CompareCard({ data, questions }: { data: ReviewPageData; questions: ReviewQuestion[] }) {
  const { review, employee, manager } = data;
  const mgr = manager?.firstName ?? "Manager";
  return (
    <div className="rv-card">
      <h2>Side by side</h2>
      <p className="rv-sub" style={{ marginBottom: 6 }}>
        Answered by both. A gap of 2 stars or more is flagged: worth discussing at the 1:1.
      </p>
      {questions.map((q) => {
        const a = review.selfAnswers?.values?.[q.id];
        const b = review.managerAnswers?.values?.[q.id];
        const gap = q.type === "score" && typeof a === "number" && typeof b === "number" ? Math.abs(a - b) : 0;
        return (
          <div key={q.id} className="rv-q">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <span className="rv-strong">{q.label}</span>
              {gap >= 2 ? <Chip label={`Gap of ${gap} stars`} tone="warn" /> : null}
            </div>
            <div className="rv-pair">
              <div>
                <span className="rv-small" style={{ margin: 0 }}>
                  {employee.firstName}
                </span>
                <AnswerValue q={q} answers={review.selfAnswers} />
              </div>
              <div>
                <span className="rv-small" style={{ margin: 0 }}>
                  {mgr}
                </span>
                <AnswerValue q={q} answers={review.managerAnswers} />
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

function OwnObjectives({ data, answers }: { data: ReviewPageData; answers: Answers | null }) {
  if (data.campaign.kind === "kickoff" || !data.objectives.length) return null;
  return (
    <div className="rv-card">
      <h2>Objectives</h2>
      {data.objectives.map((o) => (
        <div key={o.id} className="rv-row">
          <span className="rv-grow">
            <span className="rv-strong">{o.title}</span>
            {answers?.objectives?.[o.id]?.comment ? <span className="rv-small rv-pre">{answers.objectives[o.id].comment}</span> : null}
          </span>
          <ObjectiveChip status={answers?.objectives?.[o.id]?.status} />
        </div>
      ))}
    </div>
  );
}

function SubmittedOwn({ data, side }: { data: ReviewPageData; side: Side }) {
  const { call, busy } = useReviewsApi();
  const at = side === "self" ? data.review.selfSubmittedAt : data.review.managerSubmittedAt;
  const answers = side === "self" ? data.review.selfAnswers : data.review.managerAnswers;
  const other = side === "self" ? (data.manager?.firstName ?? "Your manager") : data.employee.firstName;
  return (
    <>
      <Banner tone="ok" title={`You submitted your assessment on ${formatShort(at)}`}>
        {other}&apos;s answers appear here once they submit theirs. Until then you can still change yours.
      </Banner>
      {data.campaign.kind === "kickoff" ? (
        <ProposalsCard title="Objectives you proposed" proposals={answers?.proposals} />
      ) : (
        <OwnObjectives data={data} answers={answers} />
      )}
      <AnswersCard title="Your answers" questions={questionsForSide(data.questions, side)} answers={answers} />
      <div>
        <Button onClick={() => call("edit", `/api/reviews/r/${data.review.id}`, "POST", { action: "edit", side })} loading={busy === "edit"}>
          Edit my answers
        </Button>
      </div>
    </>
  );
}

function Revealed({ data }: { data: ReviewPageData }) {
  const { review, campaign, employee, manager } = data;
  const mgr = manager?.firstName ?? "Manager";
  // Questions des deux côtés : comparées question par question ; les autres, carte par côté.
  const shared = data.questions.filter((q) => q.audience === "both");
  const selfOnly = data.questions.filter((q) => q.audience === "employee");
  const managerOnly = data.questions.filter((q) => q.audience === "manager");
  const selfCard = <AnswersCard title={`${employee.firstName}'s answers`} questions={selfOnly} answers={review.selfAnswers} />;
  const managerCard = <AnswersCard title={`${mgr}'s answers`} questions={managerOnly} answers={review.managerAnswers} />;
  return (
    <>
      {campaign.kind === "kickoff" ? (
        <div className="rv-grid2 eq">
          <ProposalsCard title={`Objectives proposed by ${employee.firstName}`} proposals={review.selfAnswers?.proposals} />
          <ProposalsCard title={`Objectives proposed by ${mgr}`} proposals={review.managerAnswers?.proposals} />
        </div>
      ) : (
        <div className="rv-card">
          <h2>{campaign.kind === "year_end" ? "Objective ratings" : "Objectives"}</h2>
          {data.objectives.length ? (
            <div className="rv-table-wrap">
              <table className="rv-table rv-stack">
                <thead>
                  <tr>
                    <th>Objective</th>
                    <th>{employee.firstName}</th>
                    <th>{mgr}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.objectives.map((o) => {
                    const a = review.selfAnswers?.objectives?.[o.id];
                    const b = review.managerAnswers?.objectives?.[o.id];
                    return (
                      <tr key={o.id}>
                        <td data-l="Objective" className="rv-strong">
                          {o.title}
                        </td>
                        <td data-l={employee.firstName}>
                          <ObjectiveChip status={a?.status} />
                          {a?.comment ? <small className="rv-pre">{a.comment}</small> : null}
                        </td>
                        <td data-l={mgr}>
                          <ObjectiveChip status={b?.status} />
                          {b?.comment ? <small className="rv-pre">{b.comment}</small> : null}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="rv-sub">No objectives were tracked for {campaign.year}.</p>
          )}
        </div>
      )}
      {shared.length ? <CompareCard data={data} questions={shared} /> : null}
      {selfOnly.length && managerOnly.length ? (
        <div className="rv-grid2 eq">
          {selfCard}
          {managerCard}
        </div>
      ) : (
        <>
          {selfOnly.length ? selfCard : null}
          {managerOnly.length ? managerCard : null}
        </>
      )}
    </>
  );
}

function Closing({ data }: { data: ReviewPageData }) {
  const { review, campaign, employee, manager, mySide } = data;
  const [editing, setEditing] = useState(false);
  const mgr = manager?.firstName ?? "The manager";

  if (!review.completedAt) {
    if (mySide === "manager") return <SummaryForm data={data} edit={false} onDone={() => undefined} />;
    return (
      <div className="rv-card soft">
        <h2>Next: the 1:1</h2>
        <p className="rv-sub" style={{ color: "#4a4a52" }}>
          {data.role === "employee"
            ? `${mgr} completes the review after your 1:1, by ${formatDay(campaign.meetingBy)}. You'll get a Slack message to read the summary.`
            : `Waiting for the 1:1. ${mgr} completes it by ${formatDay(campaign.meetingBy)}.`}
        </p>
      </div>
    );
  }

  return (
    <>
      {editing && mySide === "manager" && !review.acknowledgedAt ? (
        <SummaryForm data={data} edit onDone={() => setEditing(false)} />
      ) : (
        <div className="rv-card hl">
          <h2>Summary and next steps</h2>
          <span className="rv-small">
            1:1 held on {formatDay(review.meetingOn)} · completed by {mgr} on {formatShort(review.completedAt)}
          </span>
          <p className="rv-pre" style={{ margin: "12px 0 0" }}>
            {review.summary}
          </p>
          {mySide === "manager" && !review.acknowledgedAt ? (
            <div style={{ marginTop: 12 }}>
              <Button size="sm" onClick={() => setEditing(true)}>
                Edit the summary
              </Button>
            </div>
          ) : null}
        </div>
      )}
      {campaign.kind === "kickoff" ? <AgreedObjectivesCard data={data} /> : null}
      {review.acknowledgedAt ? (
        <Banner tone="ok" title={`Acknowledged by ${employee.firstName} on ${formatShort(review.acknowledgedAt)}`}>
          {review.employeeComment ? <span className="rv-pre">“{review.employeeComment}”</span> : "No comment."}
        </Banner>
      ) : mySide === "self" ? (
        <AcknowledgeCard data={data} />
      ) : (
        <p className="rv-sub">Waiting for {employee.firstName} to acknowledge the summary.</p>
      )}
    </>
  );
}

type AgreedRow = { key: string; id?: string; title: string; measure: string; sources: string[] };

/** Brouillon de la liste convenue : objectifs déjà là, puis les propositions des deux côtés (dédoublonnées par titre). */
function agreedDraft(data: ReviewPageData): AgreedRow[] {
  const rows: AgreedRow[] = [];
  const byTitle = new Map<string, AgreedRow>();
  const add = (title: string, measure: string | null | undefined, source: string | null, id?: string) => {
    const k = title.trim().toLowerCase();
    if (!k) return;
    const found = byTitle.get(k);
    if (found) {
      if (source && !found.sources.includes(source)) found.sources.push(source);
      if (!found.measure && measure?.trim()) found.measure = measure.trim();
      return;
    }
    const row: AgreedRow = { key: `${rows.length}:${k}`, id, title: title.trim(), measure: (measure ?? "").trim(), sources: source ? [source] : [] };
    rows.push(row);
    byTitle.set(k, row);
  };
  for (const o of data.objectives.filter((x) => !x.droppedAt)) add(o.title, o.measure, null, o.id);
  for (const p of data.review.selfAnswers?.proposals ?? []) add(p.title, p.measure, data.employee.firstName);
  for (const p of data.review.managerAnswers?.proposals ?? []) add(p.title, p.measure, data.manager?.firstName ?? "Manager");
  return rows;
}

function SummaryForm({ data, edit, onDone }: { data: ReviewPageData; edit: boolean; onDone: () => void }) {
  const { review, employee } = data;
  const { call, busy, toast } = useReviewsApi();
  const [summary, setSummary] = useState(review.summary ?? "");
  const [meetingOn, setMeetingOn] = useState(review.meetingOn ?? data.today);
  const [error, setError] = useState(false);
  const withObjectives = data.campaign.kind === "kickoff" && !edit;
  const initialAgreed = useMemo(() => agreedDraft(data), [data]);
  const [agreed, setAgreed] = useState<AgreedRow[]>(initialAgreed);
  const [agreedError, setAgreedError] = useState(false);
  const setRow = (key: string, patch: Partial<AgreedRow>) => {
    setAgreed((rows) => rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));
    setAgreedError(false);
  };
  const submit = async () => {
    const objectives = agreed.filter((r) => r.title.trim()).map((r) => ({ id: r.id, title: r.title, measure: r.measure }));
    if (!summary.trim() || (withObjectives && !objectives.length)) {
      setError(!summary.trim());
      setAgreedError(withObjectives && !objectives.length);
      return;
    }
    const r = await call(
      "complete",
      `/api/reviews/r/${review.id}`,
      "POST",
      { action: edit ? "update_summary" : "complete", summary, meetingOn, ...(withObjectives ? { objectives } : {}) },
      { quiet: false },
    );
    if (r?.ok) {
      toast(edit ? "Summary updated." : `Review completed. ${employee.firstName} can now read the summary.${slackSentence(r)}`, "success");
      onDone();
    }
  };
  return (
    <div className="rv-card hl">
      <h2>{edit ? "Edit the summary" : "Complete the review"}</h2>
      {!edit ? <p className="rv-sub">After your 1:1, write what you agreed. {employee.firstName} reads it and acknowledges it.</p> : null}
      <div className="rv-field" style={{ maxWidth: 240 }}>
        <label className="rv-field-label" htmlFor="meeting-on">
          1:1 held on
        </label>
        <Input id="meeting-on" type="date" value={meetingOn} onChange={(e) => setMeetingOn(e.target.value)} />
      </div>
      {withObjectives ? (
        <div className="rv-field">
          <span className="rv-field-label">
            Agreed objectives for {data.campaign.year} <em>*</em>
          </span>
          <p className="rv-small" style={{ margin: "0 0 8px" }}>
            Both proposals are listed. Keep, rewrite or remove what you agreed at the 1:1: this becomes {employee.firstName}&apos;s list for the year, and{" "}
            {employee.firstName} acknowledges it with the summary.
          </p>
          {agreed.map((r) => (
            <div key={r.key} style={{ padding: "8px 0", borderTop: "1px solid #f1f1f4" }}>
              <div className="rv-define" style={{ marginBottom: 4 }}>
                <Input value={r.title} placeholder="Objective" aria-label="Agreed objective" onChange={(e) => setRow(r.key, { title: e.target.value })} />
                <Input value={r.measure} placeholder="How we'll measure it" aria-label="How it will be measured" onChange={(e) => setRow(r.key, { measure: e.target.value })} />
                <Button variant="ghost" onClick={() => setAgreed((rows) => rows.filter((x) => x.key !== r.key))} aria-label={`Remove ${r.title || "objective"}`}>
                  Remove
                </Button>
              </div>
              <span className="rv-small">
                {r.id ? "Already set before the kick-off" : r.sources.length ? `Proposed by ${r.sources.join(" and ")}` : "Added now"}
              </span>
            </div>
          ))}
          <Button size="sm" onClick={() => setAgreed((rows) => [...rows, { key: `new:${Date.now()}`, title: "", measure: "", sources: [] }])}>
            Add an objective
          </Button>
          {agreedError ? <p className="rv-error">Keep at least one objective.</p> : null}
        </div>
      ) : null}
      <div className="rv-field">
        <label className="rv-field-label" htmlFor="summary">
          Summary and next steps <em>*</em>
        </label>
        <Textarea
          id="summary"
          minRows={4}
          value={summary}
          invalid={error}
          placeholder="What you agreed: decisions, support, next steps"
          onChange={(e) => {
            setSummary(e.target.value);
            setError(false);
          }}
        />
        {error ? <p className="rv-error">Write the summary first.</p> : null}
      </div>
      <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 14, flexWrap: "wrap" }}>
        {edit ? (
          <Button variant="ghost" onClick={onDone}>
            Cancel
          </Button>
        ) : null}
        <Button variant="primary" onClick={submit} loading={busy === "complete"}>
          {edit ? "Save" : "Complete the review"}
        </Button>
      </div>
    </div>
  );
}

function AcknowledgeCard({ data }: { data: ReviewPageData }) {
  const { call, busy } = useReviewsApi();
  const [comment, setComment] = useState("");
  return (
    <div className="rv-card">
      <h2>Acknowledge the summary</h2>
      <p className="rv-sub">
        {data.campaign.kind === "kickoff"
          ? "It confirms you have read the summary and the agreed objectives. If you disagree with something, say it in your comment: it stays next to the summary."
          : "It confirms you have read it. Add a comment if you want: it stays next to the summary."}
      </p>
      <div className="rv-field" style={{ marginTop: 12 }}>
        <Textarea minRows={2} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Comment (optional)" aria-label="Comment" />
      </div>
      <div style={{ marginTop: 12 }}>
        <Button
          variant="primary"
          loading={busy === "ack"}
          onClick={() => call("ack", `/api/reviews/r/${data.review.id}`, "POST", { action: "acknowledge", comment }, { success: "Acknowledged. Thanks!" })}
        >
          Acknowledge
        </Button>
      </div>
    </div>
  );
}

/** Liste RH, campagne close, ou manager qui n'est pas l'auteur : ce qui est lisible, sinon où en est chaque côté. */
function Partial({ data }: { data: ReviewPageData }) {
  const { review, employee, manager } = data;
  const side = (s: Side, name: string) => {
    const answers = s === "self" ? review.selfAnswers : review.managerAnswers;
    const at = s === "self" ? review.selfSubmittedAt : review.managerSubmittedAt;
    const started = s === "self" ? review.selfStarted : review.managerStarted;
    if (answers && (at || data.mySide === s)) {
      return (
        <div key={s} className="rv-col">
          {data.campaign.kind === "kickoff" ? (
            <ProposalsCard title={`Objectives proposed by ${name}`} proposals={answers.proposals} />
          ) : (
            <OwnObjectives data={data} answers={answers} />
          )}
          <AnswersCard title={`${name}'s answers${at ? "" : " (draft)"}`} questions={questionsForSide(data.questions, s)} answers={answers} />
        </div>
      );
    }
    return (
      <div key={s} className="rv-card">
        <h2>{name}&apos;s side</h2>
        <p className="rv-sub">
          {at
            ? `Submitted on ${formatShort(at)}. Hidden until both sides are submitted.`
            : started
              ? `Draft in progress: only ${name} can see it.`
              : "Not started."}
        </p>
      </div>
    );
  };
  return (
    <>
      {data.campaign.status === "closed" && !review.cancelledAt ? (
        <Banner tone="neutral" title="This campaign is closed">
          No more reminders. The review can still be completed after the 1:1.
        </Banner>
      ) : null}
      {side("self", employee.firstName)}
      {side("manager", manager?.firstName ?? "Manager")}
    </>
  );
}

// ------------------------------------------------------------------ Colonne de contexte

function ContextPanel({ data }: { data: ReviewPageData }) {
  const { review, campaign, role, employee, manager } = data;
  const both = !!(review.selfSubmittedAt && review.managerSubmittedAt);
  return (
    <>
      {campaign.status === "open" && !both && !review.cancelledAt && (role === "employee" || role === "manager") ? (
        <div className="rv-card soft">
          <h2>How it works</h2>
          <p className="rv-sub" style={{ color: "#4a4a52" }}>
            {role === "employee" ? `${manager?.firstName ?? "Your manager"} fills in their side` : `You and ${employee.firstName} fill in your sides`} at the same time.
            You see each other&apos;s answers once both are submitted, then you meet for the 1:1.
          </p>
        </div>
      ) : null}
      <div className="rv-card">
        <h2>Dates</h2>
        <div className="rv-row">
          <span className="rv-grow">Assessments due</span>
          <b>{formatDay(campaign.dueOn)}</b>
        </div>
        <div className="rv-row">
          <span className="rv-grow">1:1 by</span>
          <b>{formatDay(campaign.meetingBy)}</b>
        </div>
      </div>
      {campaign.intro ? (
        <div className="rv-card">
          <h2>Note for this campaign</h2>
          <p className="rv-quote rv-pre">{campaign.intro}</p>
        </div>
      ) : null}
      <div className="rv-card">
        <h2>Context</h2>
        {data.previous ? (
          <Link href={`/people/r/${data.previous.id}`} className="rv-row">
            <span className="rv-grow">
              <span className="rv-strong">{data.previous.name}</span>
              <span className="rv-small">{data.previous.detail}</span>
            </span>
            <span aria-hidden="true">›</span>
          </Link>
        ) : (
          <p className="rv-sub">First review of {role === "employee" ? "yours" : employee.firstName} in People.</p>
        )}
        {data.canSeeProgress ? (
          <Link href={`/people/${role === "employee" ? "me" : employee.id}`} className="rv-row">
            <span className="rv-grow">
              <span className="rv-strong">{role === "employee" ? "My progress" : `${employee.firstName}'s progress`}</span>
              <span className="rv-small">Objectives across the year</span>
            </span>
            <span aria-hidden="true">›</span>
          </Link>
        ) : null}
      </div>
    </>
  );
}
