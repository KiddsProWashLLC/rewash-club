import { test } from "node:test";
import assert from "node:assert/strict";
import { TEXT_ADDON, addonAccess, addonLabel, canSendTexts, periodKey, storedAddonStatus, textsLeft } from "../supabase/functions/_shared/text-addon.mjs";

const now = new Date("2026-12-15T12:00:00Z");
const month = periodKey(now);

test("text blasts are locked without the paid add-on", () => {
  assert.equal(addonAccess(null).ok, false);
  assert.equal(addonAccess({ status: "canceled" }).reason, "canceled");
  assert.equal(addonAccess({ status: "unpaid" }).ok, false);
  assert.equal(addonAccess({ status: "active" }).ok, true);
  assert.equal(addonAccess({ status: "past_due" }).ok, true);
  assert.equal(addonAccess({ status: "comped" }).ok, true);
  assert.match(addonLabel("addon_needed"), /\$29\/month/);
});

test("a comped CRM (Kidds) sends without limit", () => {
  const access = addonAccess(null, true);
  assert.equal(access.ok, true);
  assert.equal(access.unlimited, true);
  assert.equal(canSendTexts(null, true, 1_000_000, now).ok, true);
  assert.equal(textsLeft(null, true, now).left, null);
});

test("monthly texts first, then packs, reset each month", () => {
  const row = { status: "active", monthly_allowance: 1000, period: month, used_this_period: 900, credits: 500 };
  const left = textsLeft(row, false, now);
  assert.equal(left.included_left, 100);
  assert.equal(left.left, 600);
  assert.equal(canSendTexts(row, false, 600, now).ok, true);
  const short = canSendTexts(row, false, 601, now);
  assert.equal(short.ok, false);
  assert.equal(short.reason, "out_of_texts");
  assert.match(addonLabel("out_of_texts", short), /601 texts and you have 600 left/);
  // A new month: the used count no longer applies.
  assert.equal(textsLeft({ ...row, period: "2026-11" }, false, now).included_left, 1000);
});

test("pack texts can't be used once the add-on ends", () => {
  const row = { status: "canceled", monthly_allowance: 1000, period: month, used_this_period: 0, credits: 2000 };
  assert.equal(textsLeft(row, false, now).left, 0);
  assert.equal(canSendTexts(row, false, 1, now).reason, "addon_needed");
});

test("Stripe statuses map to what we store", () => {
  assert.equal(storedAddonStatus("trialing"), "active");
  assert.equal(storedAddonStatus("incomplete"), "none");
  assert.equal(storedAddonStatus("incomplete_expired"), "canceled");
  assert.equal(TEXT_ADDON.monthlyTexts, 1000);
});
