// Each company's time zone (organizations.time_zone, Eastern by default).
// Dates like "today", due dates and reminder days are worked out in it.
export const DEFAULT_TIME_ZONE = "America/New_York";

const valid = (value: unknown): value is string => {
  if (typeof value !== "string" || !value) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return true;
  } catch {
    return false;
  }
};

const cache = new Map<string, string>();

/** The company's zone. select("*") so a database without the column yet just gets Eastern. */
export async function orgTimeZone(admin: any, organizationId?: string | null): Promise<string> {
  if (!organizationId) return DEFAULT_TIME_ZONE;
  const hit = cache.get(organizationId);
  if (hit) return hit;
  const { data } = await admin.from("organizations").select("*").eq("id", organizationId).maybeSingle();
  const zone = valid(data?.time_zone) ? data.time_zone : DEFAULT_TIME_ZONE;
  cache.set(organizationId, zone);
  return zone;
}

/** YYYY-MM-DD of a moment in the zone. */
export const dateKeyIn = (zone: string, value: string | Date = new Date()) =>
  new Date(value).toLocaleDateString("en-CA", { timeZone: zone });

/** Hour of the day (0-23) in the zone. */
export const hourIn = (zone: string, now: Date = new Date()) =>
  Number(new Intl.DateTimeFormat("en-US", { timeZone: zone, hour: "numeric", hourCycle: "h23" }).format(now));

/** "ET", "CT", "MT", "PT" (others as the browser names them). */
export function zoneLabel(zone: string, date: Date = new Date()) {
  const name =
    new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "short" })
      .formatToParts(date)
      .find((part) => part.type === "timeZoneName")?.value || "";
  const m = name.match(/^([ECMP])[SD]T$/);
  return m ? `${m[1]}T` : name;
}
