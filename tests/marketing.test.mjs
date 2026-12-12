import test from "node:test";
import assert from "node:assert/strict";
import {
  compliantSms,
  emailEligibility,
  estimateSend,
  findShortener,
  inSendingWindow,
  marketingRoute,
  messageProblems,
  nextRun,
  optInRequestEligibility,
  optInStillOpen,
  personalize,
  readKeyword,
  smsEligibility,
  smsSegments,
  buildMarketingEmail,
} from "../supabase/functions/_shared/marketing.mjs";
import { buildCampaignPayload, buildMixedCampaignForm, campaignCoversMarketing } from "../supabase/functions/_shared/a2p-campaign.mjs";

test("every text starts with the company and ends with Reply STOP", () => {
  assert.equal(compliantSms("Spring special: 15% off", "Kidds ProWash"), "Kidds ProWash: Spring special: 15% off. Reply STOP to opt out.");
  assert.equal(compliantSms("Book: https://kidds.com/spring", "Kidds"), "Kidds: Book: https://kidds.com/spring Reply STOP to opt out.");
  assert.equal(compliantSms("Kidds ProWash: Save 15%! Reply STOP to opt out.", "Kidds ProWash"), "Kidds ProWash: Save 15%! Reply STOP to opt out.");
});

test("personalizes names and falls back to 'there'", () => {
  assert.equal(personalize("Hi {first_name}!", { first_name: "Sam" }), "Hi Sam!");
  assert.equal(personalize("Hi {first_name}!", {}), "Hi there!");
});

test("blocks public link shorteners but allows the company's own site", () => {
  assert.equal(findShortener("Book: https://bit.ly/abc"), "bit.ly");
  assert.equal(findShortener("Book at tinyurl.com/x now"), "tinyurl.com");
  assert.equal(findShortener("Book: https://kiddsprowash.com/spring"), "");
  assert.ok(messageProblems({ channel: "sms", smsBody: "see bit.ly/x" }).some((p) => p.includes("bit.ly")));
  assert.deepEqual(messageProblems({ channel: "sms", smsBody: "Hello" }), []);
  assert.equal(messageProblems({ channel: "email", emailSubject: "", emailBody: "x" }).length, 1);
});

test("counts SMS segments like Twilio bills them", () => {
  assert.equal(smsSegments("a".repeat(160)), 1);
  assert.equal(smsSegments("a".repeat(161)), 2);
  assert.equal(smsSegments("Spring ☀️ deal"), 1);
  assert.equal(smsSegments("☀".repeat(71)), 2);
  assert.deepEqual(estimateSend(100, "a".repeat(200)), { count: 100, segments: 2, cost: 2.6 });
});

test("texts only go out between 8 AM and 9 PM in the company's time zone", () => {
  // 13:00 UTC is 8 AM Eastern (EST, January).
  assert.equal(inSendingWindow(new Date("2027-01-15T13:00:00Z"), "America/New_York"), true);
  assert.equal(inSendingWindow(new Date("2027-01-15T12:59:00Z"), "America/New_York"), false);
  // 02:00 UTC is 9 PM Eastern.
  assert.equal(inSendingWindow(new Date("2027-01-16T02:00:00Z"), "America/New_York"), false);
  assert.equal(inSendingWindow(new Date("2027-01-16T01:59:00Z"), "America/New_York"), true);
  // Pacific is 3 hours later.
  assert.equal(inSendingWindow(new Date("2027-01-15T14:00:00Z"), "America/Los_Angeles"), false);
});

test("marketing texts need marketing consent; STOP always wins", () => {
  const phone = "6785551234";
  assert.equal(smsEligibility(null, phone).ok, false);
  assert.equal(smsEligibility({ sms_consent_status: "opted_in" }, phone).reason, "not_opted_in");
  assert.equal(smsEligibility({ marketing_sms_status: "opted_in" }, phone).ok, true);
  assert.equal(smsEligibility({ marketing_sms_status: "opted_in", sms_consent_status: "opted_out" }, phone).reason, "replied_stop");
  assert.equal(smsEligibility({ marketing_sms_status: "pending" }, phone).reason, "waiting_for_reply");
  assert.equal(smsEligibility({ marketing_sms_status: "opted_in" }, "").reason, "no_mobile");
});

test("email is opt-in only and unsubscribe sticks", () => {
  // Existing customers get deal emails until they unsubscribe.
  assert.equal(emailEligibility(null, "a@b.co").ok, true);
  assert.equal(emailEligibility({ marketing_email_status: "not_subscribed" }, "a@b.co").ok, true);
  assert.equal(emailEligibility(null, "").reason, "no_email");
  assert.equal(emailEligibility({ marketing_email_status: "subscribed" }, "a@b.co").ok, true);
  assert.equal(emailEligibility({ marketing_email_status: "unsubscribed" }, "a@b.co").ok, false);
  assert.equal(emailEligibility({ marketing_email_status: "subscribed" }, "nope").ok, false);
});

test("the Reply Y invitation goes once, only to people who get texts", () => {
  assert.equal(optInRequestEligibility({ sms_consent_status: "opted_in" }, "6785551234").ok, true);
  assert.equal(optInRequestEligibility({ sms_consent_status: "unknown" }, "6785551234").ok, false);
  assert.equal(optInRequestEligibility({ sms_consent_status: "opted_in", marketing_sms_status: "pending" }, "6785551234").ok, false);
  const now = new Date("2027-03-01T12:00:00Z");
  assert.equal(optInStillOpen({ marketing_sms_status: "pending", marketing_sms_requested_at: "2027-02-20T12:00:00Z" }, now), true);
  assert.equal(optInStillOpen({ marketing_sms_status: "pending", marketing_sms_requested_at: "2026-12-01T12:00:00Z" }, now), false);
});

test("reads STOP, START, Y and HELP replies", () => {
  assert.equal(readKeyword(" stop "), "stop");
  assert.equal(readKeyword("Unsubscribe"), "stop");
  assert.equal(readKeyword("y"), "yes");
  assert.equal(readKeyword("Yes!"), "yes");
  assert.equal(readKeyword("START"), "start");
  assert.equal(readKeyword("help"), "help");
  assert.equal(readKeyword("yes please come tuesday"), "");
});

test("blasts are blocked until carriers approve marketing", () => {
  const live = { outbound_enabled: true, status: "active", messaging_service_sid: "MG1" };
  assert.deepEqual(marketingRoute({ marketing_included: true }, live), { route: "main", serviceSid: "MG1", reason: "" });
  assert.equal(marketingRoute({ marketing_included: false }, live).reason, "marketing_not_registered");
  assert.equal(marketingRoute({ marketing_campaign_status: "in_review" }, live).reason, "marketing_in_review");
  // Approved but the number hasn't moved over yet: still no blasts, and
  // never from a second number.
  assert.equal(marketingRoute({ marketing_campaign_status: "approved", marketing_messaging_service_sid: "MG2" }, live).reason, "ready_to_switch");
  assert.equal(marketingRoute({ marketing_campaign_status: "approved", marketing_messaging_service_sid: "MG2" }, live).route, "none");
  assert.equal(marketingRoute({ marketing_included: true }, { status: "pending" }).reason, "waiting_for_approval");
  assert.equal(marketingRoute(null, null).reason, "texting_not_live");
});

test("new registrations cover service texts and marketing", () => {
  const payload = buildCampaignPayload({
    brandSid: "BN1",
    messagingServiceSid: "MG1",
    company: "Salty Softwash",
    slug: "salty-softwash",
    settings: {},
  });
  assert.ok(campaignCoversMarketing(payload.useCaseCategories));
  assert.ok(payload.useCaseCategories.includes("CUSTOMER_CARE"));
  assert.match(payload.useCaseOptInDescription, /needs its own consent/);
  // Every way in is quoted word for word, and the flow fits Twilio's limit.
  assert.match(payload.useCaseOptInDescription, /box: "I agree to receive service-related text messages from Salty Softwash/);
  assert.match(payload.useCaseOptInDescription, /Online quote request form, box: "Optional: text me about my quote/);
  assert.match(payload.useCaseOptInDescription, /"Optional: text me occasional deals and seasonal reminders from Salty Softwash\. Up to 4 msgs\/mo\./);
  assert.ok(payload.useCaseOptInDescription.length <= 2048);
  const samples = Object.keys(payload).filter((k) => k.startsWith("useCaseSampleMessage")).map((k) => payload[k]);
  assert.ok(samples.some((s) => /save 15%/.test(s)));
  assert.ok(samples.every((s) => s.startsWith("Salty Softwash")));
});

test("a combined campaign for older service-only registrations", () => {
  const form = buildMixedCampaignForm({ brandSid: "BN1", company: "Kidds ProWash", slug: "kidds-prowash", settings: { contact_phone: "+16785551234" } });
  assert.equal(form.get("UsAppToPersonUsecase"), "MIXED");
  // Carriers want the spoken consent script word for word in the message flow.
  assert.match(form.get("MessageFlow"), /word for word: "Can Kidds ProWash text your estimate or invoice to this number\?/);
  assert.match(form.get("MessageFlow"), /Reply STOP to opt out or HELP for help\. Is that okay\?"/);
  assert.ok(form.get("MessageFlow").length <= 2048, `message flow is ${form.get("MessageFlow").length} characters`);
  assert.equal(form.get("PrivacyPolicyUrl"), "https://rewashclub.com/legal/kidds-prowash/privacy");
  assert.equal(form.get("TermsAndConditionsUrl"), "https://rewashclub.com/legal/kidds-prowash/sms-terms");
  const samples = form.getAll("MessageSamples");
  assert.ok(samples.length >= 2 && samples.length <= 5);
  assert.ok(samples.some((s) => /save 15%/.test(s)));
  assert.ok(samples.some((s) => /scheduled|on the way|estimate/.test(s)));
  assert.match(form.get("HelpMessage"), /\+16785551234/);
  // Flags must match the samples: a real link is shown, no phone number is.
  assert.equal(samples.length, 5);
  assert.equal(samples.filter((s) => /save 15%|stop by|last .* cleaning/.test(s)).length, 2);
  assert.ok(samples.every((s) => !/\[Link\]/.test(s)));
  assert.equal(form.get("HasEmbeddedLinks"), "true");
  assert.ok(samples.some((s) => /https:\/\/app\.rewashclub\.com\//.test(s)));
  assert.equal(form.get("HasEmbeddedPhone"), "false");
  assert.equal(form.get("AgeGated"), "false");
  assert.equal(form.get("DirectLending"), "false");
  // A long company name still fits.
  const long = buildMixedCampaignForm({ brandSid: "BN1", company: "Kidd's ProWash Exterior Cleaning and Pressure Washing Services LLC", slug: "kidds-prowash", settings: {} });
  assert.ok(long.get("MessageFlow").length <= 2048);
  assert.match(long.get("HelpMessage"), /reply to this text/);
  assert.match(form.get("MessageFlow"), /legal\/kidds-prowash\/sms-opt-in/);
  assert.equal(campaignCoversMarketing(["ACCOUNT_NOTIFICATION", "CUSTOMER_CARE"]), false);
  assert.equal(campaignCoversMarketing("MIXED"), true);
});

test("marketing email carries unsubscribe, terms and the address", () => {
  const email = buildMarketingEmail({
    company: "Kidds ProWash",
    address: "1 Main St, Atlanta, GA",
    subject: "Spring",
    body: "Hi <b>Sam</b>\n\nVisit https://kiddsprowash.com",
    unsubscribeUrl: "https://app.rewashclub.com/unsubscribe?t=abc",
    termsUrl: "https://rewashclub.com/legal/kidds-prowash/sms-terms",
  });
  assert.match(email.html, /Unsubscribe/);
  assert.match(email.html, /1 Main St, Atlanta, GA/);
  assert.match(email.html, /&lt;b&gt;Sam/);
  assert.match(email.html, /href="https:\/\/kiddsprowash.com"/);
  assert.match(email.text, /Unsubscribe: https:\/\/app.rewashclub.com\/unsubscribe\?t=abc/);
});

test("repeating campaigns book the next run", () => {
  assert.equal(nextRun("2027-03-15T14:00:00.000Z", "yearly"), "2028-03-15T14:00:00.000Z");
  assert.equal(nextRun("2027-03-15T14:00:00.000Z", "monthly"), "2027-04-15T14:00:00.000Z");
  assert.equal(nextRun("2027-03-15T14:00:00.000Z", "none"), null);
  // Same clock time across daylight saving (10 AM Eastern stays 10 AM).
  assert.equal(nextRun("2027-10-15T14:00:00.000Z", "monthly", "America/New_York"), "2027-11-15T15:00:00.000Z");
  // The 31st moves to the end of a shorter month.
  assert.equal(nextRun("2027-01-31T15:00:00.000Z", "monthly", "America/New_York"), "2027-02-28T15:00:00.000Z");
});
