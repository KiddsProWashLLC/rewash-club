// Automations: the rules shared by the Automations screen and the runner
// (supabase/functions/automations). Pure, so node --test can check them.
//
// An automation is one trigger plus a list of steps. Steps run top to bottom.
// A "wait" step pauses the run; "if" splits it into a Yes list and a No list,
// and when a branch ends the run carries on after the "if". A run is where one
// person (a lead or a customer) is in one automation. Runs stop when the
// steps end, a "stop" step runs, the person replies by text (when the
// automation says so), or the lead is won or lost / the estimate answered
// (when the automation says so).
//
// Where a run is: a path into the step tree, like [2, "yes", 0] (the first
// step in the Yes list of the third step). The step's id is kept too, so an
// automation edited while people are waiting picks up at the same step.

export const TRIGGERS = [
  { key: "lead_created", label: "New lead comes in", group: "Leads", help: "From Facebook, your quote form, your website, or added by hand.", filter: "source" },
  { key: "lead_stage", label: "Lead moves to a stage", group: "Leads", help: "New, Contacted, Quoted, Won or Lost.", filter: "stage" },
  { key: "tag_added", label: "Tag is added", group: "Leads", help: "To a lead or a customer.", filter: "tag" },
  { key: "estimate_sent", label: "Estimate is sent", group: "Sales", help: "The first time an estimate goes out." },
  { key: "estimate_approved", label: "Estimate is approved", group: "Sales", help: "The customer said yes." },
  { key: "estimate_declined", label: "Estimate is declined", group: "Sales", help: "The customer said no." },
  { key: "job_completed", label: "Job is finished", group: "Jobs", help: "A one-time job is marked done." },
  { key: "visit_completed", label: "Plan visit is finished", group: "Jobs", help: "A member's plan visit is marked done." },
  { key: "service_completed", label: "Visit or job is finished", group: "Jobs", help: "A plan visit or a one-time job is marked done." },
  { key: "invoice_paid", label: "Invoice is paid", group: "Jobs", help: "Paid by card or marked paid." },
  { key: "manual", label: "Started by hand", group: "Other", help: "Start it for a lead from the Leads screen." },
];

export const LEAD_SOURCES = [
  { key: "facebook", label: "Facebook lead form", short: "Facebook" },
  { key: "form", label: "Your quote form", short: "your quote form" },
  { key: "webhook", label: "Website / other app", short: "your website" },
  { key: "manual", label: "Added by hand", short: "added by hand" },
];

export const STAGES = [
  { key: "new", label: "New" },
  { key: "contacted", label: "Contacted" },
  { key: "quoted", label: "Quoted" },
  { key: "won", label: "Won" },
  { key: "lost", label: "Lost" },
];

export const STEP_TYPES = [
  { key: "send_text", label: "Send a text", icon: "chat" },
  { key: "send_email", label: "Send an email", icon: "mail" },
  { key: "wait", label: "Wait", icon: "clock" },
  { key: "wait_reply", label: "Wait for a reply", icon: "inbox" },
  { key: "if", label: "If / else", icon: "split" },
  { key: "add_tag", label: "Add a tag", icon: "tag" },
  { key: "remove_tag", label: "Remove a tag", icon: "tag" },
  { key: "move_stage", label: "Move lead to a stage", icon: "funnel" },
  { key: "notify_team", label: "Alert my team", icon: "bell" },
  { key: "stop", label: "End automation", icon: "stop" },
];

export const CONDITIONS = [
  { key: "replied", label: "They replied by text" },
  { key: "stage_is", label: "Lead is in stage" },
  { key: "has_tag", label: "Has tag" },
  { key: "estimate_approved", label: "Their estimate is approved" },
  { key: "can_text", label: "We're allowed to text them" },
  { key: "has_email", label: "They have an email" },
];

export const UNITS = ["minutes", "hours", "days"];
export const MAX_STEPS = 60;
export const MAX_WAIT_MINUTES = 60 * 24 * 90;
/** Texts only go out in this window, company time (TCPA quiet hours). */
export const TEXT_START_HOUR = 8;
export const TEXT_END_HOUR = 20;
export const DEFAULT_TIME_ZONE = "America/New_York";

const str = (v, max = 2000) => String(v ?? "").slice(0, max);
const oneOf = (v, list, fallback) => (list.includes(v) ? v : fallback);
const keys = (list) => list.map((x) => x.key);
let counter = 0;
export const newStepId = () => `s${Date.now().toString(36)}${(counter++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** One step with only the fields its type uses, values in range. */
export function cleanStep(raw) {
  const s = raw && typeof raw === "object" ? raw : {};
  const type = oneOf(s.type, keys(STEP_TYPES), "stop");
  const out = { id: str(s.id, 40) || newStepId(), type };
  if (type === "send_text") out.body = str(s.body, 640);
  if (type === "send_email") {
    out.subject = str(s.subject, 160);
    out.body = str(s.body, 5000);
  }
  if (type === "wait" || type === "wait_reply") {
    out.unit = oneOf(s.unit, UNITS, type === "wait" ? "days" : "days");
    const n = Math.round(Number(s.amount));
    out.amount = Number.isFinite(n) && n > 0 ? Math.min(n, 999) : 1;
    if (waitMinutes(out) > MAX_WAIT_MINUTES) {
      out.unit = "days";
      out.amount = 90;
    }
  }
  if (type === "if") {
    out.condition = oneOf(s.condition, keys(CONDITIONS), "replied");
    if (out.condition === "stage_is") out.value = oneOf(s.value, keys(STAGES), "won");
    if (out.condition === "has_tag") out.value = cleanTag(s.value);
    out.yes = cleanSteps(s.yes);
    out.no = cleanSteps(s.no);
  }
  if (type === "add_tag" || type === "remove_tag") out.tag = cleanTag(s.tag);
  if (type === "move_stage") out.stage = oneOf(s.stage, keys(STAGES), "contacted");
  if (type === "notify_team") out.body = str(s.body, 300);
  return out;
}

export function cleanSteps(list) {
  return (Array.isArray(list) ? list : []).slice(0, MAX_STEPS).map(cleanStep);
}

export const cleanTag = (v) => str(v, 40).trim().replace(/\s+/g, " ");

export function cleanTrigger(type, config) {
  const t = oneOf(type, keys(TRIGGERS), "lead_created");
  const c = config && typeof config === "object" ? config : {};
  const out = {};
  if (t === "lead_created") {
    const sources = (Array.isArray(c.sources) ? c.sources : []).filter((x) => keys(LEAD_SOURCES).includes(x));
    if (sources.length && sources.length < LEAD_SOURCES.length) out.sources = [...new Set(sources)];
  }
  if (t === "lead_stage") out.stage = oneOf(c.stage, keys(STAGES), "contacted");
  if (t === "tag_added") out.tag = cleanTag(c.tag);
  return { trigger_type: t, trigger_config: out };
}

/** Counts every step, branches included. */
export function countSteps(steps) {
  let n = 0;
  for (const s of steps || []) {
    n++;
    if (s.type === "if") n += countSteps(s.yes) + countSteps(s.no);
  }
  return n;
}

/** What's wrong with an automation before it can be turned on, or "". */
export function automationProblem(a) {
  if (!str(a?.name).trim()) return "Give the automation a name.";
  const { trigger_type, trigger_config } = cleanTrigger(a?.trigger_type, a?.trigger_config);
  if (trigger_type === "tag_added" && !trigger_config.tag) return "Pick the tag that starts it.";
  const steps = a?.steps || [];
  if (!countSteps(steps)) return "Add at least one step.";
  if (countSteps(steps) > MAX_STEPS) return `Keep it under ${MAX_STEPS} steps.`;
  let problem = "";
  walk(steps, (s) => {
    if (problem) return;
    if (s.type === "send_text" && !str(s.body).trim()) problem = "A text step is empty.";
    if (s.type === "send_email" && (!str(s.subject).trim() || !str(s.body).trim())) problem = "An email step needs a subject and a message.";
    if ((s.type === "add_tag" || s.type === "remove_tag") && !cleanTag(s.tag)) problem = "A tag step has no tag.";
    if (s.type === "if" && s.condition === "has_tag" && !cleanTag(s.value)) problem = "An If step needs the tag to check.";
    if (s.type === "send_text" && findLinkShortener(s.body)) problem = `Carriers block link shorteners like ${findLinkShortener(s.body)}. Use the full link.`;
  });
  return problem;
}

export function walk(steps, fn, path = []) {
  (steps || []).forEach((s, i) => {
    fn(s, [...path, i]);
    if (s.type === "if") {
      walk(s.yes, fn, [...path, i, "yes"]);
      walk(s.no, fn, [...path, i, "no"]);
    }
  });
}

/** The step at a path, or null. */
export function stepAt(steps, path) {
  let list = steps || [];
  let step = null;
  for (let i = 0; i < (path || []).length; i++) {
    const p = path[i];
    if (typeof p === "number") {
      step = list?.[p] || null;
      if (!step) return null;
    } else {
      if (!step || step.type !== "if") return null;
      list = step[p] || [];
    }
  }
  return step;
}

/** The path of the step with this id, or null. */
export function findPath(steps, id) {
  let found = null;
  if (!id) return null;
  walk(steps, (s, p) => {
    if (!found && s.id === id) found = p;
  });
  return found;
}

/**
 * Where to go after the step at `path` is done: the next step in the same
 * list, or (at the end of a Yes/No list) the step after its "if". null = the
 * automation is finished.
 */
export function nextPath(steps, path) {
  let p = [...(path || [])];
  while (p.length) {
    const last = p[p.length - 1];
    const candidate = [...p.slice(0, -1), last + 1];
    if (stepAt(steps, candidate)) return candidate;
    // End of this list: climb out of the branch to the "if" that owns it.
    if (p.length >= 3) p = p.slice(0, -2);
    else return null;
  }
  return null;
}

/** The first step of an if's branch, or the step after the if when the branch is empty. */
export function branchPath(steps, ifPath, branch) {
  const step = stepAt(steps, ifPath);
  if (step?.type === "if" && (step[branch] || []).length) return [...ifPath, branch, 0];
  return nextPath(steps, ifPath);
}

export function waitMinutes(step) {
  const n = Math.max(1, Number(step?.amount) || 1);
  return step?.unit === "minutes" ? n : step?.unit === "hours" ? n * 60 : n * 1440;
}

export function localParts(at, zone = DEFAULT_TIME_ZONE) {
  let parts;
  try {
    parts = Object.fromEntries(
      new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
        .formatToParts(at instanceof Date ? at : new Date(at))
        .map((x) => [x.type, x.value]),
    );
  } catch {
    return localParts(at, DEFAULT_TIME_ZONE);
  }
  return { day: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour) % 24, minute: Number(parts.minute) };
}

/**
 * When a text may go out: now if it's 8 AM to 8 PM company time, otherwise
 * 8 AM the next allowed morning (a few minutes after, so the runner's tick
 * catches it).
 */
export function nextTextTime(now, zone = DEFAULT_TIME_ZONE) {
  const at = now instanceof Date ? now : new Date(now);
  const { hour, minute } = localParts(at, zone);
  if (hour >= TEXT_START_HOUR && hour < TEXT_END_HOUR) return at;
  // Minutes until 8:00 local, stepping across midnight when needed.
  const minsNow = hour * 60 + minute;
  const target = TEXT_START_HOUR * 60;
  const wait = minsNow < target ? target - minsNow : 24 * 60 - minsNow + target;
  const out = new Date(at.getTime() + wait * 60000);
  out.setUTCSeconds(0, 0);
  // Daylight saving days can be off by an hour; nudge into the window.
  const check = localParts(out, zone).hour;
  if (check < TEXT_START_HOUR) return new Date(out.getTime() + (TEXT_START_HOUR - check) * 3600000);
  if (check >= TEXT_END_HOUR) return new Date(out.getTime() - (check - TEXT_START_HOUR) * 3600000);
  return out;
}

const LINK_SHORTENERS = ["bit.ly", "tinyurl.com", "t.co", "goo.gl", "ow.ly", "is.gd", "buff.ly", "rebrand.ly", "cutt.ly", "shorturl.at"];
export function findLinkShortener(text) {
  const t = String(text || "").toLowerCase();
  return LINK_SHORTENERS.find((d) => new RegExp(`(^|[^a-z0-9.])${d.replace(/\./g, "\\.")}(/|\\b)`).test(t)) || "";
}

export const MERGE_FIELDS = [
  ["{first_name}", "First name"],
  ["{last_name}", "Last name"],
  ["{company}", "Your company"],
  ["{services}", "Services they asked about"],
  ["{address}", "Their address"],
  ["{phone}", "Their phone"],
  ["{email}", "Their email"],
  ["{source}", "Where the lead came from"],
  ["{quote_link}", "Your quote form link"],
  ["{review_link}", "Their Google review link"],
];

/** Fills {first_name} and the other fields. Unknown fields are left blank. */
export function fillTemplate(template, data = {}) {
  return String(template || "")
    .replace(/\{\s*([a-z_]+)\s*\}/gi, (_, key) => {
      const k = key.toLowerCase();
      if (k === "first_name") return String(data.first_name || "").trim() || "there";
      const v = data[k];
      return v === undefined || v === null ? "" : String(Array.isArray(v) ? v.join(", ") : v).trim();
    })
    .replace(/[ \t]{2,}/g, " ")
    .replace(/ +([,.!?])/g, "$1")
    .trim();
}

/** The text that goes out: starts with the company name and ends with the opt-out line. */
export function finalText(body, company) {
  let text = String(body || "").trim();
  const name = String(company || "").trim();
  if (name && !text.toLowerCase().startsWith(name.toLowerCase())) text = `${name}: ${text}`;
  if (!/reply stop/i.test(text)) text = `${text} Reply STOP to opt out.`;
  return text;
}

/** Plain words for one step, for the builder and the activity log. */
export function describeStep(s) {
  if (!s) return "";
  switch (s.type) {
    case "send_text":
      return `Text: "${shorten(s.body, 70)}"`;
    case "send_email":
      return `Email: ${shorten(s.subject, 60) || "(no subject)"}`;
    case "wait":
      return `Wait ${plural(s.amount, s.unit)}`;
    case "wait_reply":
      return `Wait up to ${plural(s.amount, s.unit)} for a reply`;
    case "if":
      return `If ${conditionLabel(s)}`;
    case "add_tag":
      return `Add tag "${s.tag}"`;
    case "remove_tag":
      return `Remove tag "${s.tag}"`;
    case "move_stage":
      return `Move lead to ${labelOf(STAGES, s.stage)}`;
    case "notify_team":
      return `Alert my team${s.body ? `: ${shorten(s.body, 60)}` : ""}`;
    case "stop":
      return "End automation";
    default:
      return s.type;
  }
}

export function conditionLabel(s) {
  if (s.condition === "stage_is") return `lead is ${labelOf(STAGES, s.value)}`;
  if (s.condition === "has_tag") return `has tag "${s.value || ""}"`;
  const label = labelOf(CONDITIONS, s.condition);
  return label.charAt(0).toLowerCase() + label.slice(1);
}

export function describeTrigger(type, config = {}) {
  const t = TRIGGERS.find((x) => x.key === type);
  if (!t) return "";
  if (type === "lead_created" && config.sources?.length)
    return `New lead from ${config.sources.map((s) => LEAD_SOURCES.find((x) => x.key === s)?.short || s).join(" or ")}`;
  if (type === "lead_stage") return `Lead moves to ${labelOf(STAGES, config.stage)}`;
  if (type === "tag_added") return config.tag ? `Tag "${config.tag}" is added` : "Tag is added";
  return t.label;
}

const labelOf = (list, key) => list.find((x) => x.key === key)?.label || String(key || "");
const shorten = (v, n) => {
  const s = String(v || "").replace(/\s+/g, " ").trim();
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
};
function plural(n, unit) {
  const k = Number(n) || 1;
  const u = unit === "minutes" ? "minute" : unit === "hours" ? "hour" : "day";
  return `${k} ${u}${k === 1 ? "" : "s"}`;
}

/**
 * Answers an If step from what the runner knows about the person:
 * { replied, stage, tags, estimateApproved, canText, email }.
 */
export function evaluateCondition(step, facts = {}) {
  switch (step?.condition) {
    case "replied":
      return Boolean(facts.replied);
    case "stage_is":
      return Boolean(facts.stage) && facts.stage === step.value;
    case "has_tag":
      return (facts.tags || []).some((t) => String(t).toLowerCase() === String(step.value || "").toLowerCase());
    case "estimate_approved":
      return Boolean(facts.estimateApproved);
    case "can_text":
      return Boolean(facts.canText);
    case "has_email":
      return /@/.test(String(facts.email || ""));
    default:
      return false;
  }
}

/** Why a run stops before its next step, or "" to keep going. */
export function stopReason(automation, facts = {}) {
  if (automation?.stop_on_review && facts.reviewed) return facts.reviewed === "feedback" ? "feedback" : "reviewed";
  if (automation?.stop_on_reply && facts.replied) return "replied";
  if (automation?.stop_when_booked) {
    if (facts.stage === "won") return "booked";
    if (facts.stage === "lost") return "lost";
    if (facts.estimateStatus && ["approved", "declined"].includes(facts.estimateStatus) && automation.trigger_type === "estimate_sent")
      return facts.estimateStatus === "approved" ? "booked" : "declined";
  }
  return "";
}

export const STOP_LABELS = {
  finished: "Finished",
  replied: "They replied",
  booked: "Booked",
  lost: "Lead lost",
  declined: "Estimate declined",
  stopped_by_staff: "Stopped by you",
  automation_off: "Automation turned off",
  automation_deleted: "Automation deleted",
  step_removed: "Step was removed",
  ended: "Reached an End step",
  no_contact: "Lead or customer was deleted",
  reviewed: "Went to leave a review",
  feedback: "Sent private feedback",
  no_review_link: "No Google review link saved",
};

/** Ready-made automations to start from. */
export function templates(company = "") {
  const t = (type, extra = {}) => ({ id: newStepId(), type, ...extra });
  return [
    {
      key: "speed_to_lead",
      name: "New lead: text right away",
      description: "Texts every new lead within a minute, nudges them if they don't answer, and alerts you.",
      trigger_type: "lead_created",
      trigger_config: {},
      stop_on_reply: true,
      stop_when_booked: true,
      steps: [
        t("notify_team", { body: "New lead: {first_name} {last_name} {phone}" }),
        t("send_text", { body: "Hi {first_name}, thanks for reaching out to {company}! What's the best time to give you a quick call about your {services} quote?" }),
        t("wait", { amount: 1, unit: "days" }),
        t("send_text", { body: "Hi {first_name}, just checking in. Want us to send over a price for your {services}? Reply here and we'll get it to you today." }),
        t("wait", { amount: 2, unit: "days" }),
        t("if", {
          condition: "has_email",
          yes: [t("send_email", { subject: "Your quote from {company}", body: "Hi {first_name},\n\nWe'd love to help with your {services}. Reply to this email or call us and we'll get you a price.\n\nThanks,\n{company}" })],
          no: [],
        }),
        t("wait", { amount: 4, unit: "days" }),
        t("send_text", { body: "Hi {first_name}, last check-in from {company}. If you still need a quote, just reply and we'll take care of you." }),
      ],
    },
    {
      key: "estimate_nudge",
      name: "Estimate sent: follow up",
      description: "After an estimate goes out, checks in until they approve or decline.",
      trigger_type: "estimate_sent",
      trigger_config: {},
      stop_on_reply: true,
      stop_when_booked: true,
      steps: [
        t("wait", { amount: 2, unit: "days" }),
        t("send_text", { body: "Hi {first_name}, did you get a chance to look at the estimate from {company}? Happy to answer any questions." }),
        t("wait", { amount: 3, unit: "days" }),
        t("notify_team", { body: "{first_name} {last_name} hasn't answered their estimate yet. Give them a call." }),
      ],
    },
    {
      key: "job_thanks",
      name: "Job finished: thank you",
      description: "Thanks the customer the morning after a job and tags them.",
      trigger_type: "job_completed",
      trigger_config: {},
      stop_on_reply: false,
      stop_when_booked: false,
      steps: [
        t("wait", { amount: 1, unit: "days" }),
        t("send_text", { body: `Hi {first_name}, thanks for choosing ${company || "{company}"}! If anything doesn't look right, just reply here and we'll make it right.` }),
        t("add_tag", { tag: "Past customer" }),
      ],
    },
  ];
}

/**
 * Reads a lead out of a Facebook Lead Ads lead (Graph API: field_data,
 * custom_disclaimer_responses). Facebook field names vary by form, so
 * common names are matched and everything else becomes the message.
 */
export function leadFromFacebook(fb = {}) {
  const fields = {};
  const extra = [];
  for (const f of fb.field_data || []) {
    const name = String(f?.name || "").toLowerCase().trim();
    const value = (Array.isArray(f?.values) ? f.values : [f?.values]).filter((v) => v !== undefined && v !== null && v !== "").join(", ");
    if (!name || !value) continue;
    fields[name] = value;
  }
  const take = (...names) => {
    for (const n of names) if (fields[n]) {
      const v = fields[n];
      delete fields[n];
      return v;
    }
    return "";
  };
  let first = take("first_name", "first name");
  let last = take("last_name", "last name");
  const full = take("full_name", "full name", "name");
  if (!first && !last && full) {
    const parts = full.trim().split(/\s+/);
    first = parts.shift() || "";
    last = parts.join(" ");
  }
  const lead = {
    first_name: first.slice(0, 80),
    last_name: last.slice(0, 80),
    email: take("email", "work_email", "email_address").toLowerCase().slice(0, 254),
    phone: take("phone_number", "phone", "mobile_phone", "work_phone_number").slice(0, 40),
    address_line1: take("street_address", "address", "street").slice(0, 200),
    city: take("city").slice(0, 80),
    state: take("state", "province").slice(0, 40),
    postal_code: take("zip_code", "zip", "post_code", "postal_code").slice(0, 20),
    services: [],
    sms_consent: false,
    message: "",
  };
  const service = take("service", "services", "what_service_do_you_need?", "what_services_are_you_interested_in?");
  if (service) lead.services = service.split(/\s*,\s*/).filter(Boolean).slice(0, 20);
  for (const [k, v] of Object.entries(fields)) {
    const label = k.replace(/_/g, " ").replace(/\?$/, "");
    if (/consent|agree|text me|sms|texts/.test(label) && /^(yes|true|1|i agree|agree)/i.test(v)) lead.sms_consent = true;
    extra.push(`${label.charAt(0).toUpperCase()}${label.slice(1)}: ${v}`);
  }
  for (const r of fb.custom_disclaimer_responses || []) {
    if (String(r?.is_checked) === "1" || r?.is_checked === true) lead.sms_consent = true;
  }
  lead.message = extra.join("\n").slice(0, 2000);
  return lead;
}

/** Reads a lead from a JSON post (website form, Zapier, Make, anything). */
export function leadFromWebhook(body = {}) {
  const b = body && typeof body === "object" ? body : {};
  const pick = (...names) => {
    for (const n of names) {
      const v = b[n];
      if (v !== undefined && v !== null && String(v).trim()) return String(v).trim();
    }
    return "";
  };
  let first = pick("first_name", "firstName", "first");
  let last = pick("last_name", "lastName", "last");
  const full = pick("name", "full_name", "fullName");
  if (!first && !last && full) {
    const parts = full.split(/\s+/);
    first = parts.shift() || "";
    last = parts.join(" ");
  }
  const rawServices = b.services ?? b.service;
  const services = (Array.isArray(rawServices) ? rawServices : String(rawServices || "").split(/\s*,\s*/))
    .map((s) => String(s).trim().slice(0, 80))
    .filter(Boolean)
    .slice(0, 20);
  const consent = b.sms_consent ?? b.smsConsent ?? b.text_consent;
  return {
    first_name: first.slice(0, 80),
    last_name: last.slice(0, 80),
    email: pick("email", "email_address").toLowerCase().slice(0, 254),
    phone: pick("phone", "phone_number", "mobile").slice(0, 40),
    address_line1: pick("address", "street", "address_line1", "street_address").slice(0, 200),
    city: pick("city").slice(0, 80),
    state: pick("state").slice(0, 40),
    postal_code: pick("zip", "postal_code", "zip_code").slice(0, 20),
    services,
    message: pick("message", "notes", "comments").slice(0, 2000),
    source: pick("source", "lead_source", "utm_source").slice(0, 40),
    sms_consent: consent === true || /^(true|yes|1|on)$/i.test(String(consent ?? "")),
  };
}

/** A lead needs a name and a way to reach them. */
export function leadProblem(lead) {
  if (!lead.first_name && !lead.last_name) return "A name is needed.";
  const digits = String(lead.phone || "").replace(/\D/g, "");
  const emailOk = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(lead.email || "");
  if (!emailOk && digits.length < 10) return "A phone number or email is needed.";
  return "";
}
