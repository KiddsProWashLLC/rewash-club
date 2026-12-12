import Link from "next/link";
import "./legal.css";
import { verbalScript } from "../supabase/functions/_shared/a2p-campaign.mjs";

export default function TenantLegal({
  slug,
  type,
  brand,
}: {
  slug: string;
  type: "privacy" | "terms";
  brand: any;
}) {
  if (!brand)
    return (
      <main className="legal-page">
        <article className="legal-main">
          <h1>Company not found</h1>
          <p className="legal-summary">This legal page is not available.</p>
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
          <img src={brand.logo_url || "/rewash-club-mark.png"} alt={company} />
        </Link>
        <div className="legal-nav-links">
          <a href={`mailto:${support}`}>Contact {company}</a>
        </div>
      </nav>
      <article className="legal-main">
        <p className="legal-kicker">{company.toUpperCase()}</p>
        <h1>{type === "privacy" ? "Privacy Policy" : "SMS Terms and Conditions"}</h1>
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

export function TenantSmsOptIn({ slug, brand }: { slug: string; brand: any }) {
  if (!brand)
    return (
      <main className="legal-page">
        <article className="legal-main">
          <h1>Company not found</h1>
        </article>
      </main>
    );
  const company = brand.name;
  return (
    <main className="legal-page">
      <nav className="legal-nav">
        <a href={brand.website_url || "/"}>
          <img src={brand.logo_url || "/rewash-club-mark.png"} alt={company} />
        </a>
        <div className="legal-nav-links">
          <a href={`/legal/${slug}/privacy`}>Privacy Policy</a>
          <a href={`/legal/${slug}/sms-terms`}>SMS Terms</a>
        </div>
      </nav>
      <article className="legal-main">
        <p className="legal-kicker">{company.toUpperCase()}</p>
        <h1>SMS opt-in example</h1>
        <p className="legal-summary">
          This public example shows carrier reviewers exactly how customers can
          optionally consent to service-related text messages while accepting a
          private service agreement. It does not collect or submit information.
        </p>
        <section className="legal-section sms-evidence-card">
          <h2>Service agreement contact information</h2>
          <label>
            Mobile number
            <input
              type="tel"
              placeholder="(555) 555-5555"
              disabled
              aria-label="Example mobile number"
            />
          </label>
          <label className="sms-evidence-consent">
            <input type="checkbox" disabled />
            <span>
              I agree to receive service-related text messages from {company},
              including appointment reminders, scheduling changes, technician
              arrival notices, work-status updates, report links, and support
              replies. Message frequency varies. Message and data rates may
              apply. Reply STOP to opt out or HELP for help. Consent is not a
              condition of purchase.
            </span>
          </label>
          <p>
            Review the <a href={`/legal/${slug}/privacy`}>Privacy Policy</a> and{" "}
            <a href={`/legal/${slug}/sms-terms`}>SMS Terms</a>.
          </p>
          <div className="legal-callout">
            <p>
              <strong>
                The SMS checkbox is separate, optional, and unchecked by
                default.
              </strong>{" "}
              Customers may accept the service agreement without consenting to
              texts.
            </p>
          </div>
        </section>
        <section className="legal-section">
          <h2>Estimates and invoices a customer asks for</h2>
          <p>
            When a customer asks {company} for a quote or a bill by phone or in
            person and gives their mobile number to receive it by text, staff
            read this script word for word and send only after the customer
            says yes:
          </p>
          <blockquote className="legal-script">&quot;{verbalScript(company)}&quot;</blockquote>
          <p>
            Staff record that yes in the app before sending. Only that one
            estimate or invoice link is sent, and it ends with &quot;Reply STOP
            to opt out.&quot; It does not sign the customer up for other texts,
            and nothing is sent to a number that replied STOP. Consent to
            marketing texts is never taken by phone or in person.
          </p>
          <p>
            When approving an estimate online, customers also see a separate,
            optional, unchecked box: &quot;Text me updates about this work (on
            my way, job done, scheduling). Message frequency varies. Message and
            data rates may apply. Reply STOP to opt out, HELP for help. Not
            required to approve.&quot;
          </p>
        </section>
        <section className="legal-section sms-evidence-card">
          <h2>Deals and seasonal reminders (marketing texts)</h2>
          <p>
            Marketing texts have their own consent, separate from service texts.
            On an estimate, a service agreement or in the customer portal,
            customers see a second, optional box that is unchecked by default:
          </p>
          <label className="sms-evidence-consent">
            <input type="checkbox" disabled />
            <span>
              Optional: text me occasional deals and seasonal reminders from{" "}
              {company}. Up to 4 msgs/mo. Message and data rates may apply.
              Reply STOP to opt out. Consent is not a condition of purchase.
            </span>
          </label>
          <p>
            Customers who already agreed to service texts may get one
            invitation: &quot;{company}: Want occasional deals and seasonal
            reminders by text? Reply Y to join. Up to 4 msgs/mo. Msg &amp; data
            rates may apply. Reply STOP to opt out.&quot; Only customers who
            reply Y get marketing texts. Every marketing text starts with{" "}
            {company}&apos;s name, ends with &quot;Reply STOP to opt out,&quot;
            and is sent between 8 AM and 9 PM.
          </p>
        </section>
      </article>
      <footer className="legal-footer">
        <small>© 2026 {company}. Powered by ReWash Club.</small>
        <div>
          <a href={`/legal/${slug}/privacy`}>Privacy</a>
          <a href={`/legal/${slug}/sms-terms`}>SMS Terms</a>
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
              We do not share, sell, or otherwise provide your mobile phone
              number or messaging consent information to any third parties or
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
        These terms govern service-related text messages, and marketing text
        messages for customers who separately chose them, sent by {company} to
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
        <h2>Deals and seasonal reminders</h2>
        <p>
          Customers who separately opt in to marketing texts (by ticking the
          optional deals box or replying Y to our invitation) may also receive
          occasional promotional offers and seasonal service reminders, up to 4
          messages per month. Marketing consent is separate from service texts,
          is never required to buy, and can be turned off any time by replying
          STOP or in the customer portal.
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
