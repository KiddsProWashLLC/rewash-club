"use client";
import "../../theme/auth.css";
import "../../agreement/public-agreement.css";
import "../../leads.css";
import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { supabase } from "../../supabase";
import { applyBrandColors } from "../../tenant-brand";

type Brand = {
  name: string;
  program_name: string;
  logo_url: string | null;
  primary_color: string | null;
  accent_color: string | null;
  support_email: string | null;
};
type FormInfo = { enabled: boolean; intro: string | null; services: string[]; offers_plans: boolean };

const EMPTY = { first_name: "", last_name: "", email: "", phone: "", address: "", city: "", state: "", zip: "", square_feet: "", message: "", website: "" };

// Public quote request form: a company links /quote/<company> from its
// website, Facebook page or Google profile (?source=Facebook records where
// the lead came from; ?embed=1 drops the page background for an iframe).
// Each request becomes a New lead on the company's Leads screen.
export default function QuoteRequestPage() {
  const { slug } = useParams<{ slug: string }>();
  const [brand, setBrand] = useState<Brand | null>(null),
    [info, setInfo] = useState<FormInfo | null>(null),
    [loading, setLoading] = useState(true),
    [source, setSource] = useState(""),
    [embed, setEmbed] = useState(false),
    [form, setForm] = useState(EMPTY),
    [services, setServices] = useState<string[]>([]),
    [smsConsent, setSmsConsent] = useState(false),
    [busy, setBusy] = useState(false),
    [done, setDone] = useState(false),
    [error, setError] = useState("");
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    Promise.all([
      supabase.rpc("get_tenant_brand", { tenant_slug: slug }).maybeSingle(),
      supabase.rpc("care_quote_form", { p_slug: slug }),
    ]).then(([b, f]) => {
      setSource((params.get("source") || params.get("utm_source") || "").slice(0, 40));
      setEmbed(params.get("embed") === "1" || window.self !== window.top);
      setBrand((b.data as Brand) || null);
      if (b.data) applyBrandColors({ primary_color: (b.data as Brand).primary_color || "", accent_color: (b.data as Brand).accent_color || "" });
      setInfo((f.data as FormInfo) || null);
      setLoading(false);
    });
  }, [slug]);
  const set = (k: keyof typeof EMPTY, v: string) => setForm((f) => ({ ...f, [k]: v }));
  const toggle = (name: string) => setServices((s) => (s.includes(name) ? s.filter((x) => x !== name) : [...s, name]));
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError("");
    if (form.phone.replace(/\D/g, "").length < 10) return setError("Enter a phone number we can reach you at.");
    setBusy(true);
    const { error: submitError } = await supabase.rpc("care_submit_quote_request", {
      p_slug: slug,
      p_payload: { ...form, services, sms_consent: smsConsent, source },
    });
    setBusy(false);
    if (submitError) return setError(submitError.message || "Your request could not be sent. Try again.");
    setDone(true);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };
  const mainClass = `ds-auth-state${embed ? " qf-embed" : ""}`;
  if (loading)
    return (
      <div className="ds-auth-state ds-loading-screen" role="status">
        <span className="ds-spinner" />
        <p>Opening…</p>
      </div>
    );
  if (!brand || !info)
    return (
      <main className={mainClass}>
        <div className="ds-auth-card">
          <span className="ds-auth-tag ds-auth-tag-bad">Link problem</span>
          <h2>This quote form link is not valid.</h2>
          <p className="ds-auth-sub">Check the link on the company&apos;s website, or contact them directly.</p>
        </div>
      </main>
    );
  // eslint-disable-next-line @next/next/no-img-element -- company logos come from Supabase storage
  const logo = brand.logo_url ? <img className="ds-auth-logo" src={brand.logo_url} alt={brand.name} /> : <b className="ref-name">{brand.name}</b>;
  const contact = brand.support_email && (
    <>
      {" "}
      Questions? <a href={`mailto:${brand.support_email}`}>Email {brand.name}</a>.
    </>
  );
  if (!info.enabled)
    return (
      <main className={mainClass}>
        <div className="ds-auth-card qf-card">
          {logo}
          <h2>{brand.name} isn&apos;t taking quote requests online right now.</h2>
          <p className="ds-auth-sub">Please reach out to them directly.{contact}</p>
        </div>
      </main>
    );
  if (done)
    return (
      <main className={mainClass}>
        <div className="ds-auth-card qf-card">
          {logo}
          <span className="ds-auth-tag pa-tag">Request sent</span>
          <h2>Thanks, {form.first_name.trim() || "we got it"}. {brand.name} will be in touch soon.</h2>
          <p className="ds-auth-sub">
            We got your request{services.length ? ` for ${services.join(", ").toLowerCase()}` : ""} and will reach out
            {form.phone ? " by phone or text" : ""} with your quote.
          </p>
        </div>
        {!embed && <small className="ref-powered">Powered by ReWash Club</small>}
      </main>
    );
  return (
    <main className={mainClass}>
      <div className="ds-auth-card qf-card">
        {logo}
        <span className="ds-auth-tag pa-tag">Free quote</span>
        <h2>Request a quote from {brand.name}</h2>
        <p className="ds-auth-sub">
          {info.intro?.trim() || `Tell us about your property and ${brand.name} will send you a free quote, usually within one business day.`}
        </p>
        <form className="ds-auth-form qf-form" onSubmit={submit}>
          {info.services.length > 0 && (
            <fieldset className="qf-services">
              <legend>What do you need cleaned?</legend>
              {info.services.map((name) => (
                <label key={name} className="qf-service">
                  <input type="checkbox" checked={services.includes(name)} onChange={() => toggle(name)} />
                  {name}
                </label>
              ))}
            </fieldset>
          )}
          <div className="qf-two">
            <div>
              <label htmlFor="qf-first">First name</label>
              <input id="qf-first" required autoComplete="given-name" value={form.first_name} onChange={(e) => set("first_name", e.target.value)} />
            </div>
            <div>
              <label htmlFor="qf-last">Last name</label>
              <input id="qf-last" required autoComplete="family-name" value={form.last_name} onChange={(e) => set("last_name", e.target.value)} />
            </div>
          </div>
          <div className="qf-two">
            <div>
              <label htmlFor="qf-phone">Mobile phone</label>
              <input id="qf-phone" required type="tel" autoComplete="tel" value={form.phone} onChange={(e) => set("phone", e.target.value)} />
            </div>
            <div>
              <label htmlFor="qf-email">Email</label>
              <input id="qf-email" required type="email" autoComplete="email" value={form.email} onChange={(e) => set("email", e.target.value)} />
            </div>
          </div>
          <label htmlFor="qf-address">Property address</label>
          <input id="qf-address" required autoComplete="address-line1" value={form.address} onChange={(e) => set("address", e.target.value)} />
          <div className="qf-three">
            <div>
              <label htmlFor="qf-city">City</label>
              <input id="qf-city" required autoComplete="address-level2" value={form.city} onChange={(e) => set("city", e.target.value)} />
            </div>
            <div>
              <label htmlFor="qf-state">State</label>
              <input id="qf-state" autoComplete="address-level1" value={form.state} onChange={(e) => set("state", e.target.value)} />
            </div>
            <div>
              <label htmlFor="qf-zip">ZIP</label>
              <input id="qf-zip" inputMode="numeric" autoComplete="postal-code" value={form.zip} onChange={(e) => set("zip", e.target.value)} />
            </div>
          </div>
          <label htmlFor="qf-size">Home size in sq ft (optional)</label>
          <input id="qf-size" inputMode="numeric" placeholder="e.g. 2,400" value={form.square_feet} onChange={(e) => set("square_feet", e.target.value)} />
          <label htmlFor="qf-message">Anything we should know? (optional)</label>
          <textarea
            id="qf-message"
            className="qf-textarea"
            rows={3}
            maxLength={2000}
            placeholder="e.g. Two-story house, green on the north side, also the back deck"
            value={form.message}
            onChange={(e) => set("message", e.target.value)}
          />
          <div className="qf-hp" aria-hidden="true">
            <label htmlFor="qf-website">Website</label>
            <input id="qf-website" tabIndex={-1} autoComplete="off" value={form.website} onChange={(e) => set("website", e.target.value)} />
          </div>
          <label className="qf-optin">
            <input type="checkbox" checked={smsConsent} onChange={(e) => setSmsConsent(e.target.checked)} />
            <span>
              Optional: text me about my quote and this work at the number above (quote, scheduling, on my way, job done). Message frequency varies.
              Message and data rates may apply. Reply STOP to opt out, HELP for help. Not required to get a quote. See our{" "}
              <a href={`/legal/${slug}/sms-terms`} target="_blank" rel="noreferrer">
                SMS terms
              </a>{" "}
              and{" "}
              <a href={`/legal/${slug}/privacy`} target="_blank" rel="noreferrer">
                privacy policy
              </a>
              .
            </span>
          </label>
          <button className="ds-auth-submit" disabled={busy}>
            {busy ? "Sending…" : "Request my free quote"}
          </button>
          {error && <div className="ds-auth-error">{error}</div>}
        </form>
        <p className="ds-auth-help">
          {brand.name} only uses these details to contact you about your quote.{contact}
        </p>
      </div>
      {!embed && <small className="ref-powered">Powered by ReWash Club</small>}
    </main>
  );
}
