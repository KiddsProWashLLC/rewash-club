// Automatic follow-ups: estimates nobody answered and invoices past due.
//
// A database job calls this every 15 minutes with {action:"tick"} and the
// internal secret (x-rewash-cron-secret). For each company that turned
// follow-ups on (Settings > Price book > Automatic follow-ups), during its
// send window (send hour until 8 PM, company time), it sends each estimate
// or invoice whose next follow-up day has come. Timing rules live in
// _shared/followups.mjs and are shared with the admin screens.
//
// Texts go only to customers who agreed to texts and never after STOP
// (sendTransactionalSms); follow-ups never use the "customer asked for it by
// text" exception. Emails skip customers who turned off email updates.
// Every link is the estimate or invoice page itself, never the member portal.
//
// Deployed with --no-verify-jwt so the database job can call it; the secret
// is checked here.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { adminClient, cors, json } from "../_shared/messaging.ts";
import { fail } from "../_shared/stripe.ts";
import { balanceCents, formatMoney } from "../_shared/sales-math.mjs";
import { cleanSettings, followupState, followupText, inSendWindow, localParts } from "../_shared/followups.mjs";
import { appOrigin, brandedEmail, hashToken, longDay, MEMBER_FIELDS, newToken, ORG_FIELDS, sendEmail, textCustomer } from "../_shared/sales.ts";

type Admin = ReturnType<typeof adminClient>;
type Kind = "estimate" | "invoice";
const MAX_SENDS_PER_TICK = 60;

const smsStatus = (sms: any) => (!sms ? "not_used" : sms.sent ? "sent" : `skipped:${sms.reason || "unknown"}`);
const emailStatus = (email: any) => (!email ? "not_used" : email.ok ? "sent" : email.skipped ? `skipped:${email.reason}` : `failed:${email.error || "unknown"}`);

/**
 * The follow-up link. The link from the first send keeps working, and every
 * follow-up for the same estimate or invoice carries the same link, so an
 * earlier follow-up's link still opens after the next one goes out. The token
 * is derived from a server secret, so only this function can make it.
 */
async function reminderLink(admin: Admin, kind: Kind, record: any, org: any) {
  const secret = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  const token = secret ? (await hashToken(`${secret}:followup:${kind}:${record.id}`)).slice(0, 64) : newToken();
  const { error } = await admin
    .from(kind === "estimate" ? "estimates" : "invoices")
    .update({ reminder_token_hash: await hashToken(token) })
    .eq("id", record.id);
  if (error) throw new Error(`The link could not be saved: ${error.message}`);
  return `${appOrigin(org)}/${kind}?token=${encodeURIComponent(token)}`;
}

async function sendOne(admin: Admin, kind: Kind, record: any, settings: ReturnType<typeof cleanSettings>, step: number) {
  const org = record.organizations,
    member = record.members;
  const channel = kind === "estimate" ? settings.estimate_channel : settings.invoice_channel;
  // Claim this step first so two runs can never send it twice.
  const { data: claimed, error: claimError } = await admin
    .from("sales_followups")
    .insert({ organization_id: org.id, kind, record_id: record.id, member_id: member.id, step, channel })
    .select("id")
    .single();
  if (claimError) {
    if (claimError.code === "23505") return { skipped: "already_sent" };
    throw claimError;
  }
  const now = new Date().toISOString();
  await admin
    .from(kind === "estimate" ? "estimates" : "invoices")
    .update({ followup_count: step + 1, last_followup_at: now })
    .eq("id", record.id);

  const url = await reminderLink(admin, kind, record, org);
  const steps = kind === "estimate" ? settings.estimate_days.length : settings.invoice_days.length;
  const last = step === steps - 1;
  const amount = kind === "invoice" ? formatMoney(balanceCents(record)) : "";
  const text = followupText(kind, {
    company: org.name,
    firstName: member.first_name,
    number: record.number,
    title: record.title,
    url,
    last,
    validUntil: record.valid_until ? longDay(record.valid_until) : "",
    amount,
    dueOn: record.due_date ? longDay(record.due_date).replace(/, \d{4}$/, "") : "",
  });

  let email: any = null,
    sms: any = null;
  if (channel === "email" || channel === "both") {
    if (!member.email) email = { skipped: true, reason: "no_email" };
    else if (member.notification_email === false) email = { skipped: true, reason: "email_updates_off" };
    else
      email = await sendEmail(
        org,
        member.email,
        kind === "estimate"
          ? `${org.name}: ${last ? "last reminder about" : "following up on"} your estimate #${record.number}`
          : `${org.name}: reminder, invoice #${record.number} for ${amount} is past due`,
        brandedEmail(org, {
          tag: kind === "estimate" ? "ESTIMATE" : "PAYMENT REMINDER",
          heading: kind === "estimate" ? `Still thinking it over?` : `Invoice #${record.number} is past due`,
          intro:
            kind === "estimate"
              ? `Hi ${member.first_name || "there"}, we wanted to follow up on the estimate we sent you. If you have any questions, just reply to this email. When you're ready, you can approve it online in a minute. No account needed.`
              : `Hi ${member.first_name || "there"}, this is a friendly reminder that your invoice from ${org.name} was due ${longDay(record.due_date)}. If you've already paid, thank you, and please ignore this email.`,
          boxTitle: kind === "estimate" ? `Estimate #${record.number}: ${record.title}` : record.title,
          boxLine:
            kind === "estimate"
              ? record.valid_until
                ? `Prices are good until ${longDay(record.valid_until)}.`
                : "Pick the option you want and approve it online."
              : `${amount} due ${longDay(record.due_date)}`,
          button: kind === "estimate" ? "View and approve" : "View and pay",
          url,
          footer: "Questions? Just reply to this email.",
        }),
      );
  }
  if (channel === "text" || channel === "both")
    // The company name starts the text; textCustomer adds "Reply STOP to opt out."
    sms = await textCustomer(admin, org, member, text, `${kind}_followup:${record.id}:${step}`);

  await admin
    .from("sales_followups")
    .update({ email_status: emailStatus(email), sms_status: smsStatus(sms) })
    .eq("id", claimed.id);
  return { sent: Boolean(email?.ok || sms?.sent), email: emailStatus(email), sms: smsStatus(sms) };
}

async function tick(admin: Admin) {
  const { data: rows, error } = await admin
    .from("organization_followup_settings")
    .select("*")
    .or("estimates_enabled.eq.true,invoices_enabled.eq.true");
  if (error) throw error;
  const now = new Date();
  let budget = MAX_SENDS_PER_TICK;
  const report: Record<string, unknown>[] = [];
  for (const row of rows || []) {
    const settings = cleanSettings(row);
    if (!inSendWindow(settings, now)) continue;
    const today = localParts(now, settings.time_zone).day;
    for (const kind of ["estimate", "invoice"] as Kind[]) {
      if (budget <= 0) break;
      if (kind === "estimate" ? !settings.estimates_enabled : !settings.invoices_enabled) continue;
      let query = admin
        .from(kind === "estimate" ? "estimates" : "invoices")
        .select(`*,members!inner(${MEMBER_FIELDS},notification_email),organizations!inner(${ORG_FIELDS})`)
        .eq("organization_id", row.organization_id)
        .in("status", ["sent", "viewed"])
        .eq("followups_paused", false)
        .not("sent_at", "is", null)
        .order("sent_at", { ascending: true })
        .limit(500);
      if (kind === "invoice") query = query.not("due_date", "is", null).lte("due_date", today);
      const { data: records, error: recordsError } = await query;
      if (recordsError) {
        console.error(`follow-ups: ${kind}s not loaded`, row.organization_id, recordsError.message);
        continue;
      }
      for (const record of records || []) {
        if (budget <= 0) break;
        const state = followupState(kind, record, settings, today);
        if (!state.active || state.dueStep === null) continue;
        budget--;
        try {
          const out = await sendOne(admin, kind, record, settings, state.dueStep);
          report.push({ kind, id: record.id, step: state.dueStep, ...out });
        } catch (e) {
          console.error(`follow-up failed for ${kind} ${record.id}`, e);
          report.push({ kind, id: record.id, step: state.dueStep, error: e instanceof Error ? e.message : String(e) });
        }
      }
    }
  }
  return report;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const admin = adminClient();
    const body = await req.json().catch(() => ({}));
    if (String(body.action || "") !== "tick") return fail("Unknown action.", 400);
    const supplied = req.headers.get("x-rewash-cron-secret") || "";
    const { data: secret } = await admin.from("internal_cron_secrets").select("secret").eq("key", "admin_notifications").maybeSingle();
    if (!supplied || !secret?.secret || supplied !== secret.secret) return fail("Not allowed.", 403);
    const sent = await tick(admin);
    return json({ ok: true, count: sent.length, sent });
  } catch (error) {
    console.error(error);
    return fail(error instanceof Error ? error.message : "Request failed.", 500);
  }
});
