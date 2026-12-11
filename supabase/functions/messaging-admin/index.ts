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
import {
  ensureOrgTwilio,
  orgTwilio,
  type OrgTwilio,
  textingPausedMessage,
} from "../_shared/twilio-accounts.ts";
import {
  buildCampaignPayload,
  buildMixedCampaignForm,
  campaignCoversMarketing,
  safeCampaignDiagnostic,
  websiteContainsLegalLinks,
} from "../_shared/a2p-campaign.mjs";
import type { TwilioCreds } from "../_shared/messaging.ts";
import { addonAccess, addonLabel } from "../_shared/text-addon.mjs";
import { crmAccess, forStripeMode, TEXTING_SETUP_LOCKED, textingSetupAccess } from "../_shared/crm-access.mjs";

const campaignState = (status: string) => {
  const value = String(status || "").toUpperCase();
  return value === "VERIFIED" ? "approved" : value === "FAILED" ? "rejected" : value ? "in_review" : "not_started";
};

/**
 * Bring the marketing side of a registration up to date: whether the main
 * campaign already covers marketing, and the status of a separate
 * marketing-only campaign. Never throws (marketing must not break service
 * texting), and returns only the fields that changed.
 */
async function marketingSync(
  registration: any,
  serviceSid: string | null | undefined,
  creds: TwilioCreds,
): Promise<Record<string, unknown>> {
  const patch: Record<string, unknown> = {};
  try {
    if (serviceSid && !registration?.marketing_included) {
      const list = await twilioRequest(`/v1/Services/${serviceSid}/Compliance/Usa2p?PageSize=20`, {}, creds);
      const main = (list.compliance || [])[0];
      if (main && campaignCoversMarketing([main.us_app_to_person_usecase, ...(main.usecase_categories || [])]))
        patch.marketing_included = true;
      if (main?.brand_registration_sid && !registration?.provider_brand_sid)
        patch.provider_brand_sid = main.brand_registration_sid;
    }
    if (registration?.marketing_messaging_service_sid && registration?.marketing_campaign_sid) {
      const campaign = await twilioRequest(
        `/v1/Services/${registration.marketing_messaging_service_sid}/Compliance/Usa2p/${registration.marketing_campaign_sid}`,
        {},
        creds,
      );
      const state = campaignState(campaign.campaign_status);
      if (state !== registration.marketing_campaign_status) {
        patch.marketing_campaign_status = state;
        if (state === "approved") patch.marketing_approved_at = new Date().toISOString();
      }
      const errors = (campaign.errors || []).map((e: any) => e?.description || e?.message || "").filter(Boolean);
      if (state === "rejected") patch.marketing_rejection_reason = errors.join(" ") || "Carriers did not approve the combined registration.";
    }
    // After the number moved to the combined campaign, the old service-only
    // campaign is removed a few days later so it stops costing a monthly fee.
    // (Waiting leaves room to move the number back if anything looks wrong.)
    if (
      registration?.replaced_campaign_sid &&
      registration?.replaced_messaging_service_sid &&
      registration?.marketing_switched_at &&
      Date.now() - new Date(registration.marketing_switched_at).getTime() > 3 * 86400000 &&
      registration.replaced_messaging_service_sid !== serviceSid
    ) {
      const senders = await twilioRequest(`/v1/Services/${registration.replaced_messaging_service_sid}/PhoneNumbers?PageSize=5`, {}, creds).catch(() => null);
      if (senders && !(senders.phone_numbers || []).length) {
        await twilioRequest(
          `/v1/Services/${registration.replaced_messaging_service_sid}/Compliance/Usa2p/${registration.replaced_campaign_sid}`,
          { method: "DELETE" },
          creds,
        ).catch((e) => console.warn("old campaign not removed", e instanceof Error ? e.message : e));
        patch.replaced_campaign_sid = null;
      }
    }
  } catch (error) {
    console.warn("marketing sync", error instanceof Error ? error.message : error);
  }
  return patch;
}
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
    // Number search runs on the main account (it only looks). Buying the
    // number, its Messaging Service and carrier registration all happen in
    // the company's own Twilio subaccount, created here on first use.
    const paused = () =>
      json({ ok: false, error: { code: "texting_paused", message: textingPausedMessage } }, 409);
    const companyTwilio = async (create: boolean): Promise<OrgTwilio> =>
      create ? await ensureOrgTwilio(admin, organizationId) : await orgTwilio(admin, organizationId);
    // Buying a number and filing carrier registration cost ReWash Club money
    // right away, so a company on its free trial (or behind on payment) can't
    // start them. Comped companies (Kidds) and paying ones can. Returns the
    // refusal to send, or null to go ahead.
    const setupLocked = async () => {
      const { data, error } = await admin.from("crm_subscriptions").select("*").eq("organization_id", organizationId).maybeSingle();
      if (error) {
        console.error("crm_subscriptions", error.message);
        return json({ ok: false, error: { code: TEXTING_SETUP_LOCKED, message: "We couldn't check your ReWash Club plan. Try again in a minute." } }, 503);
      }
      const livemode = /^(sk|rk)_live_/.test(Deno.env.get("STRIPE_SECRET_KEY") || "");
      const gate = textingSetupAccess(crmAccess(forStripeMode(data, livemode)));
      return gate.ok ? null : json({ ok: false, error: { code: TEXTING_SETUP_LOCKED, reason: gate.reason, message: gate.message } }, 402);
    };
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
      const locked = await setupLocked();
      if (locked) return locked;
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
      const twilio = await companyTwilio(true);
      if (twilio.paused) return paused();
      const creds = twilio.creds;
      const base = (
        Deno.env.get("TWILIO_WEBHOOK_BASE_URL") ||
        `${Deno.env.get("SUPABASE_URL")}/functions/v1`
      ).replace(/\/$/, "");
      const purchased = await twilioRequest(
        `/2010-04-01/Accounts/${creds.accountSid}/IncomingPhoneNumbers.json`,
        {
          method: "POST",
          body: new URLSearchParams({
            PhoneNumber: phone,
            SmsUrl: `${base}/twilio-inbound`,
            SmsMethod: "POST",
          }),
        },
        creds,
      );
      let service: any;
      try {
        service = await twilioRequest(
          `/v1/Services`,
          {
            method: "POST",
            body: new URLSearchParams({
              FriendlyName: `ReWash ${organizationId}`,
              InboundRequestUrl: `${base}/twilio-inbound`,
              InboundMethod: "POST",
              StatusCallback: `${base}/twilio-status`,
            }),
          },
          creds,
        );
        await twilioRequest(
          `/v1/Services/${service.sid}/PhoneNumbers`,
          {
            method: "POST",
            body: new URLSearchParams({ PhoneNumberSid: purchased.sid }),
          },
          creds,
        );
      } catch (error) {
        await twilioRequest(
          `/2010-04-01/Accounts/${creds.accountSid}/IncomingPhoneNumbers/${purchased.sid}.json`,
          { method: "DELETE" },
          creds,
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
      await admin.from("organization_messaging_settings").upsert({
        organization_id: organizationId,
        status: "pending",
        onboarding_step: 5,
        messaging_service_sid: service.sid,
        updated_at: new Date().toISOString(),
      });
      await admin.from("messaging_audit_events").insert({
        organization_id: organizationId,
        actor_auth_user_id: user.id,
        event_type: "phone_number_provisioned",
        target_type: "phone_number",
        target_id: number.id,
        metadata: { phone_number: phone, twilio_account: twilio.mode, account_sid: creds.accountSid },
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
      const locked = await setupLocked();
      if (locked) return locked;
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
      const twilio = await companyTwilio(true);
      if (twilio.paused) return paused();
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
      }, twilio.creds);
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
      await admin.from("messaging_audit_events").insert({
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
      const twilio = await companyTwilio(false);
      if (twilio.mode === "closed") return paused();
      const creds = twilio.creds;
      const { data: registration } = await admin
        .from("messaging_registrations")
        .select("*")
        .eq("organization_id", organizationId)
        .maybeSingle();
      if (!registration) {
        const [{ data: settings }, { data: localNumber }] = await Promise.all([
          admin
            .from("organization_messaging_settings")
            .select("*")
            .eq("organization_id", organizationId)
            .single(),
          admin
            .from("organization_phone_numbers")
            .select("*")
            .eq("organization_id", organizationId)
            .eq("is_primary", true)
            .eq("status", "active")
            .single(),
        ]);
        if (!localNumber)
          return json(
            {
              ok: false,
              error: {
                code: "number_not_found",
                message: "Add the approved Twilio phone number first.",
              },
            },
            404,
          );
        const serviceList = await twilioRequest("/v1/Services?PageSize=100", {}, creds),
          services = serviceList.services || [];
        let approved: any = null;
        for (const service of services) {
          const senderList = await twilioRequest(
              `/v1/Services/${service.sid}/PhoneNumbers?PageSize=100`,
              {},
              creds,
            ),
            senders = senderList.phone_numbers || [],
            sender = senders.find(
              (item: any) =>
                normalizePhone(item.phone_number || item.phoneNumber || "") ===
                normalizePhone(localNumber.phone_number),
            );
          if (!sender) continue;
          const campaignList = await twilioRequest(
              `/v1/Services/${service.sid}/Compliance/Usa2p?PageSize=20`,
              {},
              creds,
            ),
            campaign = (campaignList.compliance || []).find(
              (item: any) =>
                String(item.campaign_status || item.status || "").toUpperCase() ===
                "VERIFIED",
            );
          if (campaign) {
            approved = { service, campaign, sender };
            break;
          }
        }
        if (!approved)
          return json(
            {
              ok: false,
              error: {
                code: "approved_service_not_found",
                message:
                  "Twilio approval was found in your account, but this phone number is not yet attached to the approved Messaging Service. In Twilio, add the number to that service's Sender Pool, then refresh again.",
              },
            },
            409,
          );
        const base = (
          Deno.env.get("TWILIO_WEBHOOK_BASE_URL") ||
          `${Deno.env.get("SUPABASE_URL")}/functions/v1`
        ).replace(/\/$/, "");
        await twilioRequest(
          `/v1/Services/${approved.service.sid}`,
          {
            method: "POST",
            body: new URLSearchParams({
              InboundRequestUrl: `${base}/twilio-inbound`,
              InboundMethod: "POST",
            }),
          },
          creds,
        );
        const now = new Date().toISOString(),
          { data: synced, error: registrationError } = await admin
            .from("messaging_registrations")
            .upsert(
              {
                organization_id: organizationId,
                provider_campaign_sid: approved.campaign.sid,
                business_status: "approved",
                brand_status: "approved",
                campaign_status: "approved",
                overall_status: "approved",
                rejection_reason: null,
                submitted_at: approved.campaign.date_created || now,
                approved_at: now,
                last_synced_at: now,
                updated_at: now,
              },
              { onConflict: "organization_id,provider" },
            )
            .select()
            .single();
        if (registrationError) throw registrationError;
        const marketingPatch = await marketingSync(synced, approved.service.sid, creds);
        if (Object.keys(marketingPatch).length)
          await admin.from("messaging_registrations").update(marketingPatch).eq("id", synced.id);
        const { error: settingsError } = await admin
          .from("organization_messaging_settings")
          .update({
            status: "active",
            messaging_service_sid: approved.service.sid,
            inbound_enabled: true,
            outbound_enabled: true,
            provider_last_error: null,
            updated_at: now,
          })
          .eq("organization_id", organizationId);
        if (settingsError) throw settingsError;
        if (!localNumber.provider_number_sid && approved.sender.sid)
          await admin
            .from("organization_phone_numbers")
            .update({ provider_number_sid: approved.sender.sid, updated_at: now })
            .eq("id", localNumber.id);
        await admin.from("messaging_audit_events").insert({
          organization_id: organizationId,
          actor_auth_user_id: user.id,
          event_type: "approved_campaign_synced",
          target_type: "messaging_registration",
          target_id: synced.id,
          metadata: { messaging_service_sid: approved.service.sid },
        });
        return json({ ok: true, registration: synced, settings: { ...settings, status: "active", outbound_enabled: true } });
      }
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
            {},
            creds,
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
      const { data: serviceRow } = await admin
        .from("organization_messaging_settings")
        .select("messaging_service_sid")
        .eq("organization_id", organizationId)
        .maybeSingle();
      Object.assign(next, await marketingSync(registration, serviceRow?.messaging_service_sid, creds));
      if (!("marketing_included" in registration)) {
        // Marketing columns not added yet (SQL not run): leave them out.
        for (const key of Object.keys(next)) if (key.startsWith("marketing_")) delete next[key];
      }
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
      const locked = await setupLocked();
      if (locked) return locked;
      const twilio = await companyTwilio(false);
      if (twilio.paused) return paused();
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
      if (
        registration.provider_campaign_sid ||
        [
          "in_progress",
          "in_review",
          "approved",
          "rejected",
          "action_required",
          "failed",
        ].includes(String(registration.campaign_status || "").toLowerCase())
      )
        return json(
          {
            ok: false,
            error: {
              code: "campaign_already_exists",
              message:
                "This company already has a carrier campaign. Edit and resubmit the existing campaign in Twilio instead of creating a duplicate registration.",
            },
          },
          409,
        );
      const company =
          settings.legal_business_name ||
          organization?.name ||
          "Service company",
        slug = organization?.slug || "company",
        campaignPayload = buildCampaignPayload({
          brandSid: registration.provider_brand_sid,
          messagingServiceSid: settings.messaging_service_sid,
          company,
          slug,
          settings,
        });
      const legalChecks = await Promise.all(
        [
          campaignPayload.privacyPolicyUrl,
          campaignPayload.termsAndConditionsUrl,
          campaignPayload.optInEvidenceUrl,
        ].map(async (url) => {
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
      const termsText = legalChecks[1].text;
      const evidenceText = legalChecks[2].text;
      if (
        legalChecks.some((page) => !page.ok) ||
        !privacyText.includes("privacy policy") ||
        !privacyText.includes("mobile phone") ||
        !privacyText.includes("messaging consent") ||
        !privacyText.includes("third parties or affiliates") ||
        !privacyText.includes("marketing or promotional purposes") ||
        !privacyText.includes("message frequency") ||
        !privacyText.includes("message and data rates") ||
        !termsText.includes("consent is not a condition of purchase") ||
        !termsText.includes("reply") ||
        !evidenceText.includes("unchecked by default") ||
        !evidenceText.includes("consent is not a condition of purchase") ||
        !evidenceText.includes("privacy policy") ||
        !evidenceText.includes("sms terms")
      )
        return json(
          {
            ok: false,
            error: {
              code: "legal_page_not_verifiable",
              message:
                "Campaign submission was blocked because the public Privacy Policy or SMS Terms could not be verified. No request was sent to Twilio.",
            },
          },
          409,
        );
      if (settings.website_url) {
        const websiteResponse = await fetch(settings.website_url, {
          headers: { "user-agent": "ReWash-Compliance-Check/1.0" },
        });
        const websiteHtml = websiteResponse.ok
          ? await websiteResponse.text()
          : "";
        if (
          !websiteResponse.ok ||
          !websiteContainsLegalLinks(
            websiteHtml,
            campaignPayload.privacyPolicyUrl,
            campaignPayload.termsAndConditionsUrl,
          )
        )
          return json(
            {
              ok: false,
              error: {
                code: "business_website_legal_links_missing",
                message:
                  "Campaign submission was blocked because the company website does not link to the same public Privacy Policy and SMS Terms used in the carrier registration. Update the website footer links before submitting.",
              },
            },
            409,
          );
      }
      await admin
        .from("organization_messaging_settings")
        .update({
          opt_in_description: campaignPayload.useCaseOptInDescription,
          updated_at: new Date().toISOString(),
        })
        .eq("organization_id", organizationId);
      console.info(
        "a2p_campaign_initialize",
        JSON.stringify(safeCampaignDiagnostic(organizationId, campaignPayload)),
      );
      const inquiry = await twilioJsonRequest(
        "/v1/A2PCampaignRegistrations",
        campaignPayload,
        twilio.creds,
      );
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
      // This registration covers marketing too ("mixed"). Separate update so a
      // database without the marketing columns yet can't undo the submission.
      const { data: withMarketing } = await admin
        .from("messaging_registrations")
        .update({ marketing_included: true })
        .eq("id", registration.id)
        .select()
        .maybeSingle();
      return json({
        ok: true,
        inquiry: {
          id: inquiry.sessionId || inquiry.inquiryId || inquiry.id,
          session_token: inquiry.sessionToken || inquiry.inquirySessionToken,
        },
        registration: withMarketing || updated,
      });
    }
    if (action === "add_marketing_texts" || action === "switch_to_combined") {
      // For companies registered before marketing was part of every
      // registration. Carriers don't let an approved campaign change use
      // case, and a Messaging Service holds one campaign, so:
      //   1. add_marketing_texts files a combined (service + marketing)
      //      campaign on a new Messaging Service with NO number. The approved
      //      service campaign and the company's number keep working.
      //   2. Once carriers approve it, switch_to_combined moves the company's
      //      one number onto the new service. Service texts and deals then
      //      share one number. The old campaign is removed later (refresh).
      // Both cost ReWash Club Twilio fees, so they need the paid Text
      // marketing add-on (companies with a comped CRM, like Kidds, are free).
      const fail = (code: string, message: string, status = 409) => json({ ok: false, error: { code, message } }, status);
      const [{ data: crmRow }, textBilling] = await Promise.all([
        admin.from("crm_subscriptions").select("exempt").eq("organization_id", organizationId).maybeSingle(),
        admin.from("organization_text_billing").select("status").eq("organization_id", organizationId).maybeSingle(),
      ]);
      if (!addonAccess(textBilling.error ? null : textBilling.data, Boolean(crmRow?.exempt)).ok)
        return fail("addon_needed", addonLabel("addon_needed"), 402);
      const twilio = await companyTwilio(false);
      if (twilio.mode === "closed" || twilio.paused) return paused();
      const creds = twilio.creds;
      const [{ data: settings }, { data: registration }, { data: organization }, { data: mainNumber }] = await Promise.all([
        admin.from("organization_messaging_settings").select("*").eq("organization_id", organizationId).maybeSingle(),
        admin.from("messaging_registrations").select("*").eq("organization_id", organizationId).maybeSingle(),
        admin.from("organizations").select("name,slug,support_email,support_phone").eq("id", organizationId).single(),
        admin.from("organization_phone_numbers").select("*").eq("organization_id", organizationId).eq("is_primary", true).eq("status", "active").maybeSingle(),
      ]);
      if (!registration || !("marketing_included" in registration) || !("replaced_messaging_service_sid" in registration))
        return fail("sql_needed", "Run the text marketing add-on SQL file in Supabase first.");
      if (registration.marketing_included) return json({ ok: true, registration, already: true });
      if (settings?.status !== "active" || !settings?.messaging_service_sid)
        return fail("texting_not_live", "Finish texting setup first. Deals are added once service texting is approved.");
      const audit = (event_type: string, metadata: Record<string, unknown>) =>
        admin.from("messaging_audit_events").insert({
          organization_id: organizationId,
          actor_auth_user_id: user.id,
          event_type,
          target_type: "messaging_registration",
          target_id: registration.id,
          metadata,
        });

      if (action === "switch_to_combined") {
        const newService = registration.marketing_messaging_service_sid as string | null;
        if (!newService || registration.marketing_campaign_status !== "approved")
          return fail("not_approved", "Carriers haven't approved the combined registration yet.");
        if (!mainNumber?.provider_number_sid) return fail("number_not_found", "Couldn't find your texting number.");
        const oldService = settings.messaging_service_sid as string;
        if (oldService !== newService) {
          // A number belongs to one Messaging Service: take it out of the old
          // one, then add it to the new one. If adding fails, put it back.
          await twilioRequest(`/v1/Services/${oldService}/PhoneNumbers/${mainNumber.provider_number_sid}`, { method: "DELETE" }, creds).catch((e) => {
            if (!/20404|not found/i.test(String(e?.message || ""))) throw e;
          });
          try {
            await twilioRequest(`/v1/Services/${newService}/PhoneNumbers`, { method: "POST", body: new URLSearchParams({ PhoneNumberSid: mainNumber.provider_number_sid }) }, creds);
          } catch (error) {
            await twilioRequest(`/v1/Services/${oldService}/PhoneNumbers`, { method: "POST", body: new URLSearchParams({ PhoneNumberSid: mainNumber.provider_number_sid }) }, creds).catch(() => null);
            throw error;
          }
        }
        const now = new Date().toISOString();
        await admin
          .from("organization_messaging_settings")
          .update({ messaging_service_sid: newService, updated_at: now })
          .eq("organization_id", organizationId);
        await admin
          .from("messaging_registrations")
          .update({
            replaced_messaging_service_sid: oldService !== newService ? oldService : registration.replaced_messaging_service_sid,
            replaced_campaign_sid: oldService !== newService ? registration.provider_campaign_sid : registration.replaced_campaign_sid,
            provider_campaign_sid: registration.marketing_campaign_sid,
            marketing_included: true,
            marketing_switched_at: now,
            updated_at: now,
          })
          .eq("id", registration.id);
        await audit("marketing_number_switched", { from_service: oldService, to_service: newService, number: mainNumber.phone_number });
        const { data: fresh } = await admin.from("messaging_registrations").select("*").eq("id", registration.id).single();
        return json({ ok: true, registration: fresh });
      }

      if (["in_review", "approved"].includes(registration.marketing_campaign_status))
        return json({ ok: true, registration, already: true });
      // The brand the service campaign was approved under.
      let brandSid = registration.provider_brand_sid as string | null;
      if (!brandSid) {
        const list = await twilioRequest(`/v1/Services/${settings.messaging_service_sid}/Compliance/Usa2p?PageSize=20`, {}, creds);
        brandSid = (list.compliance || [])[0]?.brand_registration_sid || null;
        if (brandSid) await admin.from("messaging_registrations").update({ provider_brand_sid: brandSid }).eq("id", registration.id);
      }
      if (!brandSid) return fail("brand_missing", "Couldn't find your approved business brand in Twilio. Refresh carrier status in Settings > Communications, then try again.");
      const base = (Deno.env.get("TWILIO_WEBHOOK_BASE_URL") || `${Deno.env.get("SUPABASE_URL")}/functions/v1`).replace(/\/$/, "");
      // 1. A new Messaging Service, set up like the current one, with no number yet.
      let serviceSid = registration.marketing_messaging_service_sid as string | null;
      if (!serviceSid) {
        const service = await twilioRequest(
          "/v1/Services",
          {
            method: "POST",
            body: new URLSearchParams({
              FriendlyName: `ReWash ${organizationId} combined`,
              InboundRequestUrl: `${base}/twilio-inbound`,
              InboundMethod: "POST",
              StatusCallback: `${base}/twilio-status`,
            }),
          },
          creds,
        );
        serviceSid = service.sid as string;
        await admin.from("messaging_registrations").update({ marketing_messaging_service_sid: serviceSid, marketing_campaign_status: "in_progress" }).eq("id", registration.id);
      }
      // 2. The combined campaign under the same brand. A turned-down one is
      // removed and sent again with today's wording.
      let campaignSid = registration.marketing_campaign_sid as string | null;
      if (campaignSid && registration.marketing_campaign_status === "rejected") {
        await twilioRequest(`/v1/Services/${serviceSid}/Compliance/Usa2p/${campaignSid}`, { method: "DELETE" }, creds).catch(() => null);
        campaignSid = null;
      }
      if (!campaignSid) {
        const company = settings.legal_business_name || organization?.name || "Service company";
        const campaign = await twilioRequest(
          `/v1/Services/${serviceSid}/Compliance/Usa2p`,
          {
            method: "POST",
            body: buildMixedCampaignForm({
              brandSid,
              company,
              slug: organization?.slug || "company",
              settings: {
                ...settings,
                contact_phone: settings.contact_phone || organization?.support_phone,
                contact_email: settings.contact_email || organization?.support_email,
              },
            }),
          },
          creds,
        );
        const now = new Date().toISOString();
        await admin
          .from("messaging_registrations")
          .update({ marketing_campaign_sid: campaign.sid, marketing_campaign_status: campaignState(campaign.campaign_status), marketing_submitted_at: now, marketing_rejection_reason: null })
          .eq("id", registration.id);
      }
      await audit("marketing_campaign_submitted", { combined_service: serviceSid, same_number: true });
      const { data: fresh } = await admin.from("messaging_registrations").select("*").eq("id", registration.id).single();
      return json({ ok: true, registration: fresh });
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
