// Pure rules for which Twilio account a company texts from. Kept free of
// Deno/Supabase so tests/twilio-subaccounts.test.mjs can run them in Node.
//
// Every company gets its own Twilio subaccount the first time it sets up
// texting. Companies that already had a number on the main account before
// subaccounts existed (Kidds ProWash) stay on the main account until they
// are moved on purpose, because moving a number wipes its carrier (A2P)
// approval.

/**
 * @param {null | { account_sid?: string | null, uses_main_account?: boolean, texting_paused?: boolean, closed_at?: string | null }} row
 * @param {string} mainSid
 */
export function pickTwilioAccount(row, mainSid) {
  if (!row) return { mode: "unassigned", accountSid: mainSid, paused: false };
  if (row.closed_at) return { mode: "closed", accountSid: "", paused: true };
  if (row.uses_main_account)
    return { mode: "main", accountSid: mainSid, paused: Boolean(row.texting_paused) };
  if (row.account_sid)
    return { mode: "subaccount", accountSid: row.account_sid, paused: Boolean(row.texting_paused) };
  return { mode: "unassigned", accountSid: mainSid, paused: Boolean(row.texting_paused) };
}

/**
 * A company that already has a live number or carrier registration on the
 * main account must stay there; anything else gets a fresh subaccount.
 * @param {{ numbers: Array<{ status?: string }>, registration?: null | { provider_brand_sid?: string | null, provider_campaign_sid?: string | null, provider_customer_profile_sid?: string | null } }} existing
 */
export function needsLegacyMainAccount(existing) {
  const liveNumber = (existing.numbers || []).some(
    (n) => n && n.status !== "released",
  );
  const r = existing.registration;
  const registered = Boolean(
    r && (r.provider_brand_sid || r.provider_campaign_sid || r.provider_customer_profile_sid),
  );
  return liveNumber || registered;
}

/**
 * Which account signed a Twilio webhook. Twilio signs with the auth token of
 * the account the number lives in, and sends that account's SID as AccountSid.
 * @returns {"main" | "subaccount" | "unknown"}
 */
export function webhookAccountKind(accountSid, mainSid) {
  const sid = String(accountSid || "");
  if (!sid || sid === mainSid) return "main";
  if (/^AC[0-9a-f]{32}$/i.test(sid)) return "subaccount";
  return "unknown";
}

/** Twilio's FriendlyName for a company subaccount (max 64 chars). */
export function subaccountName(companyName, organizationId) {
  const name = String(companyName || "Company").replace(/\s+/g, " ").trim();
  return `ReWash - ${name}`.slice(0, 52) + ` (${String(organizationId).slice(0, 8)})`;
}

/** Owner-console label for a company's texting account. */
export function textingAccountLabel(row, twilioStatus) {
  const pick = pickTwilioAccount(row, "main");
  if (pick.mode === "closed") return { state: "closed", label: "Closed" };
  if (pick.mode === "unassigned") return { state: "none", label: "Not set up" };
  if (twilioStatus === "suspended" && !pick.paused)
    return { state: "twilio_suspended", label: "Suspended by Twilio" };
  if (twilioStatus === "closed") return { state: "closed", label: "Closed at Twilio" };
  if (pick.paused) return { state: "paused", label: "Paused" };
  return pick.mode === "main"
    ? { state: "main", label: "Main account" }
    : { state: "subaccount", label: "Own subaccount" };
}
