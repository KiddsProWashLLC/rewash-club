import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.57.4";
import { sendTransactionalSms } from "../_shared/messaging.ts";
import { customerSettings, easternHour } from "../_shared/customer-notifications.mjs";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
const escape = (value: unknown) =>
  String(value ?? "").replace(/[&<>"']/g, (character) =>
    ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#039;",
    })[character]!,
  );
const etDateKey = (value: string | Date) =>
  new Date(value).toLocaleDateString("en-CA", {
    timeZone: "America/New_York",
  });
const dayDifference = (from: string, to: string) =>
  Math.round(
    (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) /
      86400000,
  );
const formatVisit = (value: string) =>
  new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(new Date(value));

// Per-channel outcome, written separately so a database without these
// columns yet still records the overall reminder status.
const recordChannel = async (
  admin: any,
  deliveryId: string,
  values: Record<string, unknown>,
) => {
  const { error } = await admin
    .from("visit_reminder_deliveries")
    .update(values)
    .eq("id", deliveryId);
  if (error) console.warn("Reminder channel status not saved", error.message);
};

Deno.serve(async (req) => {
  try {
    const admin = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );
    const suppliedSecret = req.headers.get("x-rewash-cron-secret") || "";
    const { data: secretRow } = await admin
      .from("internal_cron_secrets")
      .select("secret")
      .eq("key", "visit_reminders")
      .maybeSingle();
    if (!secretRow?.secret || suppliedSecret !== secretRow.secret)
      return json({ error: "Unauthorized." }, 401);

    const today = etDateKey(new Date());
    const upperBound = new Date(Date.now() + 61 * 86400000).toISOString();
    const { data: visits, error: visitError } = await admin
      .from("visits")
      .select(
        "id,title,quarter,scheduled_start,member_id,members!inner(id,organization_id,first_name,last_name,email,phone,notification_email,organizations!inner(name,slug,program_name,logo_url,primary_color,support_email)),properties(address_line1)",
      )
      .in("status", ["scheduled", "confirmed"])
      .not("scheduled_start", "is", null)
      .gte("scheduled_start", new Date().toISOString())
      .lte("scheduled_start", upperBound);
    if (visitError) return json({ error: visitError.message }, 500);

    const resendKey = Deno.env.get("RESEND_API_KEY");
    const configuredFrom =
      Deno.env.get("REMINDER_EMAIL_FROM") ||
      Deno.env.get("VISIT_EMAIL_FROM") ||
      "ReWash Club <info@kiddsprowash.com>";
    const addressMatch = configuredFrom.match(/<([^>]+)>/);
    const fromAddress = addressMatch?.[1] || configuredFrom;
    const results: any[] = [];

    // Each company picks its reminder days, channels and send hour in
    // Settings > Customer alerts. Without that table yet, defaults apply.
    const settingsByOrg = new Map<string, ReturnType<typeof customerSettings>>();
    const settingsFor = async (organizationId: string) => {
      if (!settingsByOrg.has(organizationId)) {
        const { data } = await admin
          .from("organization_customer_notification_settings")
          .select("*")
          .eq("organization_id", organizationId)
          .maybeSingle();
        settingsByOrg.set(organizationId, customerSettings(data));
      }
      return settingsByOrg.get(organizationId)!;
    };
    const hourNow = easternHour();

    for (const visit of visits || []) {
      const days = dayDifference(today, etDateKey(visit.scheduled_start));
      const member: any = visit.members;
      const organization: any = member.organizations;
      const settings = await settingsFor(member.organization_id);
      if (!settings.reminderDays.includes(days)) continue;
      // Send once, from the company's chosen hour until 9 PM Eastern. With
      // text and email both off, the member still gets the portal reminder.
      if (hourNow < settings.reminderHour || hourNow >= 21) continue;
      const { data: existing } = await admin
        .from("visit_reminder_deliveries")
        .select("*")
        .eq("visit_id", visit.id)
        .eq("reminder_days", days)
        .maybeSingle();
      if (existing && ["sent", "skipped"].includes(existing.status)) continue;

      let delivery = existing;
      if (!delivery) {
        const reserve = (extra: Record<string, unknown>) =>
          admin
            .from("visit_reminder_deliveries")
            .insert({
              visit_id: visit.id,
              member_id: member.id,
              reminder_days: days,
              status: "processing",
              ...extra,
            })
            .select("id,status,notification_id")
            .single();
        let { data: created, error: reserveError } = await reserve({
          organization_id: member.organization_id,
        });
        // Before the organization_id column exists, reserve without it.
        if (reserveError && reserveError.code !== "23505")
          ({ data: created, error: reserveError } = await reserve({}));
        if (reserveError) continue;
        delivery = created;
      } else {
        await admin
          .from("visit_reminder_deliveries")
          .update({ status: "processing", error: null, updated_at: new Date().toISOString() })
          .eq("id", delivery.id);
      }

      const visitDate = formatVisit(visit.scheduled_start);
      const timing =
        days === 0 ? "today" : days === 1 ? "tomorrow" : `in ${days} days`;
      let notificationId = delivery.notification_id;
      if (!notificationId) {
        const { data: notice, error: noticeError } = await admin
          .from("notifications")
          .insert({
            member_id: member.id,
            title: `${organization.program_name} visit ${timing}`,
            body: `${visit.title} is scheduled for ${visitDate} ET.`,
            kind: "visit_reminder",
            target_type: "visit",
            target_id: visit.id,
          })
          .select("id")
          .single();
        if (noticeError) {
          await admin
            .from("visit_reminder_deliveries")
            .update({ status: "failed", error: noticeError.message, updated_at: new Date().toISOString() })
            .eq("id", delivery.id);
          results.push({ visit_id: visit.id, days, error: noticeError.message });
          continue;
        }
        notificationId = notice.id;
        await admin
          .from("visit_reminder_deliveries")
          .update({ notification_id: notificationId })
          .eq("id", delivery.id);
      }

      const portalUrl = `https://app.rewashclub.com/portal/${organization.slug}`;
      let sms: any = { skipped: true, reason: "turned_off" };
      // The job runs hourly; a retry after an email failure must not text again.
      if (delivery.sms_status === "sent") sms = { sent: true, reason: "already_sent" };
      else if (settings.reminderSms) try {
        sms = await sendTransactionalSms(admin, member.organization_id, member, `${organization.name}: Hi ${member.first_name}, your ${visit.title} visit is ${timing} on ${visitDate} ET. View details: ${portalUrl} Reply STOP to opt out.`, `visit_reminder:${visit.id}:${days}`);
      } catch (smsError) {
        sms = { sent: false, error: smsError instanceof Error ? smsError.message : "SMS failed." };
      }
      await recordChannel(admin, delivery.id, {
        sms_status: sms?.sent ? "sent" : sms?.error ? "failed" : "skipped",
        sms_error: sms?.error || sms?.reason || null,
      });
      if (member.notification_email === false || !settings.reminderEmail) {
        await admin
          .from("visit_reminder_deliveries")
          .update({ status: sms.sent ? "sent" : "skipped", sent_at: new Date().toISOString(), updated_at: new Date().toISOString() })
          .eq("id", delivery.id);
        await recordChannel(admin, delivery.id, { email_status: "skipped" });
        results.push({ visit_id: visit.id, days, skipped: settings.reminderEmail ? "email_preference" : "email_turned_off", sms });
        continue;
      }
      if (!resendKey) {
        await admin
          .from("visit_reminder_deliveries")
          .update({ status: "failed", error: "Email delivery is not configured.", updated_at: new Date().toISOString() })
          .eq("id", delivery.id);
        await recordChannel(admin, delivery.id, { email_status: "failed" });
        continue;
      }

      const html = `<!doctype html><html><body style="margin:0;background:#f4f7f8;font-family:Arial,sans-serif;color:#173f49"><table role="presentation" width="100%"><tr><td align="center" style="padding:34px 16px"><table role="presentation" width="100%" style="max-width:590px;background:#fff;border:1px solid #dce7e9;border-radius:20px;overflow:hidden"><tr><td style="height:8px;background:${escape(organization.primary_color || "#0797b4")}"></td></tr><tr><td style="padding:30px">${organization.logo_url ? `<img src="${escape(organization.logo_url)}" alt="${escape(organization.name)}" style="display:block;max-width:150px;max-height:76px;margin-bottom:24px">` : `<div style="font-size:20px;font-weight:800;margin-bottom:24px">${escape(organization.name)}</div>`}<div style="font-size:12px;font-weight:800;letter-spacing:.12em;color:${escape(organization.primary_color || "#0797b4")};margin-bottom:10px">UPCOMING VISIT</div><h1 style="font-size:30px;line-height:1.15;margin:0 0 14px">Your visit is ${escape(timing)}</h1><p style="font-size:16px;line-height:1.6;color:#60777d">Hi ${escape(member.first_name)}, this is a reminder that your ${escape(organization.program_name)} visit is coming up.</p><div style="background:#f3f8f9;border-radius:14px;padding:18px;margin:22px 0"><b style="display:block;font-size:16px">${escape(visit.title)}</b><span style="display:block;font-size:14px;color:#657d84;margin-top:7px">${escape(visitDate)} ET</span><span style="display:block;font-size:13px;color:#7a8e94;margin-top:5px">${escape(visit.properties?.address_line1 || "Your property")}</span></div><a href="${escape(portalUrl)}" style="display:inline-block;background:${escape(organization.primary_color || "#0797b4")};color:#fff;text-decoration:none;border-radius:11px;padding:14px 20px;font-weight:800">View visit details</a><p style="font-size:12px;line-height:1.5;color:#91a0a5;margin:28px 0 0">You can manage email notifications from your member profile.</p></td></tr></table></td></tr></table></body></html>`;
      const response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${resendKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          from: `${organization.name} <${fromAddress}>`,
          to: [member.email],
          reply_to: organization.support_email || undefined,
          subject: `${organization.name}: visit reminder for ${visitDate}`,
          html,
        }),
      });
      const emailResult = await response.json().catch(() => ({}));
      if (!response.ok) {
        await admin
          .from("visit_reminder_deliveries")
          .update({ status: "failed", error: emailResult?.message || "Email provider rejected the message.", updated_at: new Date().toISOString() })
          .eq("id", delivery.id);
        await recordChannel(admin, delivery.id, { email_status: "failed" });
        results.push({ visit_id: visit.id, days, error: emailResult?.message });
        continue;
      }
      await admin
        .from("visit_reminder_deliveries")
        .update({
          status: "sent",
          email_id: emailResult.id || null,
          sent_at: new Date().toISOString(),
          error: null,
          updated_at: new Date().toISOString(),
        })
        .eq("id", delivery.id);
      await recordChannel(admin, delivery.id, { email_status: "sent" });
      results.push({ visit_id: visit.id, days, sent: true, sms });
    }
    return json({ processed: results.length, results });
  } catch (error) {
    return json(
      { error: error instanceof Error ? error.message : "Unexpected reminder error." },
      500,
    );
  }
});
