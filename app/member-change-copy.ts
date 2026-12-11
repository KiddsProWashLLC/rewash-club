import { companyTimeZone, zoneLabel } from "./company-time.mjs";
// Member-facing wording for changes staff make to a member's service. The
// same title and body go to the portal, the text message and the email.
// Pure functions (only plain .mjs imports) so tests can load this file directly.


export function careWhen(value?: string | null) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return `${date.toLocaleString("en-US", { timeZone: companyTimeZone(), weekday: "short", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" })} ${zoneLabel()}`;
}
const careTime = (value?: string | null) =>
  value
    ? new Date(value).toLocaleString("en-US", { timeZone: companyTimeZone(), hour: "numeric", minute: "2-digit" })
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

export type TouchupSnapshot = {
  issue_type?: string | null;
  status?: string | null;
  scheduled_start?: string | null;
  scheduled_end?: string | null;
  assigned_staff_name?: string | null;
  member_note?: string | null;
  recommended_price?: number | string | null;
};

const TOUCHUP_STATUS_WORDS: Record<string, string> = {
  received: "received",
  reviewing: "being reviewed",
  approved: "approved",
  scheduled: "scheduled",
  on_the_way: "on the way",
  in_progress: "in progress",
  completed: "completed",
  declined: "declined",
  cancelled: "cancelled",
  paid_service_recommended: "a paid service recommendation",
};
const price = (value?: number | string | null) =>
  value == null || value === "" ? null : Number(value);
const usd = (value: number) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(value);

// Describes what the member would notice between two versions of a touch-up
// request: a new or changed appointment, technician, status or team update.
// Returns null when nothing member-facing changed.
export function touchupChangeCopy(before: TouchupSnapshot, after: TouchupSnapshot): MemberChange | null {
  const issue = text(after.issue_type) || text(before.issue_type) || "touch-up";
  const startChanged = time(before.scheduled_start) !== time(after.scheduled_start);
  const endChanged = time(before.scheduled_end) !== time(after.scheduled_end);
  const statusChanged = (before.status || "") !== (after.status || "");
  const techChanged = text(before.assigned_staff_name) !== text(after.assigned_staff_name);
  const noteChanged = text(before.member_note) !== text(after.member_note);
  const priceChanged =
    after.status === "paid_service_recommended" && price(before.recommended_price) !== price(after.recommended_price);
  if (!startChanged && !endChanged && !statusChanged && !techChanged && !noteChanged && !priceChanged) return null;

  const note = text(after.member_note);
  const withNote = (body: string) => (noteChanged && note ? `${body} Note from your team: ${note}` : body).trim();

  if (statusChanged && (after.status === "declined" || after.status === "cancelled"))
    return { title: `Your touch-up was ${after.status}`, body: withNote(`Touch-up: ${issue}. Contact us with any questions.`) };
  if (after.status === "paid_service_recommended" && (statusChanged || priceChanged)) {
    const price = after.recommended_price == null || after.recommended_price === "" ? "" : ` for ${usd(Number(after.recommended_price))}`;
    return { title: "We recommend a paid service", body: withNote(`For your ${issue} request, we recommend a paid service${price}.`) };
  }
  if (statusChanged && after.status === "completed")
    return { title: "Your touch-up is complete", body: withNote(`Touch-up: ${issue}. Photos and notes are in your portal.`) };

  const parts: string[] = [`Touch-up: ${issue}.`];
  const windowLine =
    after.scheduled_start && after.scheduled_end
      ? `Arrival window: ${careTime(after.scheduled_start)} to ${careTime(after.scheduled_end)}.`
      : "";
  if (startChanged && after.scheduled_start) {
    parts.push(`Date: ${careWhen(after.scheduled_start)}${before.scheduled_start ? ` (was ${careWhen(before.scheduled_start)})` : ""}.`);
    if (windowLine) parts.push(windowLine);
  } else if (startChanged && !after.scheduled_start) parts.push("We'll send you a new time as soon as it's set.");
  else if (endChanged && windowLine) parts.push(windowLine);
  if (techChanged)
    parts.push(text(after.assigned_staff_name) ? `Your technician: ${text(after.assigned_staff_name)}.` : "Your technician is being reassigned.");
  if (statusChanged && !(startChanged && after.status === "scheduled"))
    parts.push(`Status: ${TOUCHUP_STATUS_WORDS[after.status || ""] || String(after.status || "").replaceAll("_", " ")}.`);

  const title =
    startChanged && after.scheduled_start
      ? before.scheduled_start
        ? "Your touch-up has a new time"
        : "Your touch-up is scheduled"
      : startChanged
        ? "Your touch-up is being rescheduled"
        : statusChanged && after.status === "on_the_way"
          ? "Your technician is on the way"
          : statusChanged && after.status === "in_progress"
            ? "Work has started on your touch-up"
            : "Your touch-up was updated";
  return { title, body: withNote(parts.join(" ")) };
}
