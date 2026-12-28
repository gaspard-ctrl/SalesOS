"use client";

// Édition des objectifs d'une personne pour une année (manager, liste RH, ou
// la personne elle-même avant la clôture de son kick-off). Après le kick-off,
// un objectif ne se supprime plus : il s'abandonne avec une raison et reste
// dans l'historique.

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { Drawer } from "@/components/ui/drawer";
import { Input } from "@/components/ui/input";
import { useReviewsApi } from "../../_components/use-api";

type Obj = { id: string; title: string; measure: string | null; droppedAt: string | null; droppedReason: string | null };

export function ObjectivesEditor({ employeeId, year, objectives, kickoffCompleted }: { employeeId: string; year: number; objectives: Obj[]; kickoffCompleted: boolean }) {
  const [open, setOpen] = useState(false);
  const { call, busy } = useReviewsApi();
  const [title, setTitle] = useState("");
  const [measure, setMeasure] = useState("");

  const add = async () => {
    if (!title.trim()) return;
    const r = await call("add", "/api/reviews/objectives", "POST", { employeeId, year, title, measure });
    if (r?.ok) {
      setTitle("");
      setMeasure("");
    }
  };

  return (
    <>
      <Button onClick={() => setOpen(true)}>Edit objectives</Button>
      <Drawer open={open} onClose={() => setOpen(false)} title={`Objectives ${year}`} subtitle={kickoffCompleted ? "The kick-off is completed: drop an objective instead of deleting it." : "3 to 5 objectives, each with how it will be measured."} width={620}>
        <div style={{ display: "grid", gap: 4 }}>
          {objectives.map((o) => (
            <EditRow key={o.id} o={o} canDelete={!kickoffCompleted} />
          ))}
          {!objectives.length ? <p className="rv-sub">No objectives yet.</p> : null}
        </div>
        <h3 className="rv-h2" style={{ marginTop: 20 }}>
          Add an objective
        </h3>
        <div className="rv-define">
          <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Objective" aria-label="New objective" />
          <Input value={measure} onChange={(e) => setMeasure(e.target.value)} placeholder="How we'll measure it" aria-label="How it will be measured" />
          <Button variant="primary" onClick={add} loading={busy === "add"} disabled={!title.trim()}>
            Add
          </Button>
        </div>
      </Drawer>
    </>
  );
}

function EditRow({ o, canDelete }: { o: Obj; canDelete: boolean }) {
  const { call, busy } = useReviewsApi();
  const { confirm, dialog } = useConfirm();
  const [title, setTitle] = useState(o.title);
  const [measure, setMeasure] = useState(o.measure ?? "");
  const [dropping, setDropping] = useState(false);
  const [reason, setReason] = useState("");

  const save = (field: "title" | "measure", value: string, previous: string) => {
    if (value.trim() === previous.trim()) return;
    if (field === "title" && !value.trim()) {
      setTitle(o.title);
      return;
    }
    void call(`save-${o.id}`, `/api/reviews/objectives/${o.id}`, "PATCH", { [field]: value });
  };

  if (o.droppedAt) {
    return (
      <div className="rv-row">
        <span className="rv-grow">
          <s className="rv-muted">{o.title}</s>
          <span className="rv-small">Dropped: {o.droppedReason}</span>
        </span>
        <Button size="sm" onClick={() => call(`restore-${o.id}`, `/api/reviews/objectives/${o.id}`, "PATCH", { restore: true })} loading={busy === `restore-${o.id}`}>
          Restore
        </Button>
      </div>
    );
  }

  return (
    <div style={{ padding: "10px 0", borderTop: "1px solid #f1f1f4" }}>
      <div className="rv-define" style={{ marginBottom: dropping ? 8 : 0 }}>
        <Input value={title} onChange={(e) => setTitle(e.target.value)} onBlur={() => save("title", title, o.title)} aria-label="Objective" />
        <Input value={measure} onChange={(e) => setMeasure(e.target.value)} onBlur={() => save("measure", measure, o.measure ?? "")} placeholder="How we'll measure it" aria-label="How it will be measured" />
        {canDelete ? (
          <Button
            variant="ghost"
            loading={busy === `del-${o.id}`}
            onClick={async () => {
              if (await confirm({ title: "Delete this objective?", description: o.title, confirmLabel: "Delete", danger: true })) {
                await call(`del-${o.id}`, `/api/reviews/objectives/${o.id}`, "DELETE");
              }
            }}
          >
            Delete
          </Button>
        ) : (
          <Button variant="ghost" onClick={() => setDropping((d) => !d)}>
            {dropping ? "Cancel" : "Drop"}
          </Button>
        )}
      </div>
      {dropping ? (
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why is it dropped?" aria-label="Reason" wrapperStyle={{ flex: 1 }} style={{ flex: 1 }} />
          <Button
            variant="primary"
            disabled={!reason.trim()}
            loading={busy === `drop-${o.id}`}
            onClick={() => call(`drop-${o.id}`, `/api/reviews/objectives/${o.id}`, "PATCH", { drop: true, reason })}
          >
            Drop
          </Button>
        </div>
      ) : null}
      {dialog}
    </div>
  );
}
