import test from "node:test";
import assert from "node:assert/strict";
import {
  needsLegacyMainAccount,
  pickTwilioAccount,
  subaccountName,
  textingAccountLabel,
  webhookAccountKind,
} from "../supabase/functions/_shared/twilio-account-plan.mjs";

const MAIN = "AC" + "a".repeat(32);
const SUB = "AC" + "b".repeat(32);

test("companies with their own subaccount send from it", () => {
  assert.deepEqual(pickTwilioAccount({ account_sid: SUB }, MAIN), { mode: "subaccount", accountSid: SUB, paused: false });
});

test("legacy companies stay on the main account", () => {
  assert.deepEqual(pickTwilioAccount({ uses_main_account: true }, MAIN), { mode: "main", accountSid: MAIN, paused: false });
});

test("paused and closed companies are blocked, and closed never falls back to main", () => {
  assert.equal(pickTwilioAccount({ account_sid: SUB, texting_paused: true }, MAIN).paused, true);
  const closed = pickTwilioAccount({ account_sid: SUB, closed_at: "2026-12-10" }, MAIN);
  assert.equal(closed.mode, "closed");
  assert.equal(closed.paused, true);
  assert.notEqual(closed.accountSid, MAIN);
});

test("no row yet means not assigned", () => {
  assert.equal(pickTwilioAccount(null, MAIN).mode, "unassigned");
});

test("only companies with a live number or carrier registration stay on main", () => {
  assert.equal(needsLegacyMainAccount({ numbers: [] }), false);
  assert.equal(needsLegacyMainAccount({ numbers: [{ status: "released" }] }), false);
  assert.equal(needsLegacyMainAccount({ numbers: [{ status: "active" }] }), true);
  assert.equal(needsLegacyMainAccount({ numbers: [], registration: { provider_brand_sid: "BN1" } }), true);
  assert.equal(needsLegacyMainAccount({ numbers: [], registration: { provider_brand_sid: null } }), false);
});

test("webhooks are matched to the account that signed them", () => {
  assert.equal(webhookAccountKind("", MAIN), "main");
  assert.equal(webhookAccountKind(MAIN, MAIN), "main");
  assert.equal(webhookAccountKind(SUB, MAIN), "subaccount");
  assert.equal(webhookAccountKind("not-a-sid", MAIN), "unknown");
});

test("subaccount names fit Twilio's 64 character limit and carry the company id", () => {
  const name = subaccountName("A".repeat(200), "8f51f138-5620-4ed1-9f88-31f48e84edaf");
  assert.ok(name.length <= 64);
  assert.ok(name.endsWith("(8f51f138)"));
});

test("owner console labels", () => {
  assert.equal(textingAccountLabel(null).state, "none");
  assert.equal(textingAccountLabel({ uses_main_account: true }).state, "main");
  assert.equal(textingAccountLabel({ account_sid: SUB }, "active").state, "subaccount");
  assert.equal(textingAccountLabel({ account_sid: SUB }, "suspended").state, "twilio_suspended");
  assert.equal(textingAccountLabel({ account_sid: SUB, texting_paused: true }, "suspended").state, "paused");
  assert.equal(textingAccountLabel({ account_sid: SUB, closed_at: "x" }).state, "closed");
});
