"use client";
import { useEffect, useState } from "react";
import { supabase } from "./supabase";
import { TwilioComplianceEmbed } from "@twilio/twilio-compliance-embed";
import "./communications-settings.css";
import { humanize } from "./theme/ui";
import "./communications-onboarding.css";
import "./communications-contrast.css";
import type { CrmState } from "./crm-billing-settings";
import { textingSetupAccess } from "../supabase/functions/_shared/crm-access.mjs";

const STEPS = ["Business", "Use cases", "Consent", "Number", "Verification"];
const USE_CASES = [
  "Appointment reminders",
  "On-my-way updates",
  "Service follow-up",
  "Two-way customer support",
  "Agreement follow-up",
  "Review requests",
];
const CONSENT = [
  "Website form",
  "Written agreement",
  "Customer-requested text",
  "Existing business relationship",
];
const empty = {
  onboarding_step: 1,
  status: "not_configured",
  legal_business_name: "",
  business_type: "LLC",
  website_url: "",
  street_address: "",
  city: "",
  region: "",
  postal_code: "",
  contact_name: "",
  contact_email: "",
  contact_phone: "",
  messaging_use_cases: [] as string[],
  consent_methods: [] as string[],
  opt_in_description: "",
  sample_messages: [] as string[],
};
const generated = (company: string, slug: string) => ({
  samples: [
    `${company}: Hi [Customer Name], your service visit is scheduled for [Date] at [Time]. Reply STOP to opt out.`,
    `${company}: Your technician is on the way to [Service Address] and should arrive around [Time]. Reply STOP to opt out.`,
    `${company}: Work has started on your [Visit Name] service. We’ll notify you when it is complete. Reply STOP to opt out.`,
    `${company}: Your service visit is complete. View your report and photos at https://app.rewashclub.com/portal/${slug}. Reply STOP to opt out.`,
    `${company}: Your appointment has moved to [New Date] at [New Time]. Reply with questions or STOP to opt out.`,
  ],
  optIn: `Customers opt in while completing a ${company} service agreement online or by using the public SMS opt-in form. The customer enters their mobile number and checks a separate, optional, unchecked box agreeing to receive service-related SMS messages from ${company}. Consent is not a condition of purchase. Message frequency varies. Message and data rates may apply. Reply STOP to opt out or HELP for help. Public SMS opt-in form: https://rewashclub.com/legal/${slug}/sms-opt-in. Privacy Policy: https://rewashclub.com/legal/${slug}/privacy. Terms and Conditions: https://rewashclub.com/legal/${slug}/sms-terms.`,
});
// Columns only the server writes (see supabase/functions/messaging-admin).
const SERVER_OWNED = [
  "status",
  "outbound_enabled",
  "inbound_enabled",
  "messaging_service_sid",
  "provider_campaign_sid",
  "provider_last_error",
  "replaced_campaign_sid",
  "replaced_messaging_service_sid",
  "marketing_included",
  "marketing_switched_at",
  "created_at",
];

export default function CommunicationsSettings({
  organizationId,
  companyName,
  companySlug,
  showToast,
  crm,
  onBilling,
}: {
  organizationId: string;
  companyName: string;
  companySlug: string;
  showToast: (s: string) => void;
  /** The company's ReWash Club plan. Number purchase and carrier registration open only on a paid plan. */
  crm?: CrmState | null;
  onBilling?: () => void;
}) {
  const [form, setForm] = useState<any>({
      ...empty,
      legal_business_name: companyName,
    }),
    [number, setNumber] = useState<any>(null),
    [registration, setRegistration] = useState<any>(null),
    [loading, setLoading] = useState(true),
    [saving, setSaving] = useState(false),
    [area, setArea] = useState(""),
    [taxId, setTaxId] = useState(""),
    [results, setResults] = useState<any[]>([]),
    [providerError, setProviderError] = useState(""),
    [inquiry, setInquiry] = useState<{
      id: string;
      session_token: string;
      kind: "brand" | "campaign";
    } | null>(null);
  useEffect(() => {
    void (async () => {
      const [s, n, r] = await Promise.all([
          supabase
            .from("organization_messaging_settings")
            .select("*")
            .eq("organization_id", organizationId)
            .maybeSingle(),
          supabase
            .from("organization_phone_numbers")
            .select("*")
            .eq("organization_id", organizationId)
            .eq("is_primary", true)
            .neq("status", "released")
            .maybeSingle(),
          supabase
            .from("messaging_registrations")
            .select("*")
            .eq("organization_id", organizationId)
            .maybeSingle(),
        ]),
        base = { ...empty, ...s.data },
        content = generated(
          base.legal_business_name || companyName,
          companySlug,
        );
      setForm({
        ...base,
        messaging_use_cases: base.messaging_use_cases?.length
          ? base.messaging_use_cases
          : [
              "Appointment reminders",
              "On-my-way updates",
              "Service follow-up",
              "Two-way customer support",
              "Agreement follow-up",
            ],
        consent_methods: base.consent_methods?.length
          ? base.consent_methods
          : ["Website form", "Written agreement"],
        sample_messages: base.sample_messages?.length
          ? base.sample_messages
          : content.samples,
        opt_in_description: base.opt_in_description || content.optIn,
      });
      setNumber(n.data);
      setRegistration(r.data);
      setLoading(false);
    })();
  }, [organizationId, companyName, companySlug]);
  const step = Number(form.onboarding_step || 1),
    progress = Math.max(0, Math.min(100, (step / 5) * 100)),
    ready =
      number?.status === "active" &&
      registration?.overall_status === "approved" &&
      form.outbound_enabled;
  // The server refuses too (messaging-admin); this keeps the buttons honest.
  const setup = crm && !crm.platform_owner ? textingSetupAccess(crm.access) : { ok: true, reason: "ok" as const, message: "" },
    setupLocked = !setup.ok,
    trialEnds = crm?.subscription?.trial_ends_at
      ? new Date(crm.subscription.trial_ends_at).toLocaleDateString("en-US", { month: "long", day: "numeric" })
      : null,
    lockedTitle =
      setup.reason === "trial"
        ? "Your texting number is available once your free trial ends"
        : setup.reason === "payment_failed"
          ? "Texting setup is paused until your payment goes through"
          : "Texting number setup is available on a paid plan",
    lockedBody =
      setup.reason === "trial"
        ? `Buying a business number and registering it with phone carriers costs real fees, so it opens when your paid plan starts${crm?.access.has_plan && trialEnds ? ` on ${trialEnds}` : ""}. Want it sooner? Start your plan today in Billing. You can fill in your business details now, and email and the rest of the app work the whole time.`
        : setup.reason === "payment_failed"
          ? "Update your card in Billing and you can pick up right where you left off."
          : "Choose a plan in Billing to get your business number and register it with phone carriers.";
  const toggle = (key: string, value: string) =>
    setForm((f: any) => ({
      ...f,
      [key]: (f[key] || []).includes(value)
        ? f[key].filter((x: string) => x !== value)
        : [...(f[key] || []), value],
    }));
  const save = async (next = step) => {
    setSaving(true);
    // Only the answers typed on this screen. The number, carrier review and
    // on/off columns are written by the server (buying a number, approval);
    // sending the copy loaded with the page would wipe them.
    const profile: Record<string, unknown> = { ...form };
    for (const key of SERVER_OWNED) delete profile[key];
    const payload = {
        ...profile,
        organization_id: organizationId,
        onboarding_step: next,
        ...(!form.status || form.status === "not_configured" ? { status: "draft" } : {}),
        updated_at: new Date().toISOString(),
      },
      { error } = await supabase
        .from("organization_messaging_settings")
        .upsert(payload);
    setSaving(false);
    if (error) {
      showToast(`Communications setup could not be saved: ${error.message}`);
      return false;
    }
    setForm((f: any) => ({ ...f, ...payload }));
    showToast("Communications setup saved.");
    return true;
  };
  const provider = async (action: string, payload: any = {}) => {
    setProviderError("");
    const { data, error } = await supabase.functions.invoke("messaging-admin", {
      body: { action, ...payload },
    });
    if (error || !data?.ok) {
      let detail = data;
      try {
        if (!detail && (error as any)?.context instanceof Response)
          detail = await (error as any).context.clone().json();
      } catch {}
      const message =
        detail?.error?.message || error?.message || "Provider request failed.";
      setProviderError(message);
      return null;
    }
    return data;
  };
  const search = async () => {
    if (!/^\d{3}$/.test(area))
      return setProviderError("Enter a 3-digit area code.");
    const data = await provider("search_numbers", { area_code: area });
    if (data) setResults(data.numbers || []);
  };
  const provision = async (candidate: any) => {
    if (
      !confirm(
        `Purchase ${candidate.friendly_name || candidate.phone_number} for ${companyName}? Twilio charges may apply.`,
      )
    )
      return;
    const data = await provider("provision_number", {
      phone_number: candidate.phone_number,
    });
    if (data) {
      setNumber(data.number);
      setResults([]);
      showToast("Business number provisioned.");
    }
  };
  const autofill = () => {
    const content = generated(
      form.legal_business_name || companyName,
      companySlug,
    );
    setForm({
      ...form,
      messaging_use_cases: [
        "Appointment reminders",
        "On-my-way updates",
        "Service follow-up",
        "Two-way customer support",
        "Agreement follow-up",
      ],
      consent_methods: ["Website form", "Written agreement"],
      sample_messages: content.samples,
      opt_in_description: content.optIn,
    });
    showToast("Campaign answers generated for this company.");
  };
  const startCarrier = async () => {
    if (!(await save(5))) return;
    const data = await provider("start_brand_registration", { tax_id: taxId });
    if (data) {
      setRegistration(data.registration);
      setInquiry({ ...data.inquiry, kind: "brand" });
      setTaxId("");
      showToast("Secure carrier registration opened.");
    }
  };
  const refreshCarrier = async () => {
    const data = await provider("refresh_registration");
    if (data) {
      setRegistration(data.registration);
      if (data.settings) setForm((current: any) => ({ ...current, ...data.settings }));
      showToast(
        data.registration?.overall_status === "approved"
          ? "Twilio approved. Business texting is now active."
          : "Carrier status refreshed.",
      );
    }
  };
  const startCampaign = async () => {
    if (!(await save(5))) return;
    const data = await provider("start_campaign_registration");
    if (data) {
      setRegistration(data.registration);
      setInquiry({ ...data.inquiry, kind: "campaign" });
      showToast("Prefilled campaign review opened.");
    }
  };
  const inquirySubmitted = async () => {
    const kind = inquiry?.kind,
      action =
        kind === "campaign"
          ? "mark_campaign_submitted"
          : "mark_brand_submitted",
      data = await provider(action);
    if (data) {
      setRegistration(data.registration);
      setInquiry(null);
      showToast(
        kind === "campaign"
          ? "Messaging campaign submitted."
          : "Business verification submitted.",
      );
    }
  };
  if (loading)
    return <div className="comm-loading">Loading communications setup…</div>;
  return (
    <section className="comm-settings ds-comm">
      <div className="ds-comm-head">
        <p className="ds-note">Set up one business number and a shared team inbox for texting customers.</p>
        <span className={`ds-pill ${ready ? "ds-pill-ok" : "ds-pill-warn"}`}>
          {ready ? "Texting is live" : humanize(form.status)}
        </span>
      </div>
      <div className="comm-progress">
        <div style={{ width: `${progress}%` }} />
        {STEPS.map((x, i) => (
          <button
            key={x}
            className={step === i + 1 ? "active" : step > i + 1 ? "done" : ""}
            onClick={() => setForm({ ...form, onboarding_step: i + 1 })}
          >
            <b>{step > i + 1 ? "✓" : i + 1}</b>
            <span>{x}</span>
          </button>
        ))}
      </div>
      {setupLocked && !ready && step !== 4 && (
        <div className="comm-notice comm-setup-locked" role="status">
          <b>{lockedTitle}</b>
          <span>{lockedBody}</span>
          {onBilling && (
            <button className="primary" onClick={onBilling}>
              {setup.reason === "trial" ? "Start my plan" : setup.reason === "payment_failed" ? "Update card" : "Choose a plan"}
            </button>
          )}
        </div>
      )}
      {providerError && (
        <div className="comm-alert">
          <b>Action required</b>
          <span>{providerError}</span>
        </div>
      )}
      <div className="comm-layout">
        <article className="comm-card">
          <header>
            <p>Step {step} of 5</p>
            <h2>{STEPS[step - 1]}</h2>
          </header>
          {step === 1 && (
            <div className="comm-grid">
              <Field
                label="Legal business name"
                value={form.legal_business_name}
                set={(v: string) =>
                  setForm({ ...form, legal_business_name: v })
                }
              />
              <label>
                Business type
                <select
                  value={form.business_type}
                  onChange={(e) =>
                    setForm({ ...form, business_type: e.target.value })
                  }
                >
                  <option>LLC</option>
                  <option>Corporation</option>
                  <option>Sole proprietor</option>
                  <option>Partnership</option>
                </select>
              </label>
              <Field
                label="Website"
                value={form.website_url}
                set={(v: string) => setForm({ ...form, website_url: v })}
              />
              <Field
                label="Street address"
                value={form.street_address}
                set={(v: string) => setForm({ ...form, street_address: v })}
              />
              <Field
                label="City"
                value={form.city}
                set={(v: string) => setForm({ ...form, city: v })}
              />
              <Field
                label="State"
                value={form.region}
                set={(v: string) => setForm({ ...form, region: v })}
              />
              <Field
                label="ZIP"
                value={form.postal_code}
                set={(v: string) => setForm({ ...form, postal_code: v })}
              />
              <Field
                label="Authorized contact"
                value={form.contact_name}
                set={(v: string) => setForm({ ...form, contact_name: v })}
              />
              <Field
                label="Contact email"
                value={form.contact_email}
                set={(v: string) => setForm({ ...form, contact_email: v })}
              />
              <Field
                label="Contact phone"
                value={form.contact_phone}
                set={(v: string) => setForm({ ...form, contact_phone: v })}
              />
            </div>
          )}
          {step === 2 && (
            <>
              <div className="comm-autofill">
                <div>
                  <b>Let ReWash prepare this for you</b>
                  <span>
                    We’ll generate the recommended use cases and five compliant
                    samples using this company’s name.
                  </span>
                </div>
                <button className="primary" onClick={autofill}>
                  Auto-fill campaign
                </button>
              </div>
              <p className="comm-help">
                Select every kind of message your team plans to send.
              </p>
              <div className="choice-grid">
                {USE_CASES.map((x) => (
                  <button
                    key={x}
                    className={
                      form.messaging_use_cases.includes(x) ? "selected" : ""
                    }
                    onClick={() => toggle("messaging_use_cases", x)}
                  >
                    <b>{form.messaging_use_cases.includes(x) ? "✓" : "+"}</b>
                    {x}
                  </button>
                ))}
              </div>
              <div className="sample-stack">
                {(form.sample_messages || []).map(
                  (message: string, i: number) => (
                    <label key={i}>
                      Sample message {i + 1}
                      <textarea
                        rows={3}
                        value={message}
                        onChange={(e) => {
                          const next = [...(form.sample_messages || [])];
                          next[i] = e.target.value;
                          setForm({ ...form, sample_messages: next });
                        }}
                      />
                    </label>
                  ),
                )}
              </div>
            </>
          )}
          {step === 3 && (
            <>
              <div className="comm-autofill">
                <div>
                  <b>Company-specific legal pages</b>
                  <span>
                    These public links are ready for carrier review and update
                    automatically with the company brand.
                  </span>
                </div>
              </div>
              <div className="legal-links">
                <a
                  target="_blank"
                  rel="noreferrer"
                  href={`https://rewashclub.com/legal/${companySlug}/sms-opt-in`}
                >
                  Public opt-in example ↗
                </a>
                <a
                  target="_blank"
                  rel="noreferrer"
                  href={`https://rewashclub.com/legal/${companySlug}/privacy`}
                >
                  Privacy Policy ↗
                </a>
                <a
                  target="_blank"
                  rel="noreferrer"
                  href={`https://rewashclub.com/legal/${companySlug}/sms-terms`}
                >
                  SMS Terms ↗
                </a>
              </div>
              <p className="comm-help">
                Document how customers give permission to receive texts.
              </p>
              <div className="choice-grid">
                {CONSENT.map((x) => (
                  <button
                    key={x}
                    className={
                      form.consent_methods.includes(x) ? "selected" : ""
                    }
                    onClick={() => toggle("consent_methods", x)}
                  >
                    <b>{form.consent_methods.includes(x) ? "✓" : "+"}</b>
                    {x}
                  </button>
                ))}
              </div>
              <label>
                Opt-in flow
                <textarea
                  rows={8}
                  value={form.opt_in_description || ""}
                  onChange={(e) =>
                    setForm({ ...form, opt_in_description: e.target.value })
                  }
                />
              </label>
              <div className="comm-notice">
                ReWash stores customer consent and opt-out status. Every
                automated template identifies the sender and supports STOP and
                HELP.
              </div>
            </>
          )}
          {step === 4 && (
            <>
              {number ? (
                <div className="number-owned">
                  <small>PRIMARY BUSINESS NUMBER</small>
                  <h2>{number.formatted_number || number.phone_number}</h2>
                  <span>
                    {number.status} · SMS{" "}
                    {number.capabilities?.sms ? "enabled" : "pending"}
                  </span>
                </div>
              ) : setupLocked ? (
                <div className="comm-notice comm-setup-locked">
                  <b>{lockedTitle}</b>
                  <span>
                    {setup.reason === "trial"
                      ? "Your business number is picked here once your paid plan starts."
                      : lockedBody}
                  </span>
                  {onBilling && (
                    <button className="primary" onClick={onBilling}>
                      Go to Billing
                    </button>
                  )}
                </div>
              ) : (
                <>
                  <p className="comm-help">
                    Search for a local number. Nothing is purchased until you
                    choose a number and confirm.
                  </p>
                  <div className="number-search">
                    <input
                      inputMode="numeric"
                      maxLength={3}
                      placeholder="Area code"
                      value={area}
                      onChange={(e) =>
                        setArea(e.target.value.replace(/\D/g, ""))
                      }
                    />
                    <button className="primary" onClick={search}>
                      Search numbers
                    </button>
                  </div>
                  <div className="number-results">
                    {results.map((n) => (
                      <article key={n.phone_number}>
                        <div>
                          <b>{n.friendly_name || n.phone_number}</b>
                          <span>
                            {[n.locality, n.region].filter(Boolean).join(", ")}
                          </span>
                        </div>
                        <button onClick={() => provision(n)}>
                          Choose number
                        </button>
                      </article>
                    ))}
                  </div>
                </>
              )}
            </>
          )}
          {step === 5 && (
            <div className="verification">
              <Status
                label="Business profile"
                value={registration?.business_status || "not started"}
              />
              <Status
                label="Brand review"
                value={registration?.brand_status || "not started"}
              />
              <Status
                label="Messaging campaign"
                value={registration?.campaign_status || "not started"}
              />
              <Status
                label="Business number"
                value={number?.status || "not selected"}
              />
              {registration?.rejection_reason && (
                <div className="comm-alert">
                  <b>Action required</b>
                  <span>{registration.rejection_reason}</span>
                </div>
              )}
              {number && !registration && (
                <div className="comm-notice">
                  <b>Already approved by Twilio?</b>
                  <p>
                    Connect this number to its approved Messaging Service and
                    turn on texting without submitting another campaign.
                  </p>
                  <button className="primary" onClick={refreshCarrier}>
                    Connect approved Twilio campaign
                  </button>
                </div>
              )}
              {!registration?.submitted_at && (
                <div className="ein-card">
                  <label>
                    Federal EIN
                    <input
                      inputMode="numeric"
                      autoComplete="off"
                      placeholder="XX-XXXXXXX"
                      value={taxId}
                      onChange={(e) => setTaxId(e.target.value)}
                    />
                  </label>
                  <small>
                    Sent securely to Twilio when you continue. ReWash does not
                    store the full EIN.
                  </small>
                  <button
                    className="primary"
                    onClick={startCarrier}
                    disabled={
                      setupLocked ||
                      !number ||
                      !form.messaging_use_cases.length ||
                      !form.consent_methods.length ||
                      !form.opt_in_description.trim()
                    }
                  >
                    Open prefilled carrier form →
                  </button>
                </div>
              )}
              {registration?.submitted_at && (
                <>
                  <button onClick={refreshCarrier}>
                    Refresh carrier status
                  </button>
                  {registration.brand_status === "approved" &&
                    !["in_progress", "in_review", "approved"].includes(
                      registration.campaign_status,
                    ) && (
                      <button className="primary" onClick={startCampaign} disabled={setupLocked}>
                        Open prefilled campaign form →
                      </button>
                    )}
                </>
              )}
              <p className="comm-fine">
                Messaging stays disabled until business, brand, and campaign
                reviews are approved.
              </p>
            </div>
          )}
          <footer>
            <button
              disabled={step === 1}
              onClick={() => setForm({ ...form, onboarding_step: step - 1 })}
            >
              Back
            </button>
            {step < 5 && (
              <button
                className="primary"
                disabled={saving}
                onClick={() => save(step + 1)}
              >
                {saving ? "Saving…" : "Save & continue"}
              </button>
            )}
          </footer>
        </article>
        <aside className="comm-summary">
          <p className="eyebrow">Setup status</p>
          <h2>{ready ? "Ready to text" : "Complete your setup"}</h2>
          <dl>
            <div>
              <dt>Company</dt>
              <dd>{form.legal_business_name || "Not added"}</dd>
            </div>
            <div>
              <dt>Use cases</dt>
              <dd>{form.messaging_use_cases.length || 0} selected</dd>
            </div>
            <div>
              <dt>Consent</dt>
              <dd>{form.consent_methods.length ? "Documented" : "Needed"}</dd>
            </div>
            <div>
              <dt>Legal pages</dt>
              <dd>Ready</dd>
            </div>
            <div>
              <dt>Number</dt>
              <dd>
                {number?.formatted_number ||
                  number?.phone_number ||
                  "Not selected"}
              </dd>
            </div>
            <div>
              <dt>Registration</dt>
              <dd>
                {registration?.overall_status?.replaceAll("_", " ") ||
                  "Not started"}
              </dd>
            </div>
          </dl>
          <p>
            Only company owners and admins can manage messaging setup or
            purchase a number.
          </p>
        </aside>
      </div>
      {inquiry && (
        <div
          className="compliance-modal"
          role="dialog"
          aria-modal="true"
          aria-label="Carrier business verification"
        >
          <div className="compliance-modal-head">
            <div>
              <p className="eyebrow">SECURE CARRIER FORM</p>
              <h2>Verify {form.legal_business_name}</h2>
            </div>
            <button
              aria-label="Close carrier form"
              onClick={() => setInquiry(null)}
            >
              ×
            </button>
          </div>
          <TwilioComplianceEmbed
            className="compliance-embed"
            inquiryId={inquiry.id}
            inquirySessionToken={inquiry.session_token}
            onInquirySubmitted={inquirySubmitted}
            onComplete={() => setInquiry(null)}
            onCancel={() => setInquiry(null)}
            onError={() =>
              setProviderError(
                "The carrier form could not load. Please try again.",
              )
            }
          />
        </div>
      )}
    </section>
  );
}
function Field({
  label,
  value,
  set,
}: {
  label: string;
  value: string;
  set: (v: string) => void;
}) {
  return (
    <label>
      {label}
      <input value={value || ""} onChange={(e) => set(e.target.value)} />
    </label>
  );
}
function Status({ label, value }: { label: string; value: string }) {
  const ok = ["approved", "active"].includes(value);
  return (
    <div className={`verify-row ${ok ? "ok" : ""}`}>
      <span>{ok ? "✓" : "○"}</span>
      <b>{label}</b>
      <em>{value.replaceAll("_", " ")}</em>
    </div>
  );
}
