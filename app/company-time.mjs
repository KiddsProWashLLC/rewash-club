// The company's time zone. Every date and time in the app (schedule, "today",
// due dates, reminders) is read and shown in it. It is set once the company
// loads (admin, portal, public pages) and stays Eastern until then, which is
// what every company used before time zones could be picked.
export const DEFAULT_TIME_ZONE = "America/New_York";

/** @type {[string, string][]} */
export const TIME_ZONES = [
  ["America/New_York", "Eastern"],
  ["America/Chicago", "Central"],
  ["America/Denver", "Mountain"],
  ["America/Phoenix", "Arizona"],
  ["America/Los_Angeles", "Pacific"],
  ["America/Anchorage", "Alaska"],
  ["Pacific/Honolulu", "Hawaii"],
];

let zone = DEFAULT_TIME_ZONE;

const valid = (value) => {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return true;
  } catch {
    return false;
  }
};

export const companyTimeZone = () => zone;

export function setCompanyTimeZone(value) {
  if (value && valid(value)) zone = value;
}

/** Short label like "ET", "CT", "PT" for the company's zone. */
export function zoneLabel(date = new Date()) {
  const name =
    new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "short" })
      .formatToParts(date)
      .find((part) => part.type === "timeZoneName")?.value || "";
  // EST/EDT -> ET, CST/CDT -> CT, ...; others (HST, AKST) stay as they are.
  const m = name.match(/^([ECMP])[SD]T$/);
  return m ? `${m[1]}T` : name;
}

/** Today's date (YYYY-MM-DD) in the company's zone. */
export const companyToday = (date = new Date()) => date.toLocaleDateString("en-CA", { timeZone: zone });
