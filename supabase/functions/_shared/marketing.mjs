// Marketing campaigns (text blasts and email campaigns): the rules, kept pure
// so they can be tested with node --test and shared by the edge functions and
// the admin screen.
//
// Consent model (copied from Housecall Pro):
//   * Marketing texts are opt-out by default. A customer gets them only after
//     they reply Y to a one-time "want deals?" text, tick the optional box on
//     an estimate, agreement or the portal, or staff confirm written consent
//     on file. STOP always wins and staff can never override it.
//   * Marketing email is opt-in by default too, with an unsubscribe link,
//     terms link and the business address in every email.
//   * Service texts (estimates, invoices, reminders, the Inbox) keep using
//     the separate service consent (sms_consent_status) and are untouched.

/** Rough cost of one text segment on Twilio (message + carrier fee). */
export const SMS_SEGMENT_COST = 0.013;
/** Default sending window, in the company's time zone. */
export const DEFAULT_QUIET = { start: 8, end: 21 };
export const DEFAULT_TIME_ZONE = "America/New_York";
/** How long a "Reply Y" request stays open. */
export const OPT_IN_REPLY_DAYS = 30;

const GSM =
  "@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà";
const GSM_EXT = "^{}\\[~]|€";

/** How many SMS segments a text takes (what Twilio bills). */
export function smsSegments(text) {
  const body = String(text || "");
  if (!body) return 0;
  let gsm = true,
    units = 0;
  for (const ch of body) {
    if (GSM.includes(ch)) units += 1;
    else if (GSM_EXT.includes(ch)) units += 2;
    else {
      gsm = false;
      break;
    }
  }
  if (gsm) return units <= 160 ? 1 : Math.ceil(units / 153);
  const length = [...body].reduce((n, ch) => n + (ch.codePointAt(0) > 0xffff ? 2 : 1), 0);
  return length <= 70 ? 1 : Math.ceil(length / 67);
}

/** Fill {first_name}, {last_name} and {company} for one customer. */
export function personalize(template, { first_name, last_name, company } = {}) {
  return String(template || "")
    .replace(/\{\s*first_name\s*\}/gi, String(first_name || "").trim() || "there")
    .replace(/\{\s*last_name\s*\}/gi, String(last_name || "").trim())
    .replace(/\{\s*company\s*\}/gi, String(company || "").trim())
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

/**
 * The text that actually goes out: starts with the company name and ends with
 * "Reply STOP to opt out" (carriers require both on marketing texts).
 */
export function compliantSms(body, company) {
  let text = String(body || "").trim();
  const name = String(company || "").trim();
  if (name && !text.toLowerCase().startsWith(name.toLowerCase())) text = `${name}: ${text}`;
  // No period right after a link (it would become part of the link).
  if (!/reply\s+stop/i.test(text)) text = `${text.replace(/\s+$/, "")}${/[.!?]$/.test(text) || /https?:\/\/\S+$/i.test(text) ? "" : "."} Reply STOP to opt out.`;
  return text;
}

const SHORTENERS = [
  "bit.ly",
  "bitly.com",
  "tinyurl.com",
  "goo.gl",
  "t.co",
  "ow.ly",
  "is.gd",
  "buff.ly",
  "rebrand.ly",
  "cutt.ly",
  "shorturl.at",
  "tiny.cc",
  "rb.gy",
  "t.ly",
  "s.id",
  "bl.ink",
  "short.io",
  "lnkd.in",
  "v.gd",
  "qr.ae",
];

/** A public link shortener in the text (carriers block these), or "". */
export function findShortener(text) {
  const hosts = String(text || "").match(/(?:https?:\/\/)?(?:www\.)?([a-z0-9-]+(?:\.[a-z0-9-]+)+)(?=[/\s?#]|$)/gi) || [];
  for (const raw of hosts) {
    const host = raw.replace(/^https?:\/\//i, "").replace(/^www\./i, "").toLowerCase();
    if (SHORTENERS.includes(host)) return host;
  }
  return "";
}

/** Problems that stop a campaign from being sent, in plain words. */
export function messageProblems({ channel, smsBody, emailSubject, emailBody }) {
  const problems = [];
  if (channel === "sms") {
    const body = String(smsBody || "").trim();
    if (!body) problems.push("Write the text message.");
    if (body.length > 640) problems.push("Keep the text under 640 characters (4 texts).");
    const short = findShortener(body);
    if (short) problems.push(`Carriers block link shorteners like ${short}. Paste the full link to your own website instead.`);
  } else {
    if (!String(emailSubject || "").trim()) problems.push("Add an email subject.");
    if (!String(emailBody || "").trim()) problems.push("Write the email.");
  }
  return problems;
}

/** Hour (0-23) and weekday in a time zone. */
export function localParts(date, timeZone = DEFAULT_TIME_ZONE) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour: "numeric",
    hourCycle: "h23",
    minute: "numeric",
  }).formatToParts(date);
  const get = (type) => Number(parts.find((p) => p.type === type)?.value || 0);
  return { hour: get("hour") % 24, minute: get("minute") };
}

/** Marketing texts only go out between 8 AM and 9 PM local time. */
export function inSendingWindow(date, timeZone = DEFAULT_TIME_ZONE, quiet = DEFAULT_QUIET) {
  const { hour } = localParts(date, timeZone);
  return hour >= quiet.start && hour < quiet.end;
}

/** Can this customer get a marketing text right now? */
export function smsEligibility(pref, phone) {
  const digits = String(phone || "").replace(/\D/g, "");
  if (digits.length < 10) return { ok: false, reason: "no_mobile" };
  if (pref?.sms_consent_status === "opted_out") return { ok: false, reason: "replied_stop" };
  const status = pref?.marketing_sms_status || "not_asked";
  if (status === "opted_out") return { ok: false, reason: "opted_out" };
  if (status !== "opted_in") return { ok: false, reason: status === "pending" ? "waiting_for_reply" : "not_opted_in" };
  return { ok: true, reason: "" };
}

/** Can this customer get a marketing email? */
export function emailEligibility(pref, email) {
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || "").trim())) return { ok: false, reason: "no_email" };
  // Like Housecall Pro: a company's own customers get its deal emails until
  // they unsubscribe (every email carries a one-click unsubscribe link).
  // Texts are different and always need a separate yes.
  if ((pref?.marketing_email_status || "not_subscribed") === "unsubscribed") return { ok: false, reason: "unsubscribed" };
  return { ok: true, reason: "" };
}

/**
 * Who gets the one-time "Reply Y for deals" text: customers who already said
 * yes to service texts and were never asked about marketing.
 */
export function optInRequestEligibility(pref, phone) {
  const digits = String(phone || "").replace(/\D/g, "");
  if (digits.length < 10) return { ok: false, reason: "no_mobile" };
  if (pref?.sms_consent_status !== "opted_in") return { ok: false, reason: "no_service_consent" };
  if ((pref?.marketing_sms_status || "not_asked") !== "not_asked") return { ok: false, reason: "already_asked" };
  return { ok: true, reason: "" };
}

export function optInRequestText(company) {
  return `${company}: Want occasional deals and seasonal reminders by text? Reply Y to join. Up to 4 msgs/mo. Msg & data rates may apply. Reply STOP to opt out.`;
}

export function optInConfirmText(company) {
  return `${company}: You're in! You'll get occasional deals and seasonal reminders. Up to 4 msgs/mo. Msg & data rates may apply. Reply HELP for help, STOP to opt out.`;
}

const STOP_WORDS = ["STOP", "STOPALL", "UNSUBSCRIBE", "CANCEL", "END", "QUIT", "OPTOUT", "REVOKE"];
const START_WORDS = ["START", "UNSTOP"];
const YES_WORDS = ["Y", "YES", "YEP", "YEAH", "SURE", "OK", "OKAY", "JOIN"];

/** Read a customer's reply: stop, start, yes, help or nothing special. */
export function readKeyword(body) {
  const word = String(body || "")
    .trim()
    .toUpperCase()
    .replace(/[.!\s]+$/g, "");
  if (STOP_WORDS.includes(word)) return "stop";
  if (START_WORDS.includes(word)) return "start";
  if (YES_WORDS.includes(word)) return "yes";
  if (["HELP", "INFO"].includes(word)) return "help";
  return "";
}

/** Is a "Reply Y" request still open? */
export function optInStillOpen(pref, now = new Date()) {
  if (pref?.marketing_sms_status !== "pending" || !pref?.marketing_sms_requested_at) return false;
  return now.getTime() - new Date(pref.marketing_sms_requested_at).getTime() <= OPT_IN_REPLY_DAYS * 86400000;
}

/**
 * How marketing texts can go out for this company:
 *   main       its one registration already covers marketing ("mixed")
 *   marketing  a second, marketing-only campaign and number was approved
 *   none       not approved yet: blasts are blocked
 */
export function marketingRoute(registration, settings) {
  const textingLive = Boolean(settings?.outbound_enabled && settings?.status === "active" && settings?.messaging_service_sid);
  if (registration?.marketing_included && textingLive)
    return { route: "main", serviceSid: settings.messaging_service_sid, reason: "" };
  if (!textingLive && !registration?.marketing_included)
    return { route: "none", serviceSid: "", reason: "texting_not_live" };
  if (registration?.marketing_included) return { route: "none", serviceSid: "", reason: "waiting_for_approval" };
  // A combined registration approved for an older company: deals unlock once
  // its one number moves over (switch_to_combined), never from a 2nd number.
  if (registration?.marketing_campaign_status === "approved" && registration?.marketing_messaging_service_sid)
    return { route: "none", serviceSid: "", reason: "ready_to_switch" };
  if (["in_review", "in_progress", "pending"].includes(String(registration?.marketing_campaign_status || "")))
    return { route: "none", serviceSid: "", reason: "marketing_in_review" };
  if (registration?.marketing_campaign_status === "rejected") return { route: "none", serviceSid: "", reason: "marketing_rejected" };
  return { route: "none", serviceSid: "", reason: "marketing_not_registered" };
}

export function routeLabel(reason) {
  return (
    {
      texting_not_live: "Texting isn't set up yet. Finish Settings > Communications first.",
      waiting_for_approval: "Your texting registration (which covers marketing) is still waiting for carrier approval.",
      marketing_in_review: "Your combined registration (service texts plus deals) is in carrier review. This usually takes a few days to 2 weeks. Your texting keeps working meanwhile.",
      marketing_rejected: "Carriers turned down the combined registration. See why below and resubmit. Your service texting is unchanged.",
      marketing_not_registered: "Your texting registration covers service texts only. Add deals to your registration to send text blasts.",
      ready_to_switch: "Carriers approved texting deals from your number. Switch your number over to start sending blasts.",
    }[reason] || ""
  );
}

/** Estimated count and cost before sending. */
export function estimateSend(recipients, sampleText) {
  const segments = Math.max(1, smsSegments(sampleText));
  const count = Number(recipients) || 0;
  return { count, segments, cost: Math.round(count * segments * SMS_SEGMENT_COST * 100) / 100 };
}

const wallClock = (date, zone) => {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" })
      .formatToParts(date)
      .filter((x) => x.type !== "literal")
      .map((x) => [x.type, Number(x.value)]),
  );
  return parts;
};

/**
 * The next run of a repeating campaign: same time of day on the company's
 * clock (10 AM stays 10 AM across daylight saving time), and a run on the
 * 31st moves to the last day of a shorter month instead of spilling over.
 */
export function nextRun(iso, repeat, zone = "UTC") {
  if (repeat !== "monthly" && repeat !== "yearly") return null;
  const start = new Date(iso);
  const w = wallClock(start, zone);
  let year = w.year,
    month = w.month; // 1-12
  if (repeat === "monthly") {
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
  } else year += 1;
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const day = Math.min(w.day, lastDay);
  // Wall-clock time in the zone -> the real moment.
  const desired = Date.UTC(year, month - 1, day, w.hour, w.minute, w.second);
  let guess = desired;
  for (let i = 0; i < 3; i++) {
    const shown = wallClock(new Date(guess), zone);
    guess += desired - Date.UTC(shown.year, shown.month - 1, shown.day, shown.hour, shown.minute, shown.second);
  }
  return new Date(guess - (guess % 1000) + start.getUTCMilliseconds()).toISOString();
}

const escapeHtml = (value) =>
  String(value || "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

const linkify = (escaped) => escaped.replace(/(https:\/\/[^\s<]+)/g, (url) => `<a href="${url}" style="color:inherit">${url}</a>`);

/**
 * A marketing email with everything the law asks for: who it's from, the
 * business's postal address, an unsubscribe link and the terms link.
 */
export function buildMarketingEmail({ company, address, subject, body, unsubscribeUrl, termsUrl, privacyUrl, color, logoUrl }) {
  const paragraphs = String(body || "")
    .trim()
    .split(/\n{2,}/)
    .map((p) => `<p style="margin:0 0 16px;font:400 16px/1.55 -apple-system,Segoe UI,Roboto,Arial,sans-serif;color:#1f2937">${linkify(escapeHtml(p)).replace(/\n/g, "<br>")}</p>`)
    .join("");
  const accent = /^#[0-9a-f]{3,8}$/i.test(String(color || "")) ? color : "#0f766e";
  const html = `<!doctype html><html><body style="margin:0;background:#f3f4f6;padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:14px;overflow:hidden">
<tr><td style="background:${accent};padding:18px 24px;font:700 18px -apple-system,Segoe UI,Roboto,Arial,sans-serif;color:#ffffff">${logoUrl ? `<img src="${escapeHtml(logoUrl)}" alt="" height="32" style="vertical-align:middle;margin-right:10px;border-radius:6px">` : ""}${escapeHtml(company)}</td></tr>
<tr><td style="padding:28px 24px 12px">${paragraphs}</td></tr>
<tr><td style="padding:16px 24px 24px;border-top:1px solid #e5e7eb;font:400 12px/1.6 -apple-system,Segoe UI,Roboto,Arial,sans-serif;color:#6b7280">
You're getting this because you signed up for news and offers from ${escapeHtml(company)}.<br>
${escapeHtml(company)}${address ? ` · ${escapeHtml(address)}` : ""}<br>
<a href="${escapeHtml(unsubscribeUrl)}" style="color:#6b7280">Unsubscribe</a>${termsUrl ? ` · <a href="${escapeHtml(termsUrl)}" style="color:#6b7280">Terms</a>` : ""}${privacyUrl ? ` · <a href="${escapeHtml(privacyUrl)}" style="color:#6b7280">Privacy</a>` : ""}
</td></tr></table></td></tr></table></body></html>`;
  const text = `${String(body || "").trim()}\n\n--\nYou're getting this because you signed up for news and offers from ${company}.\n${company}${address ? `, ${address}` : ""}\nUnsubscribe: ${unsubscribeUrl}${termsUrl ? `\nTerms: ${termsUrl}` : ""}`;
  return { subject: String(subject || "").trim(), html, text };
}

/** Plain words for why a customer was skipped. */
export function skipLabel(reason) {
  return (
    {
      no_mobile: "No mobile number",
      no_email: "No email",
      replied_stop: "Replied STOP",
      opted_out: "Opted out of deals",
      not_opted_in: "Hasn't opted in",
      waiting_for_reply: "Hasn't replied Y yet",
      unsubscribed: "Unsubscribed",
      not_subscribed: "Hasn't subscribed",
      no_service_consent: "No text consent",
      already_asked: "Already asked",
      texting_paused: "Texting paused",
      provider_rejected: "Text service turned it down",
      duplicate: "Same phone or email as another customer",
      canceled: "Campaign canceled",
      removed: "Customer removed",
    }[reason] || reason
  );
}
