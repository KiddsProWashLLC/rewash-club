import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import {
  authenticateAdmin,
  configurationRequired,
  cors,
  json,
  normalizePhone,
  twilioConfigured,
  twilioJsonRequest,
  twilioRequest,
} from "../_shared/messaging.ts";
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const auth = await authenticateAdmin(req, true);
    if ("error" in auth) return auth.error;
    const { admin, user, organizationId } = auth,
      body = await req.json(),
      action = String(body.action || "");
    if (!twilioConfigured()) return configurationRequired();
    const sid = Deno.env.get("TWILIO_ACCOUNT_SID")!;
    if (action === "search_numbers") {
      const area = String(body.area_code || "");
      if (!/^\d{3}$/.test(area))
        return json(
          {
            ok: false,
            error: {
              code: "invalid_area_code",
              message: "Enter a 3-digit US area code.",
            },
          },
          400,
        );
      const data = await twilioRequest(
        `/2010-04-01/Accounts/${sid}/AvailablePhoneNumbers/US/Local.json?AreaCode=${area}&SmsEnabled=true&Limit=12`,
      );
      return json({
        ok: true,
        numbers: (data.available_phone_numbers || []).map((n: any) => ({
          phone_number: n.phone_number,
          friendly_name: n.friendly_name,
          locality: n.locality,
          region: n.region,
          capabilities: n.capabilities,
        })),
      });
    }
    if (action === "provision_number") {
      const { count } = await admin
        .from("organization_phone_numbers")
        .select("id", { count: "exact", head: true })
        .eq("organization_id", organizationId)
        .eq("is_primary", true)
        .neq("status", "released");
      if (count)
        return json(
          {
            ok: false,
            error: {
              code: "number_exists",
              message: "This company already has a primary business number.",
            },
          },
          409,
        );
      const phone = String(body.phone_number || "");
      if (!/^\+1\d{10}$/.test(phone))
        return json(
          {
            ok: false,
            error: {
              code: "invalid_number",
              message: "Choose a valid number from the search results.",
            },
          },
          400,
        );
      const base = (
        Deno.env.get("TWILIO_WEBHOOK_BASE_URL") ||
        `${Deno.env.get("SUPABASE_URL")}/functions/v1`
      ).replace(/\/$/, "");
      const purchased = await twilioRequest(
        `/2010-04-01/Accounts/${sid}/IncomingPhoneNumbers.json`,
        {
          method: "POST",
          body: new URLSearchParams({
            PhoneNumber: phone,
            SmsUrl: `${base}/twilio-inbound`,
            SmsMethod: "POST",
          }),
        },
      );
      let service: any;
      try {
        service = await twilioRequest(`/v1/Services`, {
          method: "POST",
          body: new URLSearchParams({
            FriendlyName: `ReWash ${organizationId}`,
          }),
        });
        await twilioRequest(`/v1/Services/${service.sid}/PhoneNumbers`, {
          method: "POST",
          body: new URLSearchParams({ PhoneNumberSid: purchased.sid }),
        });
      } catch (error) {
        await twilioRequest(
          `/2010-04-01/Accounts/${sid}/IncomingPhoneNumbers/${purchased.sid}.json`,
          { method: "DELETE" },
        ).catch(() => null);
        throw error;
      }
      const { data: number, error } = await admin
        .from("organization_phone_numbers")
        .insert({
          organization_id: organizationId,
          provider_number_sid: purchased.sid,
          phone_number: purchased.phone_number,
          formatted_number: purchased.friendly_name,
          capabilities: purchased.capabilities || { sms: true },
          status: "active",
          provisioned_at: new Date().toISOString(),
        })
        .select()
        .single();
      if (error) throw error;
      await admin
        .from("organization_messaging_settings")
        .upsert({
          organization_id: organizationId,
          status: "pending",
          onboarding_step: 5,
          messaging_service_sid: service.sid,
          updated_at: new Date().toISOString(),
        });
      await admin
        .from("messaging_audit_events")
        .insert({
          organization_id: organizationId,
          actor_auth_user_id: user.id,
          event_type: "phone_number_provisioned",
          target_type: "phone_number",
          target_id: number.id,
          metadata: { phone_number: phone },
        });
      return json({ ok: true, number });
    }
    if (action === "submit_registration") {
      const { data: settings } = await admin
        .from("organization_messaging_settings")
        .select("*")
        .eq("organization_id", organizationId)
        .single();
      const { data: number } = await admin
        .from("organization_phone_numbers")
        .select("*")
        .eq("organization_id", organizationId)
        .eq("is_primary", true)
        .eq("status", "active")
        .maybeSingle();
      if (
        !number ||
        !settings?.messaging_use_cases?.length ||
        !settings?.consent_methods?.length
      )
        return json(
          {
            ok: false,
            error: {
              code: "setup_incomplete",
              message:
                "Complete business details, messaging use cases, consent, and number selection first.",
            },
          },
          400,
        );
      const { data: registration, error } = await admin
        .from("messaging_registrations")
        .upsert(
          {
            organization_id: organizationId,
            overall_status: "action_required",
            business_status: "draft",
            brand_status: "not_started",
            campaign_status: "not_started",
            rejection_reason:
              "Carrier registration automation is not configured for this Twilio account. A ReWash platform administrator must connect the compliance profile before submission.",
            last_synced_at: new Date().toISOString(),
          },
          { onConflict: "organization_id,provider" },
        )
        .select()
        .single();
      if (error) throw error;
      await admin
        .from("organization_messaging_settings")
        .update({
          status: "action_required",
          provider_last_error: registration.rejection_reason,
          outbound_enabled: false,
          inbound_enabled: true,
          updated_at: new Date().toISOString(),
        })
        .eq("organization_id", organizationId);
      return json({ ok: true, registration });
    }
    if (action === "start_brand_registration") {
      const { data: settings } = await admin
        .from("organization_messaging_settings")
        .select("*")
        .eq("organization_id", organizationId)
        .single();
      const taxId = String(body.tax_id || "").replace(/\D/g, "");
      const isSole = settings?.business_type === "Sole proprietor" && !taxId;
      if (
        !settings?.legal_business_name ||
        !settings?.contact_email ||
        !settings?.street_address ||
        !settings?.city ||
        !settings?.region ||
        !settings?.postal_code
      )
        return json(
          {
            ok: false,
            error: {
              code: "business_details_required",
              message:
                "Complete the business name, contact, and address before opening carrier registration.",
            },
          },
          400,
        );
      if (!isSole && taxId.length !== 9)
        return json(
          {
            ok: false,
            error: {
              code: "invalid_ein",
              message:
                "Enter the company’s 9-digit EIN. It is sent directly to Twilio and is not stored by ReWash.",
            },
          },
          400,
        );
      const contact = String(settings.contact_name || "")
          .trim()
          .split(/\s+/),
        first = contact.shift() || "Authorized",
        last = contact.join(" ") || "Representative",
        phone = normalizePhone(String(settings.contact_phone || ""));
      if (!phone)
        return json(
          {
            ok: false,
            error: {
              code: "invalid_contact_phone",
              message:
                "Enter a valid 10-digit authorized contact phone number.",
            },
          },
          400,
        );
      const inquiry = await twilioJsonRequest("/v1/A2PBrandRegistrations", {
        brandType: isSole ? "SOLE_PROPRIETOR" : "STANDARD",
        friendlyName: `${settings.legal_business_name} A2P registration`,
        notificationEmail: settings.contact_email,
        businessName: settings.legal_business_name,
        ...(!isSole
          ? {
              businessRegistrationAuthority: "EIN",
              businessRegistrationNumber: taxId,
            }
          : {}),
        businessIndustry: "CONSTRUCTION",
        businessWebsite: settings.website_url || undefined,
        businessType: isSole ? "SOLE_PROPRIETOR" : "PRIVATE_PROFIT",
        businessTaxExemptStatus: false,
        businessStreetAddress: settings.street_address,
        businessCity: settings.city,
        businessStateProvinceRegion: String(settings.region).toUpperCase(),
        businessPostalCode: settings.postal_code,
        businessCountry: "US",
        businessContactFirstName: first,
        businessContactLastName: last,
        businessContactEmail: settings.contact_email,
        businessContactPhone: phone,
        authorizedContactVerificationEmail: settings.contact_email,
        authorizedContactMobilePhoneNumberE164: phone,
        skipAutomaticSecVet: true,
      });
      const { data: registration, error } = await admin
        .from("messaging_registrations")
        .upsert(
          {
            organization_id: organizationId,
            provider_customer_profile_sid: inquiry.id,
            overall_status: "draft",
            business_status: "in_progress",
            brand_status: "not_started",
            campaign_status: "not_started",
            rejection_reason: null,
            last_synced_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          },
          { onConflict: "organization_id,provider" },
        )
        .select()
        .single();
      if (error) throw error;
      await admin
        .from("messaging_audit_events")
        .insert({
          organization_id: organizationId,
          actor_auth_user_id: user.id,
          event_type: "compliance_brand_started",
          target_type: "messaging_registration",
          target_id: registration.id,
          metadata: { inquiry_id: inquiry.id },
        });
      return json({
        ok: true,
        inquiry: {
          id: inquiry.sessionId || inquiry.inquiryId || inquiry.id,
          session_token: inquiry.sessionToken || inquiry.inquirySessionToken,
        },
        registration,
      });
    }
    if (action === "mark_brand_submitted") {
      const { data: registration, error } = await admin
        .from("messaging_registrations")
        .update({
          overall_status: "pending",
          business_status: "pending",
          brand_status: "in_review",
          submitted_at: new Date().toISOString(),
          last_synced_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq("organization_id", organizationId)
        .select()
        .single();
      if (error) throw error;
      await admin
        .from("organization_messaging_settings")
        .update({
          status: "pending",
          provider_last_error: null,
          updated_at: new Date().toISOString(),
        })
        .eq("organization_id", organizationId);
      return json({ ok: true, registration });
    }
    if (action === "refresh_registration") {
      const { data: registration } = await admin
        .from("messaging_registrations")
        .select("*")
        .eq("organization_id", organizationId)
        .single();
      if (!registration)
        return json(
          {
            ok: false,
            error: {
              code: "registration_not_found",
              message: "Start business verification first.",
            },
          },
          404,
        );
      let next: any = {
        ...registration,
        last_synced_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };
      const bundle = String(registration.provider_customer_profile_sid || "")
        .split(".")
        .pop();
      if (bundle) {
        const list = await twilioRequest(
            "/v1/a2p/BrandRegistrations?PageSize=100",
          ),
          brands = list.brand_registrations || list.brands || [];
        const brand = brands.find(
          (x: any) =>
            x.customer_profile_bundle_sid === bundle ||
            x.customerProfileBundleSid === bundle,
        );
        if (brand) {
          const status = String(
            brand.status || brand.brand_status || "",
          ).toLowerCase();
          next = {
            ...next,
            provider_brand_sid: brand.sid,
            brand_status:
              status === "approved"
                ? "approved"
                : status === "failed"
                  ? "rejected"
                  : "in_review",
            business_status:
              status === "approved" ? "approved" : next.business_status,
            overall_status: status === "failed" ? "action_required" : "pending",
            rejection_reason:
              brand.failure_reason || brand.failureReason || null,
          };
        }
      }
      if (next.campaign_status === "approved") next.overall_status = "approved";
      const { data: updated, error } = await admin
        .from("messaging_registrations")
        .update(next)
        .eq("id", registration.id)
        .select()
        .single();
      if (error) throw error;
      return json({ ok: true, registration: updated });
    }
    if (action === "start_campaign_registration") {
      const [
        { data: settings },
        { data: registration },
        { data: organization },
      ] = await Promise.all([
        admin
          .from("organization_messaging_settings")
          .select("*")
          .eq("organization_id", organizationId)
          .single(),
        admin
          .from("messaging_registrations")
          .select("*")
          .eq("organization_id", organizationId)
          .single(),
        admin
          .from("organizations")
          .select("name,slug")
          .eq("id", organizationId)
          .single(),
      ]);
      if (
        !registration?.provider_brand_sid ||
        registration.brand_status !== "approved"
      )
        return json(
          {
            ok: false,
            error: {
              code: "brand_not_approved",
              message:
                "The business Brand must be approved before the messaging campaign can be submitted.",
            },
          },
          409,
        );
      if (!settings?.messaging_service_sid)
        return json(
          {
            ok: false,
            error: {
              code: "service_missing",
              message:
                "Choose a business number before starting campaign review.",
            },
          },
          409,
        );
      const company =
          settings.legal_business_name ||
          organization?.name ||
          "Service company",
        slug = organization?.slug || "company",
        portal = `https://app.rewashclub.com/portal/${slug}`,
        privacy = `https://rewashclub.com/legal/${slug}/privacy`,
        terms = `https://rewashclub.com/legal/${slug}/sms-terms`,
        optInDescription = `Customers opt in while completing a ${company} service agreement online. The customer enters a mobile number and checks a separate, optional, unchecked box agreeing to receive service-related SMS messages from ${company}. Messages include appointment reminders, scheduling changes, technician arrival notices, work-status updates, report links, and customer-support replies. Consent is not a condition of purchase. Message frequency varies. Message and data rates may apply. Reply STOP to opt out or HELP for help. Privacy Policy: ${privacy}. SMS Terms: ${terms}.`,
        samples = settings.sample_messages?.length
          ? settings.sample_messages
          : [
              `${company}: Your service visit is scheduled for [Date] at [Time]. Reply STOP to opt out.`,
              `${company}: Your technician is on the way and should arrive around [Time]. Reply STOP to opt out.`,
            ];
      const legalChecks = await Promise.all(
        [privacy, terms].map(async (url) => {
          const response = await fetch(url, {
            headers: { "user-agent": "ReWash-Compliance-Check/1.0" },
          });
          return {
            ok: response.ok,
            text: (await response.text()).toLowerCase(),
          };
        }),
      );
      const privacyText = legalChecks[0].text;
      if (
        legalChecks.some((page) => !page.ok) ||
        !privacyText.includes("privacy policy") ||
        !privacyText.includes("mobile phone") ||
        !privacyText.includes("messaging consent") ||
        !privacyText.includes("third parties or affiliates") ||
        !privacyText.includes("marketing or promotional purposes") ||
        !privacyText.includes("message frequency") ||
        !privacyText.includes("message and data rates")
      )
        return json(
          {
            ok: false,
            error: {
              code: "legal_page_not_verifiable",
              message: "Campaign submission was blocked because the public Privacy Policy or SMS Terms could not be verified. No request was sent to Twilio.",
            },
          },
          409,
        );
      await admin
        .from("organization_messaging_settings")
        .update({
          opt_in_description: optInDescription,
          updated_at: new Date().toISOString(),
        })
        .eq("organization_id", organizationId);
      const inquiry = await twilioJsonRequest("/v1/A2PCampaignRegistrations", {
        a2pBrandRegistrationSid: registration.provider_brand_sid,
        messagingServiceSid: settings.messaging_service_sid,
        useCaseCategories: ["ACCOUNT_NOTIFICATION", "CUSTOMER_CARE"],
        useCaseDescription: `${company} sends service-plan customers who have opted in appointment reminders, scheduling changes, technician arrival notifications, work-status updates, service-report links, and replies to customer support requests.`,
        ...Object.fromEntries(
          samples
            .slice(0, 5)
            .map((x: string, i: number) => [`useCaseSampleMessage${i + 1}`, x]),
        ),
        useCaseOptInTypes: ["WEB_FORM"],
        useCaseOptInDescription: optInDescription,
        hasEmbeddedLinks: true,
        hasEmbeddedPhone: true,
        embeddedUrlSample: portal,
        directLending: false,
        ageGated: false,
        privacyPolicyUrl: privacy,
        termsAndConditionsUrl: terms,
        optInKeywords: ["START", "YES", "UNSTOP"],
        optInMessageSample: `${company}: You’re subscribed to service-related texts. Message frequency varies. Message and data rates may apply. Reply HELP for help or STOP to opt out.`,
        optOutKeywords: ["STOP", "END", "CANCEL", "UNSUBSCRIBE", "QUIT"],
        optOutMessageSample: `${company}: You have been unsubscribed and will no longer receive text messages. Reply START to subscribe again.`,
        helpKeywords: ["HELP", "INFO"],
        helpMessageSample: `${company}: For help, contact ${settings.contact_phone || settings.contact_email}. Reply STOP to opt out.`,
      });
      const { data: updated, error } = await admin
        .from("messaging_registrations")
        .update({
          provider_campaign_sid: inquiry.id,
          campaign_status: "in_progress",
          overall_status: "pending",
          last_synced_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq("id", registration.id)
        .select()
        .single();
      if (error) throw error;
      return json({
        ok: true,
        inquiry: {
          id: inquiry.sessionId || inquiry.inquiryId || inquiry.id,
          session_token: inquiry.sessionToken || inquiry.inquirySessionToken,
        },
        registration: updated,
      });
    }
    if (action === "mark_campaign_submitted") {
      const { data: registration, error } = await admin
        .from("messaging_registrations")
        .update({
          campaign_status: "in_review",
          overall_status: "in_review",
          last_synced_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq("organization_id", organizationId)
        .select()
        .single();
      if (error) throw error;
      return json({ ok: true, registration });
    }
    return json(
      {
        ok: false,
        error: {
          code: "unsupported_action",
          message: "Unsupported messaging action.",
        },
      },
      400,
    );
  } catch (error) {
    return json(
      {
        ok: false,
        error: {
          code: "provider_error",
          message:
            error instanceof Error
              ? error.message
              : "Unexpected provider error.",
        },
      },
      502,
    );
  }
});
