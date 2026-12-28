"use client";

// Messages & settings : mode Slack, texte des 6 messages (aperçu, test en DM),
// rappels par défaut, liste RH (modifiable par ses seuls membres), historique.

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { formatShort } from "@/lib/reviews/dates";
import { fillMessage, messageTemplate, SAMPLE_EXTRAS, SAMPLE_VARS } from "@/lib/reviews/message-text";
import { DEFAULT_MESSAGES, MESSAGE_KEYS, MESSAGE_LABELS, MESSAGE_VARIABLES, MESSAGE_WHEN } from "@/lib/reviews/templates";
import type { MessageKey, Settings, SlackMode } from "@/lib/reviews/types";
import type { MemberOption } from "@/lib/reviews/views";
import { Sigle } from "../../_components/ui";
import { useReviewsApi } from "../../_components/use-api";

const MODE_HELP: Record<SlackMode, string> = {
  off: "Nothing is sent. Campaigns open quietly; invitations go out once Slack is switched on.",
  test: "Every message goes to the person who created the campaign, with the name of the person it was meant for.",
  on: "Messages go to the real people, by direct message from the CoachelloHQ bot.",
};

export function SettingsTab({ settings, members, viewerId }: { settings: Settings; members: MemberOption[]; viewerId: string }) {
  const { call, busy, toast } = useReviewsApi();
  const { confirm, dialog } = useConfirm();
  const [mode, setMode] = useState<SlackMode>(settings.slackMode);

  const changeMode = async (next: SlackMode) => {
    if (next === mode) return;
    if (next === "on") {
      const ok = await confirm({
        title: "Send messages to the real people?",
        description: "Open campaigns will send their invitations and reminders to the participants and their managers from the next run.",
        confirmLabel: "Switch on",
      });
      if (!ok) return;
    }
    const previous = mode;
    setMode(next);
    const r = await call("mode", "/api/reviews/admin/settings", "PATCH", { slackMode: next }, { success: `Slack mode: ${next === "on" ? "On" : next === "test" ? "Test" : "Off"}.` });
    if (!r?.ok) setMode(previous);
  };

  const runNow = async () => {
    const r = await call("tick", "/api/reviews/cron/tick", "POST", {}, { quiet: false });
    if (r?.ok) {
      const opened = Array.isArray(r.opened) && r.opened.length ? ` Opened: ${(r.opened as string[]).join(", ")}.` : "";
      const errors = Array.isArray(r.errors) && r.errors.length ? ` Problems: ${(r.errors as string[]).slice(0, 2).join("; ")}.` : "";
      toast(`Daily job done: ${String(r.sent ?? 0)} message(s) sent, ${String(r.failed ?? 0)} failed.${opened}${errors}`, r.failed ? "error" : "success");
    }
  };

  return (
    <>
      <div className="rv-card">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12, flexWrap: "wrap" }}>
          <div style={{ maxWidth: 560 }}>
            <h2>Slack mode</h2>
            <p className="rv-sub">{MODE_HELP[mode]}</p>
          </div>
          <SegmentedControl<SlackMode>
            options={[
              { value: "off", label: "Off" },
              { value: "test", label: "Test" },
              { value: "on", label: "On" },
            ]}
            value={mode}
            onChange={changeMode}
          />
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 14, flexWrap: "wrap" }}>
          <Button onClick={runNow} loading={busy === "tick"}>
            Run the daily job now
          </Button>
          <span className="rv-small">Runs every weekday at 9:00 (Paris): opens scheduled campaigns, sends missing invitations and due reminders. Never twice the same message.</span>
        </div>
      </div>

      <MessagesCard settings={settings} />

      <div className="rv-grid2 eq">
        <RemindersCard days={settings.reminderDays} />
        <HrCard settings={settings} members={members} viewerId={viewerId} />
      </div>
      {dialog}
    </>
  );
}

/** Rendu de l'aperçu : *gras* comme dans Slack, le reste en texte. */
function Mrkdwn({ text }: { text: string }) {
  const decoded = text.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
  return (
    <>
      {decoded.split(/(\*[^*\n]+\*)/g).map((part, i) =>
        part.startsWith("*") && part.endsWith("*") && part.length > 2 ? <b key={i}>{part.slice(1, -1)}</b> : <span key={i}>{part}</span>,
      )}
    </>
  );
}

function MessagesCard({ settings }: { settings: Settings }) {
  const { call, busy, toast } = useReviewsApi();
  const [key, setKey] = useState<MessageKey>("invite_employee");
  const [drafts, setDrafts] = useState<Record<MessageKey, string>>(
    () => Object.fromEntries(MESSAGE_KEYS.map((k) => [k, messageTemplate(k, settings.messages)])) as Record<MessageKey, string>,
  );
  const text = drafts[key];
  const saved = messageTemplate(key, settings.messages);
  const isDefault = text.trim() === DEFAULT_MESSAGES[key];
  const extras = SAMPLE_EXTRAS[key];

  const setText = (v: string) => setDrafts((d) => ({ ...d, [key]: v }));
  const save = () => call("msg", "/api/reviews/admin/settings", "PATCH", { messages: { [key]: isDefault ? "" : text } }, { success: "Message saved." });
  const reset = async () => {
    setText(DEFAULT_MESSAGES[key]);
    await call("msg", "/api/reviews/admin/settings", "PATCH", { messages: { [key]: "" } }, { success: "Default message restored." });
  };
  const test = async () => {
    const r = await call("test", "/api/reviews/admin/settings", "POST", { action: "test", key, text }, { refresh: false });
    if (r?.ok) toast("Test sent to your Slack DMs.", "success");
  };

  return (
    <div className="rv-card">
      <h2>Messages</h2>
      <p className="rv-sub" style={{ marginBottom: 14 }}>
        Sent by direct message from the CoachelloHQ bot, with a button to the right page. They never contain what people wrote in their reviews.
      </p>
      <div className="rv-messages">
        <div className="rv-msglist" role="group" aria-label="Messages">
          {MESSAGE_KEYS.map((k) => (
            <button key={k} type="button" aria-pressed={k === key} onClick={() => setKey(k)}>
              {MESSAGE_LABELS[k]}
              {settings.messages[k] ? <span className="rv-small" style={{ display: "inline", marginLeft: 6 }}>edited</span> : null}
            </button>
          ))}
        </div>
        <div>
          <label className="rv-field-label" htmlFor="msg-text">
            Text
          </label>
          <Textarea id="msg-text" minRows={5} value={text} onChange={(e) => setText(e.target.value)} />
          <p className="rv-small" style={{ margin: "8px 0" }}>
            {MESSAGE_WHEN[key]} *bold* works like in Slack.
          </p>
          <div className="rv-chiplist" aria-label="Variables">
            {MESSAGE_VARIABLES[key].map((v) => (
              <button key={v} type="button" className="rv-var" onClick={() => setText(`${text}${text.endsWith(" ") ? "" : " "}{${v}}`)}>
                {`{${v}}`}
              </button>
            ))}
          </div>
          <div style={{ display: "flex", gap: 8, marginTop: 12, flexWrap: "wrap" }}>
            <Button variant="primary" onClick={save} loading={busy === "msg"} disabled={text.trim() === saved.trim() || !text.trim()}>
              Save
            </Button>
            <Button onClick={test} loading={busy === "test"}>
              Send me a test
            </Button>
            {settings.messages[key] ? (
              <Button variant="ghost" onClick={reset}>
                Reset to default
              </Button>
            ) : null}
          </div>
        </div>
        <div>
          <span className="rv-field-label">Preview</span>
          <div className="rv-slack">
            <Sigle size={36} />
            <div style={{ minWidth: 0 }}>
              <span style={{ fontWeight: 800 }}>CoachelloHQ</span>
              <span className="rv-small" style={{ display: "inline", marginLeft: 6 }}>
                9:00
              </span>
              <p>
                <Mrkdwn text={fillMessage(text, SAMPLE_VARS)} />
              </p>
              {extras.lines ? (
                <ul>
                  {extras.lines.map((l) => (
                    <li key={l}>{l}</li>
                  ))}
                </ul>
              ) : null}
              {extras.extra ? <p>{extras.extra}</p> : null}
              <span className="rv-slack-btn">{extras.button}</span>
            </div>
          </div>
          <p className="rv-small" style={{ marginTop: 8 }}>
            Sample values. The button and the lists are added automatically.
          </p>
        </div>
      </div>
    </div>
  );
}

function RemindersCard({ days }: { days: number[] }) {
  const { call } = useReviewsApi();
  const save = (next: number[]) => call("days", "/api/reviews/admin/settings", "PATCH", { reminderDays: next }, { success: "Reminders saved." });
  const label = (d: number) => (d === 0 ? "On the day" : d < 0 ? `${-d} day${d < -1 ? "s" : ""} before` : `${d} day${d > 1 ? "s" : ""} after`);
  const options = [-7, -5, -3, -2, -1, 0, 1, 2, 3, 5, 7, 10, 14].filter((d) => !days.includes(d));
  return (
    <div className="rv-card">
      <h2>Default reminders</h2>
      <p className="rv-sub">
        Around the deadline of the assessments, then of the 1:1. A new campaign takes these values. One reminder per step, on weekdays: a step that falls on a
        weekend goes out on Monday.
      </p>
      <div className="rv-chiplist" style={{ marginTop: 12 }}>
        {days.map((d) => (
          <span key={d} className="rv-pill">
            {label(d)}
            <button type="button" aria-label={`Remove ${label(d)}`} onClick={() => save(days.filter((x) => x !== d))}>
              ✕
            </button>
          </span>
        ))}
        {!days.length ? <span className="rv-muted">No reminders</span> : null}
        <div style={{ width: 170 }}>
          <Select
            size="sm"
            aria-label="Add a reminder"
            value=""
            onChange={(e) => e.target.value !== "" && save([...days, Number(e.target.value)].sort((a, b) => a - b))}
            options={[{ value: "", label: "+ Add a reminder" }, ...options.map((d) => ({ value: String(d), label: label(d) }))]}
          />
        </div>
      </div>
    </div>
  );
}

function HrCard({ settings, members, viewerId }: { settings: Settings; members: MemberOption[]; viewerId: string }) {
  const { call } = useReviewsApi();
  const { confirm, dialog } = useConfirm();
  const save = (next: string[]) => call("hr", "/api/reviews/admin/settings", "PATCH", { hrUserIds: next }, { success: "HR list updated." });
  const nameOf = (id: string) => members.find((m) => m.userId === id)?.name ?? "Unknown";
  const others = members.filter((m) => !settings.hrUserIds.includes(m.userId));
  const remove = async (id: string) => {
    if (id === viewerId) {
      const ok = await confirm({
        title: "Remove yourself from the HR list?",
        description: "You will lose access to this admin and to the reviews of people who don't report to you. Only someone on the list can add you back.",
        confirmLabel: "Remove me",
        danger: true,
      });
      if (!ok) return;
    }
    await save(settings.hrUserIds.filter((x) => x !== id));
  };
  return (
    <div className="rv-card">
      <h2>HR access</h2>
      <p className="rv-sub">
        Manages People (this admin) and can read every review: submitted answers, never drafts. Only people on this list can change it. CoachelloHQ admins
        have no special rights here.
      </p>
      <div style={{ marginTop: 8 }}>
        {settings.hrUserIds.map((id) => (
          <div key={id} className="rv-row">
            <span className="rv-grow rv-strong">
              {nameOf(id)}
              {id === viewerId ? <span className="rv-small" style={{ display: "inline", marginLeft: 6 }}>you</span> : null}
            </span>
            {settings.hrUserIds.length > 1 ? (
              <Button size="sm" variant="ghost" onClick={() => remove(id)}>
                Remove
              </Button>
            ) : null}
          </div>
        ))}
      </div>
      <div style={{ marginTop: 10, maxWidth: 280 }}>
        <Select
          size="sm"
          aria-label="Add someone to the HR list"
          value=""
          onChange={(e) => e.target.value && save([...settings.hrUserIds, e.target.value])}
          options={[{ value: "", label: "+ Add someone" }, ...others.map((m) => ({ value: m.userId, label: m.name }))]}
        />
      </div>
      {settings.history.length ? (
        <div style={{ marginTop: 14 }}>
          <span className="rv-field-label" style={{ fontSize: 13 }}>
            Recent changes
          </span>
          {settings.history.slice(0, 5).map((h, i) => (
            <span key={i} className="rv-small">
              {formatShort(h.at)}: {h.text}
              {h.byName ? ` (${h.byName})` : ""}
            </span>
          ))}
        </div>
      ) : null}
      {dialog}
    </div>
  );
}
