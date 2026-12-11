import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.57.4";
import { sendTransactionalSms } from "../_shared/messaging.ts";
import { customerSettings } from "../_shared/customer-notifications.mjs";
import { dateKeyIn, hourIn, orgTimeZone, zoneLabel } from "../_shared/time-zone.ts";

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
const dayDifference = (from: string, to: string) =>
  Math.round(
    (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) /
      86400000,
  );
const formatVisit = (value: string, zone: string) =>
  new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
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

    const upperBound = new Date(Date.now() + 61 * 86400000).toISOString();
    // Read page by page: one request returns at most 1,000 visits.
    const visits: any[] = [];
    for (let from = 0; from < 50000; from += 1000) {
      const { data: page, error: visitError } = await admin
        .from("visits")
        .select(
          "id,title,quarter,scheduled_start,member_id,members!inner(id,organization_id,first_name,last_name,email,phone,notification_email,organizations!inner(name,slug,program_name,logo_url,primary_color,support_email)),properties(address_line1)",
        )
        .in("status", ["scheduled", "confirmed"])
        .not("scheduled_start", "is", null)
        .gte("scheduled_start", new Date().toISOString())
        .lte("scheduled_start", upperBound)
        .order("scheduled_start")
        .order("id")
        .range(from, from + 999);
      if (visitError) return json({ error: visitError.message }, 500);
      visits.push(...(page || []));
      if (!page || page.length < 1000) break;
    }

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

    for (const visit of visits || []) {
      const member: any = visit.members;
      // Days, dates and the send hour are in the company's time zone.
      const zone = await orgTimeZone(admin, member.organization_id);
      const zoneName = zoneLabel(zone, new Date(visit.scheduled_start));
      const hourNow = hourIn(zone);
      const days = dayDifference(dateKeyIn(zone), dateKeyIn(zone, visit.scheduled_start));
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
      const visitDay = dateKeyIn(zone, visit.scheduled_start);
      // A reminder sent for an earlier date doesn't count once the visit is
      // moved: the member gets a fresh reminder for the new date.
      const forOldDate = Boolean(existing?.scheduled_for && existing.scheduled_for !== visitDay);
      if (existing && !forOldDate && ["sent", "skipped"].includes(existing.status)) continue;
      if (existing && forOldDate) {
        const { data: reset, error: resetError } = await admin
          .from("visit_reminder_deliveries")
          .update({
            scheduled_for: visitDay,
            status: "processing",
            notification_id: null,
            email_id: null,
            error: null,
            sent_at: null,
            sms_status: null,
            sms_error: null,
            email_status: null,
            updated_at: new Date().toISOString(),
          })
          .eq("id", existing.id)
          // Two runs at once: only one resets it.
          .eq("scheduled_for", existing.scheduled_for)
          .select("*")
          .maybeSingle();
        if (resetError || !reset) continue;
        existing.status = reset.status;
        existing.notification_id = null;
        existing.sms_status = null;
      }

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
          scheduled_for: visitDay,
        });
        // Before the newer columns exist, reserve without them.
        if (reserveError && reserveError.code !== "23505")
          ({ data: created, error: reserveError } = await reserve({}));
        if (reserveError) continue;
        delivery = created;
      } else if (!forOldDate) {
        await admin
          .from("visit_reminder_deliveries")
          .update({ status: "processing", error: null, updated_at: new Date().toISOString() })
          .eq("id", delivery.id);
      }

      const visitDate = formatVisit(visit.scheduled_start, zone);
      const timing =
        days === 0 ? "today" : days === 1 ? "tomorrow" : `in ${days} days`;
      let notificationId = delivery.notification_id;
      if (!notificationId) {
        const { data: notice, error: noticeError } = await admin
          .from("notifications")
          .insert({
            member_id: member.id,
            title: `${organization.program_name} visit ${timing}`,
            body: `${visit.title} is scheduled for ${visitDate} ${zoneName}.`,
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
        sms = await sendTransactionalSms(admin, member.organization_id, member, `${organization.name}: Hi ${member.first_name}, your ${visit.title} visit is ${timing} on ${visitDate} ${zoneName}. View details: ${portalUrl} Reply STOP to opt out.`, `visit_reminder:${visit.id}:${days}:${visitDay}`);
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
