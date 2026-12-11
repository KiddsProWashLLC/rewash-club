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
  return `${company}: Spring is here! Book your house wash this month and save 15%. Reply to schedule or visit our website. Reply STOP to opt out.`;
}

/** Does a carrier campaign already cover marketing texts? */
export function campaignCoversMarketing(categories) {
  const list = Array.isArray(categories) ? categories : [categories];
  return list.some((c) => ["MARKETING", "MIXED", "LOW_VOLUME"].includes(String(c || "").toUpperCase()));
}

/**
 * A second, marketing-only campaign for a company whose registration covers
 * service texts only (registered before marketing was added). It runs on its
 * own Messaging Service and number so the approved service campaign is never
 * touched. Twilio's standard Usa2p API (form fields).
 */
export function buildMarketingCampaignForm({ brandSid, company, slug, contact }) {
  const legal = legalUrlsForSlug(slug);
  const form = new URLSearchParams();
  form.set("BrandRegistrationSid", brandSid);
  form.set("UsAppToPersonUsecase", "MARKETING");
  form.set(
    "Description",
    `${company} sends occasional seasonal service reminders and promotional offers (for example, a discount on a house wash) to existing customers who separately opted in to marketing texts. Sent between 8 AM and 9 PM local time, up to 4 messages per month.`,
  );
  form.set(
    "MessageFlow",
    `Existing ${company} customers opt in to marketing texts by ticking a separate, optional, unchecked box ("Send me occasional deals and seasonal reminders by text") when approving an estimate, accepting a service agreement, or in their customer portal settings, or by replying Y to a one-time text invitation sent only to customers who already opted in to service texts. Consent is not a condition of purchase. Message frequency varies, up to 4 msgs/mo. Message and data rates may apply. Reply STOP to opt out or HELP for help. Privacy Policy: ${legal.privacyPolicyUrl}. SMS Terms: ${legal.termsAndConditionsUrl}. Public opt-in example: ${legal.optInEvidenceUrl}.`,
  );
  form.append("MessageSamples", marketingSample(company));
  form.append(
    "MessageSamples",
    `${company}: Hi [Name], it's been about a year since your last driveway cleaning. Reply to book this month and get 10% off. Reply STOP to opt out.`,
  );
  form.set("HasEmbeddedLinks", "true");
  form.set("HasEmbeddedPhone", "false");
  form.set("OptInMessage", `${company}: You're in! You'll get occasional deals and seasonal reminders. Up to 4 msgs/mo. Msg & data rates may apply. Reply HELP for help, STOP to opt out.`);
  form.set("OptOutMessage", `${company}: You have been unsubscribed from offers and will receive no more marketing texts. Reply START to subscribe again.`);
  form.set("HelpMessage", `${company}: For help, contact ${contact || "your service team"}. Reply STOP to opt out.`);
  for (const k of ["Y", "YES", "START"]) form.append("OptInKeywords", k);
  for (const k of ["STOP", "END", "CANCEL", "UNSUBSCRIBE", "QUIT"]) form.append("OptOutKeywords", k);
  for (const k of ["HELP", "INFO"]) form.append("HelpKeywords", k);
  return form;
}

function withSender(sample, company) {
  const text = String(sample || "").trim();
  if (!text) return "";
  return text.toLowerCase().includes(String(company).toLowerCase())
    ? text
    : `${company}: ${text}`;
}

function compliantFlow(
  flow,
  company,
  privacyPolicyUrl,
  termsAndConditionsUrl,
  optInEvidenceUrl,
) {
  const base =
    String(flow || "").trim() ||
    `Customers opt in using a separate, optional, unchecked SMS consent checkbox presented with the ${company} online service agreement. Customers can also tick a separate, optional, unchecked SMS box when approving a ${company} estimate online. Consent is not a condition of purchase.`;
  const requested = /asked to receive|requested message/i.test(base)
    ? ""
    : `Customers who ask ${company} for a quote may also give their mobile number to staff by phone or in person and ask to receive their estimate or invoice by text; staff record that request before anything is sent, and only that requested message is sent unless the customer opts in separately.`;
  const marketing = /marketing|promotional|offers/i.test(base)
    ? ""
    : `Marketing texts (occasional seasonal reminders and offers) go only to customers who separately opt in by ticking a separate, optional, unchecked marketing box on an estimate, agreement or their portal, or by replying Y to a one-time invitation.`;
  const disclosures = [
    requested,
    marketing,
    /message frequency/i.test(base) ? "" : "Message frequency varies.",
    /message and data rates may apply/i.test(base)
      ? ""
      : "Message and data rates may apply.",
    /reply stop/i.test(base) ? "" : "Reply STOP to opt out or HELP for help.",
    base.includes(privacyPolicyUrl)
      ? ""
      : `Privacy Policy: ${privacyPolicyUrl}.`,
    base.includes(termsAndConditionsUrl)
      ? ""
      : `SMS Terms: ${termsAndConditionsUrl}.`,
    base.includes(optInEvidenceUrl)
      ? ""
      : `Public opt-in example: ${optInEvidenceUrl}.`,
  ].filter(Boolean);
  return [base, ...disclosures].join(" ");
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
    `${company}: Hi [Name], here's your estimate: [Link] Reply STOP to opt out.`,
  ];
  // Every registration covers service texts AND marketing ("mixed"), so a
  // company can send text blasts as soon as it is approved. One sample is
  // always a promotional one so reviewers see the marketing use.
  const service = (
    settings?.sample_messages?.length ? settings.sample_messages : fallback
  )
    .map((sample) => withSender(sample, company))
    .filter(Boolean)
    .slice(0, 4);
  const samples = [...service, marketingSample(company)];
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
      settings?.opt_in_description,
      company,
      legal.privacyPolicyUrl,
      legal.termsAndConditionsUrl,
      legal.optInEvidenceUrl,
    ),
    hasEmbeddedLinks: true,
    hasEmbeddedPhone: true,
    embeddedUrlSample: `https://app.rewashclub.com/portal/${slug}`,
    directLending: false,
    ageGated: false,
    ...legal,
    optInMessageSample: `${company}: You’re subscribed to texts about your service and, if you chose, occasional offers. Message frequency varies. Message and data rates may apply. Reply HELP for help or STOP to opt out.`,
    optOutKeywords: ["STOP", "END", "CANCEL", "UNSUBSCRIBE", "QUIT"],
    optOutMessageSample: `${company}: You have been unsubscribed and will no longer receive text messages. Reply START to subscribe again.`,
    helpKeywords: ["HELP", "INFO"],
    helpMessageSample: `${company}: For help, contact ${settings?.contact_phone || settings?.contact_email || "your service team"}. Reply STOP to opt out.`,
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
