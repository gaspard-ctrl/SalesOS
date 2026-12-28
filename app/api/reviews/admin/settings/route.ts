// Réglages de People (liste RH) : mode Slack, textes des messages,
// rappels par défaut, liste RH (PATCH) ; message de test en DM à soi (POST).
// Tout ce fichier est réservé à la liste RH, qui seule modifie sa propre liste
// (vide : la première liste se règle en base, voir le README).

import { NextRequest, NextResponse } from "next/server";
import { canEditHrList } from "@/lib/reviews/access";
import { bad, errorResponse, readJson, routeContext } from "@/lib/reviews/api";
import { sendTestMessage } from "@/lib/reviews/notify";
import { saveSettings } from "@/lib/reviews/store";
import { MESSAGE_KEYS, MESSAGE_LABELS } from "@/lib/reviews/templates";
import type { MessageKey, Settings, SlackMode } from "@/lib/reviews/types";

export const dynamic = "force-dynamic";

const MODE_LABELS: Record<SlackMode, string> = { off: "Off", test: "Test", on: "On" };

export async function PATCH(req: NextRequest) {
  try {
    const ctx = await routeContext({ admin: true });
    if (ctx instanceof NextResponse) return ctx;
    const body = await readJson(req);
    const patch: Partial<Pick<Settings, "hrUserIds" | "slackMode" | "messages" | "reminderDays">> = {};
    const changes: string[] = [];
    const nameOf = (id: string) => ctx.members.find((m) => m.userId === id)?.name ?? "someone";

    if ("slackMode" in body) {
      const mode = body.slackMode;
      if (mode !== "off" && mode !== "test" && mode !== "on") return bad("Unknown Slack mode.");
      if (mode !== ctx.settings.slackMode) {
        patch.slackMode = mode;
        changes.push(`Slack mode set to ${MODE_LABELS[mode]}`);
      }
    }

    if ("messages" in body && body.messages && typeof body.messages === "object") {
      const messages = { ...ctx.settings.messages };
      for (const [k, v] of Object.entries(body.messages as Record<string, unknown>)) {
        if (!MESSAGE_KEYS.includes(k as MessageKey)) continue;
        const text = typeof v === "string" ? v.trim().slice(0, 1500) : "";
        if (text) messages[k as MessageKey] = text;
        else delete messages[k as MessageKey];
        changes.push(`Message "${MESSAGE_LABELS[k as MessageKey]}" ${text ? "edited" : "reset"}`);
      }
      patch.messages = messages;
    }

    if ("reminderDays" in body) {
      if (!Array.isArray(body.reminderDays)) return bad("Invalid reminder days.");
      patch.reminderDays = [...new Set(body.reminderDays.map(Number).filter((n) => Number.isInteger(n) && n >= -30 && n <= 30))].sort((a, b) => a - b);
    }

    if ("hrUserIds" in body) {
      if (!canEditHrList(ctx.viewer)) return bad("Only people on the HR list can change it.", 403);
      if (!Array.isArray(body.hrUserIds)) return bad("Invalid HR list.");
      const next = [...new Set(body.hrUserIds.filter((x): x is string => typeof x === "string" && ctx.members.some((m) => m.userId === x)))];
      if (!next.length) return bad("Keep at least one person on the HR list.");
      const added = next.filter((x) => !ctx.settings.hrUserIds.includes(x));
      const removed = ctx.settings.hrUserIds.filter((x) => !next.includes(x));
      for (const a of added) changes.push(`${nameOf(a)} added to the HR list`);
      for (const r of removed) changes.push(`${nameOf(r)} removed from the HR list`);
      patch.hrUserIds = next;
    }

    if (!Object.keys(patch).length) return NextResponse.json({ ok: true, settings: ctx.settings });
    const settings = await saveSettings(patch, { id: ctx.viewer.id, name: ctx.viewer.name }, changes.length ? changes.join(", ") : null);
    return NextResponse.json({ ok: true, settings });
  } catch (e) {
    return errorResponse(e);
  }
}

export async function POST(req: NextRequest) {
  try {
    const ctx = await routeContext({ admin: true });
    if (ctx instanceof NextResponse) return ctx;
    const body = await readJson(req);
    if (body.action !== "test") return bad("Unknown action.");
    const key = body.key as MessageKey;
    if (!MESSAGE_KEYS.includes(key)) return bad("Unknown message.");
    // Le texte en cours d'édition (pas encore enregistré) peut être testé.
    const draft = typeof body.text === "string" && body.text.trim() ? body.text.trim().slice(0, 1500) : null;
    const settings = draft ? { ...ctx.settings, messages: { ...ctx.settings.messages, [key]: draft } } : ctx.settings;
    const res = await sendTestMessage(key, ctx.viewer.id, { settings, members: ctx.members });
    if (!res.ok) return bad(`Slack refused the test: ${res.error}`, 502);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return errorResponse(e);
  }
}
