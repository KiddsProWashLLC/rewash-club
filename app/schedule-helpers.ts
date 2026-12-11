import { companyTimeZone } from "./company-time.mjs";
// Pure date helpers for scheduling and rescheduling. Every "day key" is a
// YYYY-MM-DD string for the company's day in Eastern time, the same zone the
// rest of the app uses. Only plain .mjs imports, so tests can load this file directly.

const CLOSED = ["completed", "cancelled", "declined", "skipped"];

function zoned(date: Date) {
  return Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone: companyTimeZone(),
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(date)
      .filter((part) => part.type !== "literal")
      .map((part) => [part.type, part.value]),
  ) as Record<string, string>;
}

export function dayKeyOf(value?: string | Date | null) {
  if (!value) return "";
  const date = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) return "";
  const p = zoned(date);
  return `${p.year}-${p.month}-${p.day}`;
}

export function timeOf(value?: string | null) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const p = zoned(date);
  return `${p.hour}:${p.minute}`;
}

// The ISO instant for a day key and HH:MM in Eastern time, right in both
// summer and winter.
export function zonedIso(day: string, hhmm: string) {
  const [y, m, d] = day.split("-").map(Number),
    [h, min] = hhmm.split(":").map(Number),
    desired = Date.UTC(y, m - 1, d, h, min);
  let guess = desired;
  for (let i = 0; i < 2; i++) {
    const p = zoned(new Date(guess));
    guess += desired - Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute);
  }
  return new Date(guess).toISOString();
}

export function addDays(day: string, amount: number) {
  const [y, m, d] = day.split("-").map(Number),
    date = new Date(Date.UTC(y, m - 1, d + amount));
  return date.toISOString().slice(0, 10);
}

export const weekdayOf = (day: string) => new Date(`${day}T12:00:00Z`).getUTCDay();

export function dayLabel(day: string, style: "short" | "long" = "short") {
  return new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", {
    timeZone: "UTC",
    weekday: style === "long" ? "long" : "short",
    month: style === "long" ? "long" : "short",
    day: "numeric",
  });
}

export const isOpenItem = (item: { status?: string | null }) => !CLOSED.includes(item.status || "");

// A dated visit or touch-up whose day is before today and that never got done.
export function isMissed(item: { scheduled_start?: string | null; status?: string | null }, today = dayKeyOf(new Date())) {
  return Boolean(item.scheduled_start && dayKeyOf(item.scheduled_start) < today && isOpenItem(item));
}

// Keeps the arrival time and window length, and moves them to another day.
export function moveToDay(start: string | null | undefined, end: string | null | undefined, day: string, fallback = { from: "09:00", to: "11:00" }) {
  const from = timeOf(start) || fallback.from,
    scheduled_start = zonedIso(day, from);
  let scheduled_end: string | null = null;
  if (start && end) {
    const length = new Date(end).getTime() - new Date(start).getTime();
    if (length > 0) scheduled_end = new Date(new Date(scheduled_start).getTime() + length).toISOString();
  } else if (!start) scheduled_end = zonedIso(day, fallback.to);
  return { scheduled_start, scheduled_end };
}

// The status a visit or touch-up should get when it lands on a new date.
// Anything that was under way, confirmed for the old date or still waiting for
// a date goes back to "scheduled"; finished or cancelled work keeps its status.
export function statusAfterMove(kind: "visit" | "touchup", status?: string | null) {
  const value = status || "";
  if (!isOpenItem({ status: value })) return value;
  if (kind === "visit") return "scheduled";
  return ["received", "reviewing", "approved", "scheduled", "on_the_way", "in_progress", ""].includes(value)
    ? "scheduled"
    : value;
}

export type QuickPick = { label: string; day: string; hint?: string };

// Suggested new days: tomorrow, the quietest work day (Mon-Sat) in the next
// two weeks, and a week out. "counts" is the number of jobs already on a day.
export function quickPicks({ today, current, counts = {}, workDays = [1, 2, 3, 4, 5, 6] }: { today: string; current?: string; counts?: Record<string, number>; workDays?: number[] }) {
  const picks: QuickPick[] = [],
    add = (pick: QuickPick) => {
      if (pick.day !== current && !picks.some((p) => p.day === pick.day)) picks.push(pick);
    };
  let tomorrow = addDays(today, 1);
  while (!workDays.includes(weekdayOf(tomorrow))) tomorrow = addDays(tomorrow, 1);
  add({ label: tomorrow === addDays(today, 1) ? "Tomorrow" : dayLabel(tomorrow), day: tomorrow, hint: jobs(counts[tomorrow]) });
  let quiet = "";
  for (let i = 1; i <= 14; i++) {
    const day = addDays(today, i);
    if (!workDays.includes(weekdayOf(day)) || day === current) continue;
    if (!quiet || (counts[day] || 0) < (counts[quiet] || 0)) quiet = day;
  }
  if (quiet) add({ label: `Lightest day · ${dayLabel(quiet)}`, day: quiet, hint: jobs(counts[quiet]) });
  const base = current && current > today ? current : today;
  let week = addDays(base, 7);
  while (!workDays.includes(weekdayOf(week))) week = addDays(week, 1);
  add({ label: `A week out · ${dayLabel(week)}`, day: week, hint: jobs(counts[week]) });
  return picks;
}

export const jobs = (count = 0) => (count ? `${count} job${count === 1 ? "" : "s"} booked` : "Nothing booked");
