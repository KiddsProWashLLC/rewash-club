"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { supabase } from "./supabase";
import "./legal.css";

export default function TenantLegal({
  slug,
  type,
}: {
  slug: string;
  type: "privacy" | "terms";
}) {
  const [brand, setBrand] = useState<any>(null),
    [missing, setMissing] = useState(false);
  useEffect(() => {
    supabase
      .rpc("get_tenant_brand", { tenant_slug: slug })
      .maybeSingle()
      .then(({ data }) => {
        setBrand(data);
        setMissing(!data);
      });
  }, [slug]);
  if (missing)
    return (
      <main className="legal-page">
        <article className="legal-main">
          <h1>Company not found</h1>
          <p className="legal-summary">This legal page is not available.</p>
        </article>
      </main>
    );
  if (!brand)
    return (
      <main className="legal-page">
        <article className="legal-main">
          <p className="legal-kicker">LOADING</p>
        </article>
      </main>
    );
  const company = brand.name,
    phone =
      brand.support_phone || "the number shown in your service communications",
    support = brand.support_email || "support@rewashclub.com";
  return (
    <main className="legal-page">
      <nav className="legal-nav">
        <Link href="/">
          <img src={brand.logo_url || "/rewash-club-logo.png"} alt={company} />
        </Link>
        <div className="legal-nav-links">
          <a href={`mailto:${support}`}>Contact {company}</a>
        </div>
      </nav>
      <article className="legal-main">
        <p className="legal-kicker">{company.toUpperCase()}</p>
        <h1>{type === "privacy" ? "Privacy Policy" : "SMS Terms"}</h1>
        <p className="legal-updated">Effective August 16, 2026</p>
        {type === "privacy" ? (
          <Privacy company={company} support={support} />
        ) : (
          <Terms company={company} support={support} phone={phone} />
        )}
      </article>
      <footer className="legal-footer">
        <small>© 2026 {company}. Powered by ReWash Club.</small>
        <div>
          <Link href={`/legal/${slug}/privacy`}>Privacy</Link>
          <Link href={`/legal/${slug}/sms-terms`}>SMS Terms</Link>
        </div>
      </footer>
    </main>
  );
}
function Privacy({ company, support }: { company: string; support: string }) {
  return (
    <>
      <p className="legal-summary">
        This policy explains how {company} collects, uses, and protects customer
        information, including mobile information used for service
        communications.
      </p>
      <section className="legal-section">
        <h2>Information we collect</h2>
        <p>
          We may collect your name, email, mobile number, service address,
          property and service-plan details, agreement acceptance, communication
          preferences, service photos, and messages exchanged with our team.
        </p>
      </section>
      <section className="legal-section">
        <h2>How information is used</h2>
        <p>
          We use this information to provide services, maintain your account,
          schedule visits, send appointment and work-status notifications,
          respond to support requests, secure our systems, and meet legal
          obligations.
        </p>
      </section>
      <section className="legal-section">
        <h2>Mobile information</h2>
        <div className="legal-callout">
          <p>
            <strong>
              {company} does not sell, rent, or share mobile phone numbers, SMS
              consent records, or text-message opt-in data with third parties or
              affiliates for marketing or promotional purposes.
            </strong>
          </p>
        </div>
        <p>
          Mobile information may be provided only to vendors that help deliver
          messages or operate our service, solely for those purposes. Message
          frequency varies. Message and data rates may apply.
        </p>
      </section>
      <section className="legal-section">
        <h2>Your choices</h2>
        <p>
          Reply <strong>STOP</strong> to opt out of texts or{" "}
          <strong>HELP</strong> for help. Contact{" "}
          <a href={`mailto:${support}`}>{support}</a> to access, correct, or
          request deletion of applicable information.
        </p>
      </section>
      <section className="legal-section">
        <h2>Security and retention</h2>
        <p>
          We use reasonable safeguards and retain information as needed to
          provide services, maintain records, resolve disputes, and comply with
          law. No electronic system can guarantee absolute security.
        </p>
      </section>
    </>
  );
}
function Terms({
  company,
  support,
  phone,
}: {
  company: string;
  support: string;
  phone: string;
}) {
  return (
    <>
      <p className="legal-summary">
        These terms govern service-related text messages sent by {company} to
        customers who have expressly opted in.
      </p>
      <section className="legal-section">
        <h2>Program description</h2>
        <p>
          Messages may include appointment reminders, scheduling changes,
          technician arrival notices, work-started and completion updates,
          service-report links, and replies to support questions. Consent is not
          a condition of purchase.
        </p>
      </section>
      <section className="legal-section">
        <h2>Frequency and charges</h2>
        <p>
          Message frequency varies according to scheduled services and customer
          activity. Message and data rates may apply. Carriers are not liable
          for delayed or undelivered messages.
        </p>
      </section>
      <section className="legal-section">
        <h2>Stop or get help</h2>
        <div className="legal-callout">
          <p>
            Reply <strong>STOP</strong> to unsubscribe. You may receive one
            confirmation text. Reply <strong>HELP</strong> for help, contact{" "}
            <a href={`mailto:${support}`}>{support}</a>, or contact {phone}.
          </p>
        </div>
      </section>
      <section className="legal-section">
        <h2>Privacy</h2>
        <p>
          Mobile phone numbers and SMS consent information are not sold or
          shared with third parties or affiliates for their marketing. See the
          company’s linked Privacy Policy for details.
        </p>
      </section>
    </>
  );
}
