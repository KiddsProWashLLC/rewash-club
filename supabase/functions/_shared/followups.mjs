// Automatic follow-ups for estimates nobody answered and invoices past due.
// Pure functions shared by the sales-followups edge function (Deno) and the
// admin screens (browser), so both agree on what is sent and when.
//
// Rules:
//   * Estimates: "sent" or "viewed" (not approved, declined or expired).
//     Step N goes out estimate_days[N] days after the estimate was first sent.
//     No follow-up is planned after the estimate's "good until" date.
//   * Invoices: "sent" or "viewed" with money still owed and a due date.
//     Step N goes out invoice_days[N] days after the due date.
//   * Staff can stop follow-ups on any one estimate or invoice.
//   * If several steps are already due (follow-ups were just turned on, or a
//     day was missed), only one message goes out: the latest due step.
//   * Messages go out once a day, from the company's send hour until 8 PM
//     in its time zone.

export const DEFAULT_TIME_ZONE = "America/New_York";
export const LAST_SEND_HOUR = 20;
export const MAX_STEPS = 5;
export const MAX_DAY = 120;

export const DEFAULT_FOLLOWUPS = Object.freeze({
  estimates_enabled: false,
  estimate_days: [3, 7],
  estimate_channel: "both",
  invoices_enabled: false,
  invoice_days: [1, 7, 14],
  invoice_channel: "both",
  send_hour: 10,
  time_zone: DEFAULT_TIME_ZONE,
});

const CHANNELS = ["both", "email", "text"];

/** Whole days 1..120, no repeats, smallest first, at most 5. */
export function cleanDays(list) {
  const raw = Array.isArray(list) ? list : String(list ?? "").split(/[^0-9]+/);
  const days = [...new Set(raw.map((d) => Math.round(Number(d))).filter((d) => Number.isFinite(d) && d >= 1 && d <= MAX_DAY))];
  return days.sort((a, b) => a - b).slice(0, MAX_STEPS);
}

export function cleanSettings(row) {
  const r = row || {};
  const hour = Math.round(Number(r.send_hour));
  const zone = String(r.time_zone || "").trim();
  return {
    estimates_enabled: Boolean(r.estimates_enabled),
    estimate_days: r.estimate_days == null ? [...DEFAULT_FOLLOWUPS.estimate_days] : cleanDays(r.estimate_days),
    estimate_channel: CHANNELS.includes(r.estimate_channel) ? r.estimate_channel : "both",
    invoices_enabled: Boolean(r.invoices_enabled),
    invoice_days: r.invoice_days == null ? [...DEFAULT_FOLLOWUPS.invoice_days] : cleanDays(r.invoice_days),
    invoice_channel: CHANNELS.includes(r.invoice_channel) ? r.invoice_channel : "both",
    send_hour: Number.isFinite(hour) && hour >= 6 && hour < LAST_SEND_HOUR ? hour : DEFAULT_FOLLOWUPS.send_hour,
    time_zone: validZone(zone) ? zone : DEFAULT_TIME_ZONE,
  };
}

function validZone(zone) {
  if (!zone) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

/** The calendar day ("YYYY-MM-DD") and hour (0-23) at that moment in a time zone. */
export function localParts(at, zone = DEFAULT_TIME_ZONE) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" })
      .formatToParts(at instanceof Date ? at : new Date(at))
      .map((p) => [p.type, p.value]),
  );
  return { day: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour) % 24 };
}

export function addDays(isoDate, days) {
  const d = new Date(`${isoDate}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** True while follow-ups may go out (send hour until 8 PM, company time). */
export function inSendWindow(settings, at = new Date()) {
  const s = cleanSettings(settings);
  const { hour } = localParts(at, s.time_zone);
  return hour >= s.send_hour && hour < LAST_SEND_HOUR;
}

const cents = (v) => Math.round((Number(v) || 0) * 100);

/**
 * Where one estimate or invoice stands.
 *   active    follow-ups still planned
 *   done      number of follow-ups already sent
 *   dueStep   the step to send now (index), or null
 *   nextOn    the day the next follow-up goes out (when not due yet), or null
 *   reason    why nothing more is planned: off, paused, answered, paid,
 *             expired, finished, not_sent, no_due_date
 */
export function followupState(kind, record, settings, today) {
  const s = cleanSettings(settings);
  const r = record || {};
  const done = Math.max(0, Math.round(Number(r.followup_count) || 0));
  const days = kind === "estimate" ? s.estimate_days : s.invoice_days;
  const enabled = kind === "estimate" ? s.estimates_enabled : s.invoices_enabled;
  const stop = (reason) => ({ active: false, done, dueStep: null, nextOn: null, reason, steps: days.length });

  if (kind === "estimate") {
    if (["approved", "declined"].includes(r.status)) return stop("answered");
    if (!["sent", "viewed"].includes(r.status) || !r.sent_at) return stop("not_sent");
  } else {
    if (r.status === "paid" || r.status === "void") return stop("paid");
    if (!["sent", "viewed"].includes(r.status) || !r.sent_at) return stop("not_sent");
    if (cents(r.total) - cents(r.amount_paid) <= 0) return stop("paid");
    if (!r.due_date) return stop("no_due_date");
  }
  if (!enabled) return stop("off");
  if (r.followups_paused) return stop("paused");
  if (kind === "estimate" && r.valid_until && r.valid_until < today) return stop("expired");
  if (done >= days.length) return stop("finished");

  const base = kind === "estimate" ? localParts(r.sent_at, s.time_zone).day : String(r.due_date).slice(0, 10);
  let dueStep = null;
  for (let i = done; i < days.length; i++) if (addDays(base, days[i]) <= today) dueStep = i;
  if (dueStep !== null) return { active: true, done, dueStep, nextOn: today, reason: null, steps: days.length };
  const nextOn = addDays(base, days[done]);
  // Don't chase an estimate past its "good until" date.
  if (kind === "estimate" && r.valid_until && nextOn > r.valid_until) return stop("expired");
  return { active: true, done, dueStep: null, nextOn, reason: null, steps: days.length };
}

/** Short words for the admin screens. */
export function followupSummary(kind, state, longDay = (d) => d) {
  const sent = state.done ? `${state.done} follow-up${state.done === 1 ? "" : "s"} sent. ` : "";
  if (state.active) return `${sent}Next follow-up ${state.dueStep !== null ? "goes out at the next send time" : `on ${longDay(state.nextOn)}`}.`;
  switch (state.reason) {
    case "off":
      return `${sent}Automatic follow-ups for ${kind === "estimate" ? "estimates" : "invoices"} are off. Turn them on in Settings > Price book.`;
    case "paused":
      return `${sent}Follow-ups are stopped for this ${kind}.`;
    case "expired":
      return `${sent}No more follow-ups: the estimate's good-until date passes first.`;
    case "finished":
      return `${sent}All follow-ups have gone out.`;
    case "no_due_date":
      return "Follow-ups start after the due date. This invoice has none.";
    default:
      return sent.trim();
  }
}

/** "Day 3 and day 7" style wording for settings. */
export function describeDays(days, after) {
  const list = cleanDays(days);
  if (!list.length) return "No follow-ups.";
  const words = list.map((d) => `${d} day${d === 1 ? "" : "s"}`);
  const joined = words.length === 1 ? words[0] : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
  return `${list.length} follow-up${list.length === 1 ? "" : "s"}: ${joined} after ${after}.`;
}

/** The follow-up text (company name first; "Reply STOP to opt out." is added when it is sent). */
export function followupText(kind, o) {
  const first = o.firstName || "there";
  if (kind === "estimate")
    return o.last && o.validUntil
      ? `${o.company}: Hi ${first}, a last reminder about your estimate #${o.number} for ${o.title}. Prices are good until ${o.validUntil}. Look it over and approve it here: ${o.url}`
      : `${o.company}: Hi ${first}, just checking in on your estimate #${o.number} for ${o.title}. Any questions? Look it over and approve it here: ${o.url}`;
  return `${o.company}: Hi ${first}, a friendly reminder that invoice #${o.number} for ${o.amount} was due ${o.dueOn}. You can pay it here: ${o.url}`;
}
