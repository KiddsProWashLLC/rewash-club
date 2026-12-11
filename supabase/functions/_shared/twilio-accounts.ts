// One Twilio subaccount per company.
//
// Why: Twilio suspends at the account level. With every company on one
// account, one company's spam complaints could stop texting for all of them.
// Each company now gets its own subaccount (Twilio's recommended ISV setup):
// its number, Messaging Service and carrier (A2P) brand/campaign all live
// there, and Twilio can suspend it without touching anyone else.
//
// Secrets: we never store a subaccount's auth token. The table
// organization_twilio_accounts holds only the subaccount SID, is closed to
// browsers (RLS on, no grants), and the token is fetched from Twilio with the
// main account's credentials when needed, then cached in memory briefly.
import {
  type adminClient,
  mainTwilioCreds,
  type TwilioCreds,
  twilioRequest,
} from "./messaging.ts";
import {
  needsLegacyMainAccount,
  pickTwilioAccount,
  subaccountName,
  type TwilioAccountPick,
  type TwilioAccountRow,
} from "./twilio-account-plan.mjs";

type Admin = ReturnType<typeof adminClient>;
export type OrgTwilio = TwilioAccountPick & { creds: TwilioCreds };

const ROW_COLUMNS =
  "organization_id,account_sid,uses_main_account,texting_paused,paused_reason,paused_at,closed_at,created_at";
const TOKEN_TTL_MS = 5 * 60_000;
const tokenCache = new Map<string, { token: string; status: string; at: number }>();

/** True when the database error means the subaccount SQL hasn't been run yet. */
const tableMissing = (error: any) =>
  Boolean(error) &&
  (error.code === "42P01" ||
    error.code === "PGRST205" ||
    /organization_twilio_accounts/.test(String(error.message || "")));

export async function readTwilioAccountRow(admin: Admin, organizationId: string) {
  const { data, error } = await admin
    .from("organization_twilio_accounts")
    .select(ROW_COLUMNS)
    .eq("organization_id", organizationId)
    .maybeSingle();
  if (error) {
    if (tableMissing(error)) return { row: null, missingTable: true };
    throw error;
  }
  return { row: data as TwilioAccountRow & Record<string, any>, missingTable: false };
}

/** Live details of a subaccount, read with the main account's credentials. */
export async function fetchSubaccount(accountSid: string, fresh = false) {
  const cached = tokenCache.get(accountSid);
  if (!fresh && cached && Date.now() - cached.at < TOKEN_TTL_MS) return cached;
  const main = mainTwilioCreds();
  const account = await twilioRequest(`/2010-04-01/Accounts/${accountSid}.json`, {}, main);
  // Only ever trust subaccounts that belong to our main account.
  if (account.owner_account_sid !== main.accountSid && account.sid !== main.accountSid)
    throw new Error("That Twilio account doesn't belong to ReWash.");
  const entry = { token: String(account.auth_token || ""), status: String(account.status || ""), at: Date.now() };
  tokenCache.set(accountSid, entry);
  return entry;
}

async function credsFor(pick: TwilioAccountPick): Promise<TwilioCreds> {
  if (pick.mode !== "subaccount") return mainTwilioCreds();
  const { token } = await fetchSubaccount(pick.accountSid);
  if (!token) throw new Error("Twilio didn't return this company's texting credentials.");
  return { accountSid: pick.accountSid, authToken: token };
}

/**
 * The Twilio account a company sends from. Companies that never set up
 * texting (no row) resolve to the main account, but they have no Messaging
 * Service yet, so the existing "texting not active" checks stop them first.
 */
export async function orgTwilio(admin: Admin, organizationId: string): Promise<OrgTwilio> {
  const { row } = await readTwilioAccountRow(admin, organizationId);
  const pick = pickTwilioAccount(row, mainTwilioCreds().accountSid);
  // A closed company must never fall back to sending from the main account.
  if (pick.mode === "closed") return { ...pick, creds: { accountSid: "", authToken: "" } };
  return { ...pick, creds: await credsFor(pick) };
}

/**
 * Like orgTwilio, but creates the company's subaccount if it doesn't have one
 * yet. Called when a company buys its number or starts carrier registration.
 */
export async function ensureOrgTwilio(admin: Admin, organizationId: string): Promise<OrgTwilio> {
  const { row, missingTable } = await readTwilioAccountRow(admin, organizationId);
  if (missingTable)
    throw new Error(
      "Texting setup is paused while ReWash finishes moving companies to their own Twilio accounts. Please try again later.",
    );
  if (row) return orgTwilio(admin, organizationId);

  // Companies that already texted from the main account stay there.
  const [{ data: numbers }, { data: registration }, { data: org }] = await Promise.all([
    admin.from("organization_phone_numbers").select("status").eq("organization_id", organizationId),
    admin
      .from("messaging_registrations")
      .select("provider_brand_sid,provider_campaign_sid,provider_customer_profile_sid")
      .eq("organization_id", organizationId)
      .maybeSingle(),
    admin.from("organizations").select("name").eq("id", organizationId).maybeSingle(),
  ]);
  if (needsLegacyMainAccount({ numbers: numbers || [], registration })) {
    await admin
      .from("organization_twilio_accounts")
      .upsert({ organization_id: organizationId, uses_main_account: true }, { onConflict: "organization_id", ignoreDuplicates: true });
    return orgTwilio(admin, organizationId);
  }

  const created = await twilioRequest(
    "/2010-04-01/Accounts.json",
    { method: "POST", body: new URLSearchParams({ FriendlyName: subaccountName(org?.name || "", organizationId) }) },
    mainTwilioCreds(),
  );
  const { data: inserted, error } = await admin
    .from("organization_twilio_accounts")
    .upsert(
      { organization_id: organizationId, account_sid: created.sid, uses_main_account: false },
      { onConflict: "organization_id", ignoreDuplicates: true },
    )
    .select("account_sid");
  if (error) {
    await closeSubaccount(created.sid).catch(() => null);
    throw error;
  }
  // Two setup requests raced: keep the one that was saved, close ours.
  if (!inserted?.length || inserted[0].account_sid !== created.sid)
    await closeSubaccount(created.sid).catch(() => null);
  else
    tokenCache.set(created.sid, { token: String(created.auth_token || ""), status: String(created.status || "active"), at: Date.now() });
  await admin.from("messaging_audit_events").insert({
    organization_id: organizationId,
    event_type: "twilio_subaccount_created",
    target_type: "organization",
    target_id: organizationId,
    metadata: { account_sid: created.sid },
  });
  return orgTwilio(admin, organizationId);
}

/** Set a subaccount's status at Twilio (main credentials required). */
export async function setSubaccountStatus(accountSid: string, status: "active" | "suspended" | "closed") {
  const main = mainTwilioCreds();
  if (!accountSid || accountSid === main.accountSid) throw new Error("Refusing to change the main Twilio account.");
  const result = await twilioRequest(
    `/2010-04-01/Accounts/${accountSid}.json`,
    { method: "POST", body: new URLSearchParams({ Status: status }) },
    main,
  );
  tokenCache.delete(accountSid);
  return result;
}
export const closeSubaccount = (accountSid: string) => setSubaccountStatus(accountSid, "closed");

/**
 * Auth token for checking a webhook's signature. Twilio signs with the token
 * of the account the number lives in and sends that account's SID.
 */
export async function webhookTokenFor(admin: Admin, accountSid: string) {
  const main = mainTwilioCreds();
  if (!accountSid || accountSid === main.accountSid) return { token: main.authToken, organizationId: null as string | null };
  const { data } = await admin
    .from("organization_twilio_accounts")
    .select("organization_id")
    .eq("account_sid", accountSid)
    .maybeSingle();
  if (!data) return { token: "", organizationId: null };
  const { token } = await fetchSubaccount(accountSid);
  return { token, organizationId: data.organization_id as string };
}

export const textingPausedMessage =
  "Texting is paused for your company. Contact ReWash Club support to turn it back on.";
