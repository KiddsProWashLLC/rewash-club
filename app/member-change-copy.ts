// Member-facing wording for changes staff make to a member's service. The
// same title and body go to the portal, the text message and the email.
// Pure functions (no imports) so tests can load this file directly.

const TZ = "America/New_York";

export function careWhen(value?: string | null) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return `${date.toLocaleString("en-US", { timeZone: TZ, weekday: "short", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" })} ET`;
}
const careTime = (value?: string | null) =>
  value
    ? new Date(value).toLocaleString("en-US", { timeZone: TZ, hour: "numeric", minute: "2-digit" })
    : "";

export type MemberChange = { title: string; body: string };

export type VisitSnapshot = {
  title?: string | null;
  scheduled_start?: string | null;
  scheduled_end?: string | null;
  status?: string | null;
  technician_name?: string | null;
};

const STATUS_WORDS: Record<string, string> = {
  unscheduled: "waiting for a new date",
  scheduled: "scheduled",
  confirmed: "confirmed",
  on_the_way: "on the way",
  in_progress: "in progress",
  completed: "completed",
  cancelled: "cancelled",
  skipped: "skipped",
};
const statusWords = (status?: string | null) =>
  STATUS_WORDS[status || ""] || String(status || "").replaceAll("_", " ");
const time = (value?: string | null) => (value ? new Date(value).getTime() : null);
const text = (value?: string | null) => String(value || "").trim();

// Describes what the member would notice between two versions of a visit.
// Returns null when nothing member-facing changed.
export function visitChangeCopy(before: VisitSnapshot, after: VisitSnapshot): MemberChange | null {
  const name = text(after.title) || text(before.title) || "visit";
  const startChanged = time(before.scheduled_start) !== time(after.scheduled_start);
  const endChanged = time(before.scheduled_end) !== time(after.scheduled_end);
  const statusChanged = (before.status || "") !== (after.status || "");
  const techChanged = text(before.technician_name) !== text(after.technician_name);
  if (!startChanged && !endChanged && !statusChanged && !techChanged) return null;

  if (statusChanged && after.status === "cancelled")
    return { title: `Your ${name} was cancelled`, body: careWhen(before.scheduled_start) ? `It had been scheduled for ${careWhen(before.scheduled_start)}. Contact us with any questions.` : "Contact us with any questions." };
  if ((startChanged && !after.scheduled_start) || (statusChanged && after.status === "unscheduled"))
    return { title: `Your ${name} is being rescheduled`, body: "We'll send you the new date as soon as it's set." };

  const parts: string[] = [];
  const windowLine = after.scheduled_start && after.scheduled_end ? `Arrival window: ${careTime(after.scheduled_start)} to ${careTime(after.scheduled_end)}.` : "";
  if (startChanged && after.scheduled_start) {
    parts.push(`New date: ${careWhen(after.scheduled_start)}${before.scheduled_start ? ` (was ${careWhen(before.scheduled_start)})` : ""}.`);
    if (windowLine) parts.push(windowLine);
  } else if (endChanged && windowLine) parts.push(windowLine);
  if (techChanged)
    parts.push(text(after.technician_name) ? `Your technician: ${text(after.technician_name)}.` : "Your technician is being reassigned.");
  if (statusChanged) parts.push(`Status: ${statusWords(after.status)}.`);

  const title = startChanged && after.scheduled_start
    ? before.scheduled_start
      ? `Your ${name} has a new date`
      : `Your ${name} is scheduled`
    : statusChanged && after.status === "confirmed"
      ? `Your ${name} is confirmed`
      : `Your ${name} was updated`;
  return { title, body: parts.join(" ") };
}

export function serviceMovedCopy(input: { serviceName: string; fromTitle: string; toTitle: string; toStart?: string | null; reason?: string }): MemberChange {
  const reason = text(input.reason).replace(/[.!?\s]+$/, "");
  const when = careWhen(input.toStart);
  return {
    title: `${input.serviceName} moved to your ${input.toTitle}`,
    body: `We couldn't complete ${input.serviceName} during your ${input.fromTitle}${reason ? `. Reason: ${reason}` : ""}. It's now on your ${input.toTitle}${when ? ` (${when})` : ""}.`,
  };
}

export function serviceAddedCopy(input: { serviceName: string; visitTitle: string; priceDeltaCents?: number }): MemberChange {
  const cents = input.priceDeltaCents || 0;
  if (cents)
    return {
      title: `Please review a change to your ${input.visitTitle}`,
      body: `We'd like to add ${input.serviceName} for ${cents > 0 ? "+" : "-"}$${(Math.abs(cents) / 100).toFixed(2)}. Approve or decline it in your portal.`,
    };
  return { title: `${input.serviceName} added to your ${input.visitTitle}`, body: "No change to your price." };
}

export function serviceRemovedCopy(input: { serviceName: string; visitTitle: string }): MemberChange {
  return { title: `${input.serviceName} removed from your ${input.visitTitle}`, body: "Contact us with any questions." };
}

export function visitAddedCopy(input: { visitTitle: string }): MemberChange {
  return { title: `${input.visitTitle} added to your plan`, body: "We'll send you the date once it's scheduled." };
}

export function visitRemovedCopy(input: { visitTitle: string; start?: string | null }): MemberChange {
  const when = careWhen(input.start);
  return { title: `Your ${input.visitTitle} was removed from your plan`, body: `${when ? `It had been scheduled for ${when}. ` : ""}Contact us with any questions.` };
}

export function planStatusCopy(input: { programName: string; status: string }): MemberChange | null {
  if (input.status === "paused") return { title: `Your ${input.programName} plan is paused`, body: "Visits are on hold until your plan resumes. Contact us with any questions." };
  if (input.status === "cancelled") return { title: `Your ${input.programName} plan was cancelled`, body: "Contact us with any questions." };
  if (input.status === "active") return { title: `Your ${input.programName} plan is active`, body: "Your visits will be scheduled as usual." };
  return null;
}
