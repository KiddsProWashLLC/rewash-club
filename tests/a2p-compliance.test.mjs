import assert from "node:assert/strict";
import test from "node:test";
import {
  buildCampaignPayload,
  legalUrlsForSlug,
  safeCampaignDiagnostic,
  validateCampaignPayload,
} from "../supabase/functions/_shared/a2p-campaign.mjs";

const input = {
  brandSid: "BN_test",
  messagingServiceSid: "MG_test",
  company: "Kidd’s ProWash",
  slug: "kidds-prowash",
  settings: {
    opt_in_description:
      "Customers use a separate optional unchecked box. Consent is not a condition of purchase.",
    sample_messages: [
      "Kidd’s ProWash: Your visit is scheduled for [Date]. Reply STOP to opt out.",
      "Your technician is on the way. Reply STOP to opt out.",
    ],
    contact_email: "support@example.com",
  },
};

test("builds tenant-specific dedicated legal URL fields", () => {
  const payload = buildCampaignPayload(input);
  assert.equal(
    payload.privacyPolicyUrl,
    "https://rewashclub.com/legal/kidds-prowash/privacy",
  );
  assert.equal(
    payload.termsAndConditionsUrl,
    "https://rewashclub.com/legal/kidds-prowash/sms-terms",
  );
  assert.match(
    payload.useCaseOptInDescription,
    /legal\/kidds-prowash\/privacy/,
  );
  assert.match(
    payload.useCaseOptInDescription,
    /legal\/kidds-prowash\/sms-terms/,
  );
});

test("all sample messages identify the tenant", () => {
  const payload = buildCampaignPayload(input);
  assert.match(payload.useCaseSampleMessage1, /Kidd’s ProWash/);
  assert.match(payload.useCaseSampleMessage2, /Kidd’s ProWash/);
});

test("validation rejects missing dedicated legal fields", () => {
  const payload = buildCampaignPayload(input);
  delete payload.privacyPolicyUrl;
  assert.throws(
    () => validateCampaignPayload(payload, input.company),
    /privacyPolicyUrl/,
  );
});

test("safe diagnostics exclude message bodies and contact details", () => {
  const payload = buildCampaignPayload(input);
  const diagnostic = safeCampaignDiagnostic("org_test", payload);
  assert.equal(diagnostic.message_flow_present, true);
  assert.equal(diagnostic.sample_message_count, 2);
  assert.equal(
    JSON.stringify(diagnostic).includes("support@example.com"),
    false,
  );
  assert.equal(JSON.stringify(diagnostic).includes("technician"), false);
});

test("rejects invalid tenant slugs", () => {
  assert.throws(() => legalUrlsForSlug("../other"), /valid company slug/);
});
