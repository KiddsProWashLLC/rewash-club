import assert from "node:assert/strict";
import test from "node:test";
import {
  buildCampaignPayload,
  legalUrlsForSlug,
  safeCampaignDiagnostic,
  validateCampaignPayload,
  websiteContainsLegalLinks,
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
  assert.equal(
    payload.optInEvidenceUrl,
    "https://rewashclub.com/legal/kidds-prowash/sms-opt-in",
  );
  assert.match(
    payload.useCaseOptInDescription,
    /legal\/kidds-prowash\/privacy/,
  );
  assert.match(
    payload.useCaseOptInDescription,
    /legal\/kidds-prowash\/sms-terms/,
  );
  assert.match(
    payload.useCaseOptInDescription,
    /legal\/kidds-prowash\/sms-opt-in/,
  );
});

test("another tenant receives its own legal and evidence URLs", () => {
  const payload = buildCampaignPayload({
    ...input,
    company: "Salty Softwash",
    slug: "salty-softwash",
    settings: { ...input.settings, sample_messages: [] },
  });
  assert.equal(
    payload.privacyPolicyUrl,
    "https://rewashclub.com/legal/salty-softwash/privacy",
  );
  assert.equal(
    payload.termsAndConditionsUrl,
    "https://rewashclub.com/legal/salty-softwash/sms-terms",
  );
  assert.equal(
    payload.optInEvidenceUrl,
    "https://rewashclub.com/legal/salty-softwash/sms-opt-in",
  );
  assert.doesNotMatch(JSON.stringify(payload), /kidds-prowash/);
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
  assert.equal(diagnostic.sample_message_count, 4);
  assert.equal(
    JSON.stringify(diagnostic).includes("support@example.com"),
    false,
  );
  assert.equal(JSON.stringify(diagnostic).includes("technician"), false);
});

test("rejects invalid tenant slugs", () => {
  assert.throws(() => legalUrlsForSlug("../other"), /valid company slug/);
});

test("public compliance routes do not contain authentication guards", async () => {
  const { readFile } = await import("node:fs/promises");
  for (const route of ["privacy", "sms-terms", "sms-opt-in"]) {
    const source = await readFile(
      new URL(`../app/legal/[slug]/${route}/page.tsx`, import.meta.url),
      "utf8",
    );
    assert.doesNotMatch(source, /getSession|getUser|redirect\(|auth\./);
  }
});

test("business website must link to the same submitted legal pages", () => {
  const legal = legalUrlsForSlug("kidds-prowash");
  assert.equal(
    websiteContainsLegalLinks(
      `<a href="${legal.privacyPolicyUrl}">Privacy</a><a href="${legal.termsAndConditionsUrl}">SMS Terms</a>`,
      legal.privacyPolicyUrl,
      legal.termsAndConditionsUrl,
    ),
    true,
  );
  assert.equal(
    websiteContainsLegalLinks(
      '<a href="#">Privacy Policy</a><a href="#">Terms of Service</a>',
      legal.privacyPolicyUrl,
      legal.termsAndConditionsUrl,
    ),
    false,
  );
});
