// Google reviews: the rules shared by the Reviews screen, the automations
// runner and the google-business function. Pure, so node --test can check
// them.
//
// How asking for reviews works:
//   * Each company saves its own Google review link (found with "Find my
//     business", pasted, or filled in when Google Business Profile is
//     connected).
//   * The ready-made "Ask for a Google review" automation is built from the
//     simple form on the Reviews screen (reviewSteps): wait a little after a
//     visit or job is finished, then up to 3 rounds of one text + one email,
//     a few days apart.
//   * {review_link} in a text or email becomes the customer's own short link
//     (/r/<code>). That page shows everyone the same two choices: leave a
//     Google review, or send private feedback. We never ask for a rating
//     first and never hide the Google button (Google bans "review gating").
//   * The asking stops when they tap the Google button, send private
//     feedback, or (once Google Business Profile is connected) when their
//     review shows up on Google.

export const REVIEW_TRIGGERS = [
  { key: "service_completed", label: "A plan visit or one-time job is finished" },
  { key: "visit_completed", label: "A plan visit is finished" },
  { key: "job_completed", label: "A one-time job is finished" },
];

export const DELAYS = [
  { hours: 1, label: "1 hour later" },
  { hours: 2, label: "2 hours later" },
  { hours: 4, label: "4 hours later" },
  { hours: 24, label: "The next day" },
];

export const DEFAULT_TEXT =
  "Hi {first_name}, thanks for choosing {company}! Would you take 30 seconds to leave us a Google review? It really helps a small business like ours: {review_link}";
export const DEFAULT_EMAIL_SUBJECT = "How did we do, {first_name}?";
export const DEFAULT_EMAIL_BODY =
  "Hi {first_name},\n\nThank you for choosing {company}. We hope everything looks great!\n\nIf you have a minute, a quick Google review would mean a lot to us and helps your neighbors find a company they can trust:\n\n{review_link}\n\nIf anything wasn't right, use the same link to tell us privately and we'll make it right.\n\nThanks,\n{company}";
// Reminders say "just a reminder" so the second and third asks don't read like a copy.
export const REMINDER_PREFIX_TEXT = "Just a friendly reminder: ";

export const DEFAULT_SETTINGS = {
  trigger: "service_completed",
  delay_hours: 2,
  attempts: 3,
  gap_days: 3,
  send_texts: true,
  send_emails: true,
  text_body: DEFAULT_TEXT,
  email_subject: DEFAULT_EMAIL_SUBJECT,
  email_body: DEFAULT_EMAIL_BODY,
  remind_wording: true,
  ask_again: false,
};

export const MAX_ATTEMPTS = 3;

const clampInt = (v, min, max, fallback) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};
const str = (v, max) => String(v ?? "").slice(0, max);

/** The form's values, cleaned and in range. Missing values get the defaults. */
export function cleanReviewSettings(raw = {}) {
  const r = raw && typeof raw === "object" ? raw : {};
  const pick = (k) => (r[k] === undefined || r[k] === null ? DEFAULT_SETTINGS[k] : r[k]);
  return {
    trigger: REVIEW_TRIGGERS.some((t) => t.key === r.trigger) ? r.trigger : DEFAULT_SETTINGS.trigger,
    delay_hours: DELAYS.some((d) => d.hours === Number(r.delay_hours)) ? Number(r.delay_hours) : DEFAULT_SETTINGS.delay_hours,
    attempts: clampInt(pick("attempts"), 1, MAX_ATTEMPTS, 3),
    gap_days: clampInt(pick("gap_days"), 1, 14, 3),
    send_texts: pick("send_texts") !== false,
    send_emails: pick("send_emails") !== false,
    text_body: str(pick("text_body"), 600),
    email_subject: str(pick("email_subject"), 160),
    email_body: str(pick("email_body"), 5000),
    remind_wording: pick("remind_wording") !== false,
    ask_again: pick("ask_again") === true,
  };
}

/** What's wrong with the form before the automation can be turned on, or "". */
export function reviewSettingsProblem(settings, reviewUrl) {
  const s = cleanReviewSettings(settings);
  const urlProblem = reviewUrlProblem(reviewUrl);
  if (urlProblem) return urlProblem;
  if (!String(reviewUrl || "").trim()) return "Add your Google review link first.";
  if (!s.send_texts && !s.send_emails) return "Turn on texts, emails or both.";
  if (s.send_texts) {
    if (!s.text_body.trim()) return "Write the text message.";
    if (!/\{\s*review_link\s*\}/i.test(s.text_body)) return "Put {review_link} in the text so they can tap it.";
  }
  if (s.send_emails) {
    if (!s.email_subject.trim() || !s.email_body.trim()) return "The email needs a subject and a message.";
    if (!/\{\s*review_link\s*\}/i.test(s.email_body)) return "Put {review_link} in the email so they can click it.";
  }
  return "";
}

/** Plain-language problem with a review link, or "". Any https link works; most come from Google. */
export function reviewUrlProblem(url) {
  const v = String(url || "").trim();
  if (!v) return "";
  let parsed;
  try {
    parsed = new URL(v);
  } catch {
    return "That doesn't look like a link. It should start with https://";
  }
  if (parsed.protocol !== "https:") return "The link should start with https://";
  return "";
}

/** Is this a Google link (for the "this isn't a Google link" hint)? */
export function isGoogleLink(url) {
  try {
    const host = new URL(String(url || "")).hostname.toLowerCase();
    return /(^|\.)google\.[a-z.]+$/.test(host) || host === "g.page" || host === "maps.app.goo.gl" || host === "goo.gl" || host === "g.co";
  } catch {
    return false;
  }
}

/** Google's "write a review" link for a place. */
export const writeReviewUrl = (placeId) =>
  placeId ? `https://search.google.com/local/writereview?placeid=${encodeURIComponent(String(placeId).trim())}` : "";

/**
 * The automation's steps from the form. Step ids are fixed (rv-text-2 is
 * always the second text) so people already waiting carry on at the same
 * place after the company changes the wording or the spacing.
 */
export function reviewSteps(settings) {
  const s = cleanReviewSettings(settings);
  const steps = [{ id: "rv-wait-0", type: "wait", amount: s.delay_hours === 24 ? 1 : s.delay_hours, unit: s.delay_hours === 24 ? "days" : "hours" }];
  for (let i = 1; i <= s.attempts; i++) {
    const remind = i > 1 && s.remind_wording;
    if (s.send_texts) steps.push({ id: `rv-text-${i}`, type: "send_text", body: remind ? reminderText(s.text_body) : s.text_body });
    if (s.send_emails)
      steps.push({
        id: `rv-email-${i}`,
        type: "send_email",
        subject: remind ? `Reminder: ${s.email_subject}` : s.email_subject,
        body: s.email_body,
      });
    if (i < s.attempts) steps.push({ id: `rv-wait-${i}`, type: "wait", amount: s.gap_days, unit: "days" });
  }
  return steps;
}

/** "Hi Jane, thanks…" -> "Hi Jane, just a friendly reminder: thanks…" (or the prefix in front). */
export function reminderText(body) {
  const b = String(body || "").trim();
  const m = b.match(/^(hi|hey|hello)\s+\{\s*first_name\s*\}\s*[,!]\s*/i);
  if (m) {
    const rest = b.slice(m[0].length);
    return `${m[0]}${REMINDER_PREFIX_TEXT.toLowerCase()}${rest.charAt(0).toLowerCase()}${rest.slice(1)}`;
  }
  return `${REMINDER_PREFIX_TEXT}${b.charAt(0).toLowerCase()}${b.slice(1)}`;
}

/** The automation row the Reviews screen saves (name, trigger, steps, stop rules). */
export function reviewAutomation(settings) {
  const s = cleanReviewSettings(settings);
  return {
    name: "Ask for a Google review",
    trigger_type: s.trigger,
    trigger_config: {},
    steps: reviewSteps(s),
    stop_on_reply: true,
    stop_when_booked: false,
    stop_on_review: true,
    allow_reentry: s.ask_again,
    system_key: "google_reviews",
  };
}

/** How many texts and emails the form sends at most. */
export function askCounts(settings) {
  const s = cleanReviewSettings(settings);
  return { texts: s.send_texts ? s.attempts : 0, emails: s.send_emails ? s.attempts : 0 };
}

/** The plan in plain words, for the Reviews screen. */
export function describePlan(settings) {
  const s = cleanReviewSettings(settings);
  const trig = REVIEW_TRIGGERS.find((t) => t.key === s.trigger)?.label.replace(/^A /, "a ") || "";
  const when = DELAYS.find((d) => d.hours === s.delay_hours)?.label.toLowerCase() || "";
  const what = [s.send_texts && "a text", s.send_emails && "an email"].filter(Boolean).join(" and ");
  if (!what) return "Nothing is sent: texts and emails are both off.";
  const first = `When ${trig}, we send ${what} ${when}.`;
  if (s.attempts === 1) return `${first} Just once.`;
  return `${first} If they don't tap the link, we ask again every ${s.gap_days} day${s.gap_days === 1 ? "" : "s"}, ${s.attempts} times in all, then stop.`;
}

/** Google's star words (v4 API) to numbers. */
export function starNumber(v) {
  if (typeof v === "number") return Math.min(5, Math.max(0, Math.round(v)));
  return { ONE: 1, TWO: 2, THREE: 3, FOUR: 4, FIVE: 5 }[String(v || "").toUpperCase()] || 0;
}

/** "Jane Doe" -> "Jane D." (how names show on the website widget). */
export function shortName(name) {
  const parts = String(name || "").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "A customer";
  if (parts.length === 1) return parts[0];
  return `${parts[0]} ${parts[parts.length - 1].charAt(0).toUpperCase()}.`;
}

const norm = (s) =>
  String(s || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/**
 * Does a Google reviewer's name look like this customer? Google shows the
 * name the reviewer chose, so we accept "Jane Doe", "Jane D", "Jane D." and
 * "Doe Jane". A first name alone isn't enough.
 */
export function nameMatches(reviewer, person) {
  const r = norm(reviewer).split(" ").filter(Boolean);
  const first = norm(person?.first_name);
  const last = norm(person?.last_name);
  if (!r.length || !first || !last) return false;
  const lastWord = last.split(" ").pop();
  const has = (w) => r.includes(w);
  if (!has(first.split(" ")[0])) return false;
  if (has(lastWord)) return true;
  // "Jane D" / "Jane D."
  return r.length === 2 && r[1].length === 1 && r[1] === lastWord.charAt(0);
}

/** Average stars, one decimal. */
export function averageRating(reviews) {
  const rated = (reviews || []).map((r) => Number(r.rating) || 0).filter((n) => n > 0);
  if (!rated.length) return 0;
  return Math.round((rated.reduce((a, b) => a + b, 0) / rated.length) * 10) / 10;
}

const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
/** A short, hard-to-guess code for /r/<code> (10 characters, ~56 bits). */
export function reviewCode(random = (n) => crypto.getRandomValues(new Uint8Array(n))) {
  const bytes = random(10);
  let out = "";
  for (let i = 0; i < 10; i++) out += CODE_CHARS[bytes[i] % CODE_CHARS.length];
  return out;
}
export const isReviewCode = (v) => /^[A-Za-z0-9]{10}$/.test(String(v || ""));

/** Where a request stands, for the Requests list. */
export function requestStatus(r) {
  if (r?.reviewed_at) return { key: "reviewed", label: "Left a Google review", tone: "ok" };
  if (r?.clicked_at) return { key: "clicked", label: "Tapped Google review", tone: "ok" };
  if (r?.feedback_at) return { key: "feedback", label: "Sent private feedback", tone: "warn" };
  if (r?.opened_at) return { key: "opened", label: "Opened the link", tone: "info" };
  return { key: "sent", label: "Asked", tone: "idle" };
}
