/**
 * Texte des messages Slack de People : modèle (par défaut ou modifié dans
 * l'admin) + variables. Module pur, partagé par l'envoi (notify.ts) et
 * l'aperçu de l'admin (composant client).
 */

import { stripEmDashes } from "@/lib/no-em-dash";
import { DEFAULT_MESSAGES } from "./templates";
import type { MessageKey } from "./types";

/** Échappement mrkdwn de Slack (une valeur ne doit jamais devenir un lien ou une mention). */
export function slackEscape(v: string): string {
  return v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function messageTemplate(key: MessageKey, overrides: Partial<Record<MessageKey, string>>): string {
  return overrides[key]?.trim() ? overrides[key]! : DEFAULT_MESSAGES[key];
}

/** Remplace {variable} par sa valeur (échappée) ; une variable inconnue reste telle quelle. */
export function fillMessage(template: string, vars: Record<string, string>): string {
  return stripEmDashes(template.replace(/\{(\w+)\}/g, (m, k: string) => (vars[k] != null ? slackEscape(vars[k]) : m)));
}

export const SAMPLE_VARS: Record<string, string> = {
  first_name: "Camille",
  campaign: "Q2 2027 check-in",
  due_date: "Fri 10 Jul",
  meeting_by: "Fri 24 Jul",
  manager_name: "Hugo",
  team: "Camille, Inès and Tom",
  due_status: "due today",
};

/** Ce que le code ajoute au texte de l'admin, pour l'aperçu. */
export const SAMPLE_EXTRAS: Record<MessageKey, { lines?: string[]; extra?: string; button: string }> = {
  invite_employee: { button: "Open my check-in" },
  invite_manager: { button: "Open my team" },
  reminder_employee: { button: "Open my check-in" },
  reminder_manager: {
    lines: ["Inès: your assessment, due today", "Camille: hold the 1:1 and complete the review, due Fri 24 Jul (in 14 days)"],
    button: "Open my team",
  },
  ready: { extra: "You can now read Hugo's assessment before your 1:1.", button: "Open the review" },
  completed: { button: "Read my review" },
};
