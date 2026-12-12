// When a task is due: buckets and labels. No imports, so node --test can load them.

export const addDays = (key: string, n: number) => {
  const d = new Date(`${key}T12:00:00`);
  d.setDate(d.getDate() + n);
  return d.toLocaleDateString("en-CA");
};

/** "Overdue", "Today", "Tomorrow", "This week", "Later" or "No due date". */
export function dueBucket(due: string | null | undefined, today: string): "overdue" | "today" | "tomorrow" | "week" | "later" | "none" {
  if (!due) return "none";
  if (due < today) return "overdue";
  if (due === today) return "today";
  if (due === addDays(today, 1)) return "tomorrow";
  if (due <= addDays(today, 7)) return "week";
  return "later";
}

export function dueLabel(t: { due_on?: string | null; due_time?: string | null }, today: string) {
  if (!t.due_on) return "No due date";
  const b = dueBucket(t.due_on, today);
  const time = t.due_time
    ? new Date(`2000-01-01T${String(t.due_time).slice(0, 5)}:00`).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })
    : "";
  const day =
    b === "today" ? "Today" : b === "tomorrow" ? "Tomorrow" : new Date(`${t.due_on}T12:00:00`).toLocaleDateString("en-US", { weekday: b === "week" ? "long" : "short", month: b === "week" ? undefined : "short", day: b === "week" ? undefined : "numeric" });
  return [b === "overdue" ? `Overdue · ${day}` : day, time].filter(Boolean).join(" at ");
}

