// Builds the text and email copy sent to a member when staff move a service
// to another visit or change a visit's date. Pure functions so tests can run
// them under Node without Deno.

const ET = "America/New_York";

export function formatVisitDate(iso) {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("en-US", {
    timeZone: ET,
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(date) + " ET";
}

const clean = (value, max = 300) =>
  String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);

const stripEndPunctuation = (value) => value.replace(/[.!?\s]+$/, "");

/**
 * @param {{
 *   kind: "service_moved" | "visit_rescheduled",
 *   organizationName: string,
 *   programName?: string,
 *   firstName?: string,
 *   portalUrl: string,
 *   visitTitle: string,
 *   visitStart?: string | null,
 *   previousStart?: string | null,
 *   serviceName?: string,
 *   fromVisitTitle?: string,
 *   reason?: string,
 * }} input
 */
export function buildVisitChangeMessage(input) {
  const org = clean(input.organizationName, 80) || "Your service company";
  const name = clean(input.firstName, 40);
  const hi = name ? `Hi ${name}, ` : "";
  const visitTitle = clean(input.visitTitle, 80) || "your visit";
  const when = formatVisitDate(input.visitStart);
  const program = clean(input.programName, 60) || "service plan";

  if (input.kind === "service_moved") {
    const service = clean(input.serviceName, 80) || "A service";
    const from = clean(input.fromVisitTitle, 80) || "your last visit";
    const reason = stripEndPunctuation(clean(input.reason, 300));
    const target = when ? `${visitTitle} (${when})` : visitTitle;
    const sentence = `we couldn't complete ${service} during ${from}${reason ? `. Reason: ${reason}` : ""}. It has been moved to ${target}.`;
    return {
      sms: `${org}: ${hi}${sentence} Details: ${input.portalUrl} Reply STOP to opt out.`,
      subject: `${org}: ${service} moved to ${visitTitle}`,
      headline: `${service} moved to ${visitTitle}`,
      body: `${hi}${sentence}`.replace(/^we/, "We"),
      detailTitle: visitTitle,
      detailWhen: when,
    };
  }

  const previous = formatVisitDate(input.previousStart);
  const sentence = when
    ? `your ${program} visit "${visitTitle}" is now scheduled for ${when}${previous ? ` (was ${previous})` : ""}.`
    : `your ${program} visit "${visitTitle}" has been taken off the schedule. We'll reach out with a new date.`;
  return {
    sms: `${org}: ${hi}${sentence} Details: ${input.portalUrl} Reply STOP to opt out.`,
    subject: when ? `${org}: your visit has a new date` : `${org}: your visit is being rescheduled`,
    headline: when ? "Your visit has a new date" : "Your visit is being rescheduled",
    body: `${hi}${sentence}`.replace(/^your/, "Your"),
    detailTitle: visitTitle,
    detailWhen: when,
  };
}
