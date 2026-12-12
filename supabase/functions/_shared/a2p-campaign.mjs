const HTTPS_URL = /^https:\/\/[^\s]+$/i;

export function legalUrlsForSlug(slug) {
  const safeSlug = String(slug || "")
    .trim()
    .toLowerCase();
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(safeSlug)) {
    throw new Error("A valid company slug is required for carrier legal URLs.");
  }
  return {
    privacyPolicyUrl: `https://rewashclub.com/legal/${safeSlug}/privacy`,
    termsAndConditionsUrl: `https://rewashclub.com/legal/${safeSlug}/sms-terms`,
    optInEvidenceUrl: `https://rewashclub.com/legal/${safeSlug}/sms-opt-in`,
  };
}

/** Service texts plus marketing: Twilio files several categories as "mixed". */
export const MIXED_USE_CASES = ["ACCOUNT_NOTIFICATION", "CUSTOMER_CARE", "MARKETING"];

export function marketingSample(company) {
  return `${company}: Spring is here! Book your house wash this month and save 15%. Reply to this text to schedule. Reply STOP to opt out.`;
}

/** A second marketing example (seasonal reminder) so reviewers see both kinds. */
export function marketingReminderSample(company) {
  return `${company}: Hi [Name], it's been about a year since your last driveway cleaning. Reply to this text to book your visit. Reply STOP to opt out.`;
}

/** Does any sample show a phone number? HasEmbeddedPhone must match the samples. */
export function samplesHavePhone(samples) {
  return samples.some((s) => /\(?\+?\d[\d\s().-]{8,}\d/.test(String(s)));
}

/** Does a carrier campaign already cover marketing texts? */
export function campaignCoversMarketing(categories) {
  const list = Array.isArray(categories) ? categories : [categories];
  return list.some((c) => ["MARKETING", "MIXED", "LOW_VOLUME"].includes(String(c || "").toUpperCase()));
}

/**
 * A combined (service + marketing) campaign for a company whose approved
 * registration covers service texts only (registered before marketing was
 * added). It is filed on a new Messaging Service with no number, so the
 * approved service campaign keeps working during review. Once carriers
 * approve it, the company's one number moves over to it: service texts and
 * deals then share that number, like every newer company. Twilio's standard
 * Usa2p API (form fields), use case MIXED.
 */
export function buildMixedCampaignForm({ brandSid, company, slug, settings }) {
  const payload = buildCampaignPayload({ brandSid, messagingServiceSid: "pending", company, slug, settings });
  const form = new URLSearchParams();
  form.set("BrandRegistrationSid", brandSid);
  form.set("UsAppToPersonUsecase", "MIXED");
  // Required for every new Usa2p campaign since June 30, 2026; carriers open
  // these to check the pages exist (the links in MessageFlow don't count).
  form.set("PrivacyPolicyUrl", payload.privacyPolicyUrl);
  form.set("TermsAndConditionsUrl", payload.termsAndConditionsUrl);
  form.set("Description", payload.useCaseDescription);
  form.set("MessageFlow", payload.useCaseOptInDescription);
  for (const key of Object.keys(payload).filter((k) => k.startsWith("useCaseSampleMessage")).slice(0, 5))
    form.append("MessageSamples", payload[key]);
  const samples = form.getAll("MessageSamples");
  form.set("HasEmbeddedLinks", samples.some((s) => /https?:\/\//i.test(s)) ? "true" : "false");
  form.set("HasEmbeddedPhone", payload.hasEmbeddedPhone ? "true" : "false");
  form.set("AgeGated", "false");
  form.set("DirectLending", "false");
  form.set("OptInMessage", payload.optInMessageSample);
  form.set("OptOutMessage", payload.optOutMessageSample);
  form.set("HelpMessage", payload.helpMessageSample);
  for (const k of ["Y", "YES", "START"]) form.append("OptInKeywords", k);
  for (const k of payload.optOutKeywords) form.append("OptOutKeywords", k);
  for (const k of payload.helpKeywords) form.append("HelpKeywords", k);
  return form;
}

function withSender(sample, company) {
  const text = String(sample || "").trim();
  if (!text) return "";
  return text.toLowerCase().includes(String(company).toLowerCase())
    ? text
    : `${company}: ${text}`;
}

/** What staff say, word for word, before texting an estimate or invoice someone asked for by phone or in person. */
export function verbalScript(company) {
  return `Can ${company} text your estimate or invoice to this number? You'll get one text with a link. Message and data rates may apply. Reply STOP to opt out or HELP for help. Is that okay?`;
}

/** The marketing box wording, word for word as customers see it. */
export function marketingCheckboxText(company) {
  return `Optional: text me occasional deals and seasonal reminders from ${company}. Up to 4 msgs/mo. Message and data rates may apply. Reply STOP to opt out. Consent is not a condition of purchase.`;
}

/** The service-text box on the online agreement and estimate, word for word. */
export function serviceCheckboxText(company) {
  return `I agree to receive service-related text messages from ${company}, including appointment reminders, scheduling changes, technician arrival notices, work-status updates, report links, and support replies. Message frequency varies. Message and data rates may apply. Reply STOP to opt out or HELP for help. Consent is not a condition of purchase.`;
}

/** The quote request form's text box, word for word (app/quote/[slug]/page.tsx). */
export const QUOTE_BOX = "Optional: text me about my quote and this work at the number above (quote, scheduling, on my way, job done). Message frequency varies. Message and data rates may apply. Reply STOP to opt out, HELP for help. Not required to get a quote.";

/** The one-time "Reply Y" invitation (same words as _shared/marketing.mjs). */
function marketingInvite(company) {
  return `${company}: Want occasional deals and seasonal reminders by text? Reply Y to join. Up to 4 msgs/mo. Msg & data rates may apply. Reply STOP to opt out.`;
}

/**
 * The message flow carriers read. Always built from how the app actually
 * collects consent (not from older saved text): every way in, the exact box
 * wording, the spoken script word for word, separate marketing consent,
 * the standard disclosures and the three public links.
 */
function compliantFlow(company, privacyPolicyUrl, termsAndConditionsUrl, optInEvidenceUrl) {
  const full = flowParts(company, privacyPolicyUrl, termsAndConditionsUrl, optInEvidenceUrl, true);
  // Twilio caps MessageFlow at 2048 characters; a very long company name
  // drops the quoted invite (it is on the public opt-in page) to fit.
  return full.length <= 2048 ? full : flowParts(company, privacyPolicyUrl, termsAndConditionsUrl, optInEvidenceUrl, false);
}

function flowParts(company, privacyPolicyUrl, termsAndConditionsUrl, optInEvidenceUrl, quoteInvite) {
  return [
    `How customers opt in to ${company} texts. Every box is separate, optional and unchecked by default; consent is never a condition of purchase.`,
    `1) Online service agreement or estimate approval, box: "${serviceCheckboxText(company)}"`,
    `2) Online quote request form, box: "${QUOTE_BOX}"`,
    `3) Phone or in person, only for an estimate or invoice the customer asks for: staff read this script word for word: "${verbalScript(company)}" Staff send only after a yes and record it (date, time, staff) first. Only that one text is sent.`,
    `4) Marketing (deals, seasonal reminders) needs its own consent: a separate box on the agreement, estimate or portal: "${marketingCheckboxText(company)}" or replying Y to a one-time invite sent only to service-text subscribers${quoteInvite ? `: "${marketingInvite(company)}"` : "."} Never taken verbally.`,
    `Opt-in examples: ${optInEvidenceUrl} Privacy: ${privacyPolicyUrl} Terms: ${termsAndConditionsUrl}`,
  ].join(" ");
}

export function buildCampaignPayload({
  brandSid,
  messagingServiceSid,
  company,
  slug,
  settings,
}) {
  const legal = legalUrlsForSlug(slug);
  const fallback = [
    `${company}: Your service visit is scheduled for [Date] at [Time]. Reply STOP to opt out.`,
    `${company}: Your technician is on the way and should arrive around [Time]. Reply STOP to opt out.`,
    `${company}: Hi [Name], here's the estimate you asked for: https://app.rewashclub.com/estimate?token=[token] Reply STOP to opt out.`,
  ];
  // Every registration covers service texts AND marketing ("mixed"), so a
  // company can send text blasts as soon as it is approved. One sample is
  // always a promotional one so reviewers see the marketing use.
  const service = (
    settings?.sample_messages?.length ? settings.sample_messages : fallback
  )
    .map((sample) => withSender(sample, company))
    .filter(Boolean)
    .slice(0, 3);
  // Placeholder links ("[Link]") read as hidden URLs to reviewers: show the
  // real link shape instead.
  const withLinks = service.map((s) => s.replace(/\[(?:Link|URL|link|url)\]/g, `https://app.rewashclub.com/portal/${slug}`));
  const samples = [...withLinks, marketingSample(company), marketingReminderSample(company)];
  const payload = {
    a2pBrandRegistrationSid: brandSid,
    messagingServiceSid,
    useCaseCategories: MIXED_USE_CASES,
    useCaseDescription: `${company} sends opted-in customers appointment reminders, scheduling changes, technician arrival notifications, work-status updates, service-report links, links to estimates and invoices the customer requested, and replies to customer support requests. Customers who separately opt in to marketing (by replying Y to a one-time invitation, or by ticking a separate, optional, unchecked marketing box) also receive occasional seasonal reminders and promotional offers from ${company}, sent between 8 AM and 9 PM.`,
    ...Object.fromEntries(
      samples.map((sample, index) => [
        `useCaseSampleMessage${index + 1}`,
        sample,
      ]),
    ),
    useCaseOptInTypes: ["WEB_FORM", "VERBAL"],
    useCaseOptInDescription: compliantFlow(
      company,
      legal.privacyPolicyUrl,
      legal.termsAndConditionsUrl,
      legal.optInEvidenceUrl,
    ),
    hasEmbeddedLinks: samples.some((s) => /https?:\/\//i.test(s)),
    hasEmbeddedPhone: samplesHavePhone(samples),
    embeddedUrlSample: `https://app.rewashclub.com/portal/${slug}`,
    directLending: false,
    ageGated: false,
    ...legal,
    optInMessageSample: `${company}: You’re subscribed to texts about your service and, if you chose, occasional offers. Message frequency varies. Message and data rates may apply. Reply HELP for help or STOP to opt out.`,
    optOutKeywords: ["STOP", "END", "CANCEL", "UNSUBSCRIBE", "QUIT"],
    optOutMessageSample: `${company}: You have been unsubscribed and will no longer receive text messages. Reply START to subscribe again.`,
    helpKeywords: ["HELP", "INFO"],
    helpMessageSample: `${company}: For help, reply to this text${settings?.contact_phone ? ` or call ${settings.contact_phone}` : settings?.contact_email ? ` or email ${settings.contact_email}` : ""}. Message frequency varies. Message and data rates may apply. Reply STOP to opt out.`,
  };
  validateCampaignPayload(payload, company);
  return payload;
}

export function validateCampaignPayload(payload, company) {
  const required = [
    "a2pBrandRegistrationSid",
    "messagingServiceSid",
    "useCaseDescription",
    "useCaseOptInDescription",
    "privacyPolicyUrl",
    "termsAndConditionsUrl",
    "optInEvidenceUrl",
    "useCaseSampleMessage1",
    "useCaseSampleMessage2",
  ];
  const missing = required.filter((key) => !payload[key]);
  if (missing.length)
    throw new Error(`Campaign submission is missing: ${missing.join(", ")}.`);
  for (const key of [
    "privacyPolicyUrl",
    "termsAndConditionsUrl",
    "optInEvidenceUrl",
  ]) {
    if (!HTTPS_URL.test(payload[key]))
      throw new Error(`${key} must be a public HTTPS URL.`);
  }
  if (
    !payload.useCaseOptInDescription.includes(payload.privacyPolicyUrl) ||
    !payload.useCaseOptInDescription.includes(payload.termsAndConditionsUrl) ||
    !payload.useCaseOptInDescription.includes(payload.optInEvidenceUrl)
  ) {
    throw new Error(
      "The opt-in flow must contain direct privacy, SMS terms, and public opt-in evidence links.",
    );
  }
  for (let index = 1; index <= 5; index += 1) {
    const sample = payload[`useCaseSampleMessage${index}`];
    if (
      sample &&
      !sample.toLowerCase().includes(String(company).toLowerCase())
    ) {
      throw new Error(`Sample message ${index} must identify ${company}.`);
    }
  }
}

export function websiteContainsLegalLinks(
  html,
  privacyPolicyUrl,
  termsAndConditionsUrl,
) {
  const source = String(html || "")
    .replaceAll("&amp;", "&")
    .toLowerCase();
  return (
    source.includes(String(privacyPolicyUrl).toLowerCase()) &&
    source.includes(String(termsAndConditionsUrl).toLowerCase())
  );
}

export function safeCampaignDiagnostic(organizationId, payload) {
  return {
    organization_id: organizationId,
    brand_identifier: payload.a2pBrandRegistrationSid,
    messaging_service_identifier: payload.messagingServiceSid,
    message_flow_present: Boolean(payload.useCaseOptInDescription),
    privacy_policy_url: payload.privacyPolicyUrl,
    terms_and_conditions_url: payload.termsAndConditionsUrl,
    opt_in_evidence_url: payload.optInEvidenceUrl,
    use_cases: payload.useCaseCategories,
    sample_message_count: Object.keys(payload).filter((key) =>
      /^useCaseSampleMessage\d+$/.test(key),
    ).length,
  };
}
