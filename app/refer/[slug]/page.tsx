"use client";
import "../../theme/auth.css";
import "../../agreement/public-agreement.css";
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

// Public referral form: a member shares /refer/<company>?ref=<member number>,
// and the friend leaves their details for the company to follow up.
export default function ReferralPage() {
  const { slug } = useParams<{ slug: string }>();
  const [brand, setBrand] = useState<Brand | null>(null),
    [code, setCode] = useState(""),
    [loading, setLoading] = useState(true),
    [form, setForm] = useState({ name: "", email: "", phone: "" }),
    [busy, setBusy] = useState(false),
    [done, setDone] = useState(false),
    [error, setError] = useState("");
  useEffect(() => {
    setCode(new URLSearchParams(window.location.search).get("ref") || "");
    supabase
      .rpc("get_tenant_brand", { tenant_slug: slug })
      .maybeSingle()
      .then(({ data }) => {
        setBrand((data as Brand) || null);
        if (data) applyBrandColors(data as any);
        setLoading(false);
      });
  }, [slug]);
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    const { error: submitError } = await supabase.rpc("care_submit_referral", {
      p_slug: slug,
      p_code: code,
      p_name: form.name,
      p_email: form.email,
      p_phone: form.phone || null,
    });
    setBusy(false);
    if (submitError)
      return setError(
        submitError.message || "Your details could not be sent. Try again.",
      );
    setDone(true);
  };
  if (loading)
    return (
      <div className="ds-auth-state ds-loading-screen" role="status">
        <span className="ds-spinner" />
        <p>Opening…</p>
      </div>
    );
  if (!brand || !code)
    return (
      <main className="ds-auth-state">
        <div className="ds-auth-card">
          <span className="ds-auth-tag ds-auth-tag-bad">Link problem</span>
          <h2>This referral link is not valid.</h2>
          <p className="ds-auth-sub">Ask the person who shared it to copy their link again.</p>
        </div>
      </main>
    );
  const logo = brand.logo_url ? <img className="ds-auth-logo" src={brand.logo_url} alt={brand.name} /> : <b className="ref-name">{brand.name}</b>;
  if (done)
    return (
      <main className="ds-auth-state">
        <div className="ds-auth-card">
          {logo}
          <span className="ds-auth-tag pa-tag">Details sent</span>
          <h2>Thanks. {brand.name} will be in touch soon.</h2>
          <p className="ds-auth-sub">We got your details and will reach out about the {brand.program_name}.</p>
        </div>
      </main>
    );
  return (
    <main className="ds-auth-state">
      <div className="ds-auth-card">
        {logo}
        <span className="ds-auth-tag pa-tag">Referred by a neighbor</span>
        <h2>A neighbor recommended {brand.name}.</h2>
        <p className="ds-auth-sub">
          Leave your details and {brand.name} will contact you about the {brand.program_name}: regular exterior cleaning for your home.
        </p>
        <form className="ds-auth-form" onSubmit={submit}>
          <label htmlFor="ref-name">Your name</label>
          <input id="ref-name" required autoComplete="name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          <label htmlFor="ref-email">Email</label>
          <input id="ref-email" required type="email" autoComplete="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
          <label htmlFor="ref-phone">Phone (optional)</label>
          <input id="ref-phone" type="tel" autoComplete="tel" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
          <button className="ds-auth-submit" disabled={busy}>{busy ? "Sending…" : "Send my details"}</button>
          {error && <div className="ds-auth-error">{error}</div>}
        </form>
        <p className="ds-auth-help">
          {brand.name} will only use these details to contact you about this service.
          {brand.support_email && <> Questions? <a href={`mailto:${brand.support_email}`}>Contact us</a>.</>}
        </p>
      </div>
      <small className="ref-powered">Powered by ReWash Club</small>
    </main>
  );
}
