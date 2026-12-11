// Which texts and emails a company sends its customers, and when visit
// reminders go out. Shared by the admin Settings page and the edge functions.
// Keep in sync with the 20261211100000 migration.

export const CUSTOMER_EVENTS = [
  { key: "visit_changes", label: "Visit schedule changes", hint: "New date, arrival window, technician, confirmed, cancelled, rescheduled, added or removed." },
  { key: "visit_progress", label: "On the way, started and completed", hint: "Sent from the Today page buttons." },
  { key: "service_changes", label: "Service changes", hint: "A service is moved to another visit, added, removed, or needs price approval." },
  { key: "report_ready", label: "Service report ready", hint: "A visit report is published or updated." },
  { key: "touchup_updates", label: "Touch-up updates", hint: "A touch-up request changes status or gets a note." },
  { key: "plan_changes", label: "Plan paused, cancelled or resumed", hint: "The member's plan status changes." },
];

export const REMINDER_DAY_OPTIONS = [30, 21, 15, 14, 10, 7, 5, 3, 2, 1, 0];
export const DEFAULT_REMINDER_DAYS = [30, 15, 7, 3, 1, 0];
export const DEFAULT_REMINDER_HOUR = 8;

export const reminderDayLabel = (days) =>
  days === 0 ? "Morning of the visit" : days === 1 ? "1 day before" : `${days} days before`;

/** zone: the company's short zone label ("ET", "CT"...). */
export const hourLabel = (hour, zone = "ET") =>
  `${hour % 12 || 12}:00 ${hour < 12 ? "AM" : "PM"} ${zone}`;

/** Fills in defaults for a stored settings row (or none). */
export function customerSettings(row) {
  const channels = {};
  const stored = (row && row.event_channels) || {};
  for (const event of CUSTOMER_EVENTS) {
    const value = stored[event.key] || {};
    channels[event.key] = { sms: value.sms !== false, email: value.email !== false };
  }
  const days = Array.isArray(row?.reminder_days)
    ? [...new Set(row.reminder_days.map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 60))].sort((a, b) => b - a)
    : DEFAULT_REMINDER_DAYS;
  const hour = Number.isInteger(row?.reminder_hour) && row.reminder_hour >= 5 && row.reminder_hour <= 20 ? row.reminder_hour : DEFAULT_REMINDER_HOUR;
  return {
    channels,
    reminderDays: days,
    reminderSms: row?.reminder_sms !== false,
    reminderEmail: row?.reminder_email !== false,
    reminderHour: hour,
  };
}

/** Current hour (0-23) in Eastern time. */
export function easternHour(now = new Date()) {
  return Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", hourCycle: "h23" }).format(now));
}
