"use client";

// Questions de chaque type d'entretien. Le bloc objectifs est fixe en tête de
// formulaire. Une campagne déjà ouverte garde les questions qu'elle avait.

import { useState } from "react";
import { Banner } from "@/components/ui/banner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { Input } from "@/components/ui/input";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Select } from "@/components/ui/select";
import { DEFAULT_TEMPLATES, KIND_LABELS, OBJECTIVES_BLOCK } from "@/lib/reviews/templates";
import type { Audience, QuestionType, ReviewKind, ReviewQuestion } from "@/lib/reviews/types";
import { Chip } from "../../_components/ui";
import { useReviewsApi } from "../../_components/use-api";

const TYPES: { value: QuestionType; label: string }[] = [
  { value: "text", label: "Text" },
  { value: "score", label: "Stars 1 to 5 + comment" },
  { value: "performance", label: "Performance (4 levels)" },
];
const AUDIENCES: { value: Audience; label: string }[] = [
  { value: "employee", label: "Employee" },
  { value: "manager", label: "Manager" },
  { value: "both", label: "Both" },
];

export function QuestionsTab({ templates, customized }: { templates: Record<ReviewKind, ReviewQuestion[]>; customized: ReviewKind[] }) {
  const [kind, setKind] = useState<ReviewKind>("quarterly");
  return (
    <>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
        <SegmentedControl<ReviewKind>
          options={(["kickoff", "quarterly", "year_end"] as ReviewKind[]).map((k) => ({ value: k, label: KIND_LABELS[k] }))}
          value={kind}
          onChange={setKind}
        />
        <span className="rv-small">Open campaigns keep the questions they were opened with. Changes apply to the next campaigns.</span>
      </div>
      {/* key : repart des questions enregistrées quand on change de type. */}
      <Editor key={kind} kind={kind} initial={templates[kind]} customized={customized.includes(kind)} />
    </>
  );
}

function Editor({ kind, initial, customized }: { kind: ReviewKind; initial: ReviewQuestion[]; customized: boolean }) {
  const { call, busy } = useReviewsApi();
  const { confirm, dialog } = useConfirm();
  const [questions, setQuestions] = useState<ReviewQuestion[]>(initial);
  const [dirty, setDirty] = useState(false);

  const edit = (i: number, patch: Partial<ReviewQuestion>) => {
    setQuestions((qs) => qs.map((q, j) => (j === i ? { ...q, ...patch } : q)));
    setDirty(true);
  };
  const move = (i: number, d: -1 | 1) => {
    setQuestions((qs) => {
      const next = [...qs];
      const j = i + d;
      if (j < 0 || j >= next.length) return qs;
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });
    setDirty(true);
  };
  const remove = (i: number) => {
    setQuestions((qs) => qs.filter((_, j) => j !== i));
    setDirty(true);
  };
  const add = () => {
    setQuestions((qs) => [...qs, { id: `c${Date.now().toString(36)}`, label: "", type: "text", audience: "employee", required: false }]);
    setDirty(true);
  };
  const save = async () => {
    const r = await call("save", `/api/reviews/admin/templates/${kind}`, "PUT", { questions }, { success: "Questions saved." });
    if (r?.ok) setDirty(false);
  };
  const reset = async () => {
    const ok = await confirm({
      title: "Back to the default questions?",
      description: `The ${KIND_LABELS[kind].toLowerCase()} questions go back to the defaults. Open campaigns keep theirs.`,
      confirmLabel: "Reset",
      danger: true,
    });
    if (!ok) return;
    const r = await call("reset", `/api/reviews/admin/templates/${kind}`, "DELETE", undefined, { success: "Default questions restored." });
    if (r?.ok) {
      setQuestions(DEFAULT_TEMPLATES[kind]);
      setDirty(false);
    }
  };

  return (
    <>
      <div className="rv-card soft">
        <span className="rv-strong">Objectives block</span> <Chip label="Always first" tone="brand" />
        <p className="rv-sub" style={{ marginTop: 6 }}>
          {OBJECTIVES_BLOCK[kind]}
        </p>
      </div>
      <div className="rv-card">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, marginBottom: 6, flexWrap: "wrap" }}>
          <h2 style={{ margin: 0 }}>{KIND_LABELS[kind]} questions</h2>
          {customized ? <Chip label="Edited" tone="neutral" /> : <Chip label="Default" tone="neutral" />}
        </div>
        {questions.map((q, i) => (
          <div key={q.id} className="rv-qrow">
            <Input value={q.label} placeholder="Question" aria-label={`Question ${i + 1}`} onChange={(e) => edit(i, { label: e.target.value })} invalid={!q.label.trim()} />
            <Select size="sm" aria-label="Type" value={q.type} options={TYPES} onChange={(e) => edit(i, { type: e.target.value as QuestionType })} />
            <Select size="sm" aria-label="Who answers" value={q.audience} options={AUDIENCES} onChange={(e) => edit(i, { audience: e.target.value as Audience })} />
            <Checkbox checked={q.required} onChange={(c) => edit(i, { required: c })} label="Required" />
            <span style={{ display: "inline-flex", gap: 4 }}>
              <Button size="sm" variant="ghost" onClick={() => move(i, -1)} disabled={i === 0} aria-label="Move up">
                ↑
              </Button>
              <Button size="sm" variant="ghost" onClick={() => move(i, 1)} disabled={i === questions.length - 1} aria-label="Move down">
                ↓
              </Button>
              <Button size="sm" variant="ghost" onClick={() => remove(i)} aria-label="Delete question">
                ✕
              </Button>
            </span>
          </div>
        ))}
        <div style={{ display: "flex", justifyContent: "space-between", gap: 8, marginTop: 14, flexWrap: "wrap" }}>
          <Button onClick={add}>Add a question</Button>
          <span style={{ display: "flex", gap: 8 }}>
            {customized ? (
              <Button variant="ghost" onClick={reset} loading={busy === "reset"}>
                Reset to default
              </Button>
            ) : null}
            <Button variant="primary" onClick={save} disabled={!dirty || questions.some((q) => !q.label.trim())} loading={busy === "save"}>
              Save
            </Button>
          </span>
        </div>
        {dirty ? (
          <div style={{ marginTop: 12 }}>
            <Banner tone="info">Unsaved changes.</Banner>
          </div>
        ) : null}
      </div>
      {dialog}
    </>
  );
}
