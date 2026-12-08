"use client";
import "../../agreement/public-agreement.css";
import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { supabase } from "../../supabase";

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
      <main className="public-agreement-state">
        <h1>Opening…</h1>
      </main>
    );
  if (!brand || !code)
    return (
      <main className="public-agreement-state">
        <h1>This referral link is not valid.</h1>
        <p>Ask the person who shared it to copy their link again.</p>
      </main>
    );
  if (done)
    return (
      <main className="public-agreement-state success">
        {brand.logo_url && <img src={brand.logo_url} alt={brand.name} />}
        <span>THANK YOU</span>
        <h1>{brand.name} will be in touch soon.</h1>
        <p>
          We received your details and will reach out about the{" "}
          {brand.program_name}.
        </p>
      </main>
    );
  return (
    <main
      className="public-agreement"
      style={
        {
          "--agreement-primary": brand.primary_color || "#0797b4",
          "--agreement-accent": brand.accent_color || "#ef4050",
        } as React.CSSProperties
      }
    >
      <header>
        {brand.logo_url ? (
          <img src={brand.logo_url} alt={brand.name} />
        ) : (
          <b>{brand.name}</b>
        )}
        <span>
          <small>REFERRAL</small>
          <strong>{brand.program_name}</strong>
        </span>
      </header>
      <section className="agreement-public-hero">
        <p>{brand.program_name.toUpperCase()}</p>
        <h1>A neighbor recommended {brand.name}.</h1>
        <span>
          Leave your details and {brand.name} will contact you about recurring
          exterior care for your home.
        </span>
      </section>
      <form className="agreement-public-accept" onSubmit={submit}>
        <label>
          Your name
          <input
            required
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
          />
        </label>
        <label>
          Email
          <input
            required
            type="email"
            value={form.email}
            onChange={(e) => setForm({ ...form, email: e.target.value })}
          />
        </label>
        <label>
          Phone (optional)
          <input
            type="tel"
            value={form.phone}
            onChange={(e) => setForm({ ...form, phone: e.target.value })}
          />
        </label>
        {error && <div className="public-error">{error}</div>}
        <button className="public-accept-button" disabled={busy}>
          {busy ? "Sending…" : "Send my details"}
        </button>
        <small>
          {brand.name} will only use these details to contact you about this
          service.
        </small>
      </form>
      <footer>
        <b>{brand.name}</b>
        <span>Powered by ReWash Club</span>
        {brand.support_email && (
          <a href={`mailto:${brand.support_email}`}>Questions? Contact us</a>
        )}
      </footer>
    </main>
  );
}
