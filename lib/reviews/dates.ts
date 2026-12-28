/**
 * Dates de People : jours "YYYY-MM-DD" à l'heure de Paris (dates limites,
 * jours de rappel). Les calculs se font en UTC sur des dates sans heure, donc
 * sans effet du passage à l'heure d'été.
 */

import { parisToday } from "@/lib/chat/tools/period";
import { DEFAULT_TIMEZONE } from "@/lib/agents/schedule";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

export function todayParis(now: Date = new Date()): string {
  return parisToday(now);
}

export function parisHour(now: Date = new Date()): number {
  const h = new Intl.DateTimeFormat("en-GB", { timeZone: DEFAULT_TIMEZONE, hour: "2-digit", hourCycle: "h23" }).format(now);
  return Number(h) % 24;
}

export function isIsoDay(v: unknown): v is string {
  return typeof v === "string" && ISO_DAY.test(v) && Number.isFinite(Date.parse(`${v}T00:00:00Z`));
}

function toUtc(day: string): Date {
  return new Date(`${day.slice(0, 10)}T00:00:00Z`);
}

export function addDays(day: string, n: number): string {
  const d = toUtc(day);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** a - b en jours. */
export function diffDays(a: string, b: string): number {
  return Math.round((toUtc(a).getTime() - toUtc(b).getTime()) / 86_400_000);
}

export function isWeekend(day: string): boolean {
  const w = toUtc(day).getUTCDay();
  return w === 0 || w === 6;
}

/** "Fri 10 Jul". Accepte un jour ou un timestamp ISO (jour Paris du timestamp). */
export function formatDay(value: string | null | undefined): string {
  if (!value) return "";
  const day = value.length > 10 ? parisToday(new Date(value)) : value;
  const d = toUtc(day);
  return `${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}

/** "10 Jul". */
export function formatShort(value: string | null | undefined): string {
  if (!value) return "";
  const day = value.length > 10 ? parisToday(new Date(value)) : value;
  const d = toUtc(day);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}

/** "due today", "due tomorrow", "due Fri 10 Jul (in 3 days)", "2 days late (was due Fri 10 Jul)". */
export function dueStatus(deadline: string, today: string): string {
  const d = diffDays(deadline, today);
  if (d > 1) return `due ${formatDay(deadline)} (in ${d} days)`;
  if (d === 1) return "due tomorrow";
  if (d === 0) return "due today";
  const late = -d;
  return `${late} day${late > 1 ? "s" : ""} late (was due ${formatDay(deadline)})`;
}

export function monthLabel(day: string): string {
  return MONTHS[toUtc(day).getUTCMonth()];
}
