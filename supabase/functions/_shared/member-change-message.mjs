// Turns a member-facing change notice (the same title and body the member
// sees in the portal) into a text message and an email. Pure so tests can run
// it under Node.

const clean = (value, max) =>
  String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const endSentence = (value) =>
  !value ? "" : /[.!?]$/.test(value) ? value : `${value}.`;

/**
 * @param {{ organizationName: string, firstName?: string, title: string, body?: string, portalUrl?: string }} input  (no portalUrl: a one-time customer, no portal link)
 */
export function buildMemberChangeMessage(input) {
  const org = clean(input.organizationName, 80) || "Your service company";
  const title = clean(input.title, 140);
  const body = clean(input.body, 480);
  const name = clean(input.firstName, 40);
  const sms = [
    `${org}: ${endSentence(title)}`,
    endSentence(body),
    input.portalUrl ? `Details: ${input.portalUrl}` : "",
    "Reply STOP to opt out.",
  ]
    .filter(Boolean)
    .join(" ");
  return {
    sms,
    subject: `${org}: ${title.replace(/[.!?]$/, "")}`,
    headline: title.replace(/[.!?]$/, ""),
    greeting: name ? `Hi ${name},` : "Hi,",
    body: endSentence(body),
  };
}

// Same title and body within this window is sent once, so a burst of saves
// does not text the member several times.
export const DUPLICATE_WINDOW_MINUTES = 10;

export function changeKey(memberId, title, body) {
  const text = `${clean(title, 140)}|${clean(body, 480)}`;
  let hash = 5381;
  for (let i = 0; i < text.length; i++) hash = ((hash * 33) ^ text.charCodeAt(i)) >>> 0;
  return `member_change:${memberId}:${hash.toString(36)}`;
}
