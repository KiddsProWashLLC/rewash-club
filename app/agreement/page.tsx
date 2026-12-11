"use client";
import "../theme/design-system.css";
import "../theme/portal.css";
import "../theme/auth.css";
import "./public-agreement.css";
import { useEffect, useState } from "react";
import { Icon } from "../theme/icons";
import { StatusPill } from "../theme/ui";
import { applyBrandColors } from "../tenant-brand";
import { supabase } from "../supabase";
import { billingSummary, termsParagraphs, usedQuarterCaption, usedQuarters } from "../plan-helpers";
import "../payments.css";
import { billingCall, cardLabel, cents, longDate, takeCheckoutReturn, type BillingState } from "../payments";
const money = (n: any) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(
    Number(n || 0),
  );
export default function PublicAgreement() {
  const [token, setToken] = useState(""),
    [data, setData] = useState<any>(null),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(true),
    [busy, setBusy] = useState(false),
    [accepted, setAccepted] = useState(false),
    [declining, setDeclining] = useState(false),
    [declined, setDeclined] = useState(false),
    [declineReason, setDeclineReason] = useState(""),
    [acceptanceWarning, setAcceptanceWarning] = useState(""),
    [name, setName] = useState(""),
    [agree, setAgree] = useState(false),
    [sms, setSms] = useState(false),
    [dealsText, setDealsText] = useState(false),
    [dealsEmail, setDealsEmail] = useState(false),
    [phone, setPhone] = useState(""),
    [pay, setPay] = useState<BillingState | null>(null),
    [payStep, setPayStep] = useState<"" | "card" | "done">(""),
    [payBusy, setPayBusy] = useState(false),
    [payError, setPayError] = useState("");
  const loadPay = async (value: string) => {
    const { data } = await billingCall<BillingState>({ action: "status", token: value });
    if (data) setPay(data);
    return data || null;
  };
  useEffect(() => {
    const value =
      new URLSearchParams(window.location.search).get("token") || "";
    setToken(value);
    void (async () => {
      const { data, error } = await supabase.functions.invoke(
        "public-agreement",
        { body: { token: value, action: "view" } },
      );
      if (error || data?.error)
        setError(
          data?.error || error?.message || "Agreement could not be opened.",
        );
      else {
        setData(data);
        if (data.organization) applyBrandColors(data.organization);
        setName(`${data.member.first_name} ${data.member.last_name}`);
        setPhone(data.member.phone || "");
        // Back from Stripe Checkout?
        const back = takeCheckoutReturn();
        if (back?.result === "done" && back.sessionId) {
          const done = await billingCall({ action: "confirm", token: value, session_id: back.sessionId });
          if (done.error) setPayError(`Your card was saved, but setup isn't finished: ${done.error}`);
          setAccepted(true);
          setPayStep(done.error ? "card" : "done");
        } else if (back?.result === "cancelled" && data.agreement.status === "accepted") {
          setAccepted(true);
          setPayStep("card");
          setPayError("No card was added yet.");
        }
        await loadPay(value);
      }
      setLoading(false);
    })();
  }, []);
  const accept = async () => {
    if (!agree) return setError("Check the agreement box before accepting.");
    setBusy(true);
    setError("");
    const { data: result, error } = await supabase.functions.invoke(
      "public-agreement",
      {
        body: {
          token,
          action: "accept",
          name,
          sms_opt_in: sms,
          marketing_sms_opt_in: dealsText,
          marketing_email_opt_in: dealsEmail,
          mobile_phone: phone,
          origin: window.location.origin,
        },
      },
    );
    setBusy(false);
    let failure = result?.error || error?.message || "";
    if (error && "context" in error) {
      try {
        const details = await (error as any).context.json();
        failure = details?.error || failure;
      } catch {}
    }
    if (error || result?.error)
      return setError(failure || "Agreement could not be accepted.");
    setAcceptanceWarning(result?.warning || "");
    const billing = await loadPay(token);
    if (billing?.needs_card) setPayStep("card");
    setAccepted(true);
  };
  const addCard = async () => {
    setPayBusy(true);
    setPayError("");
    const { data: result, error } = await billingCall<{ url: string }>({ action: "checkout", token, origin: window.location.origin });
    if (error || !result?.url) {
      setPayBusy(false);
      return setPayError(error || "The secure card page could not be opened.");
    }
    window.location.assign(result.url);
  };
  const decline = async () => {
    setBusy(true);
    setError("");
    const { data: result, error } = await supabase.functions.invoke(
      "public-agreement",
      { body: { token, action: "decline", reason: declineReason } },
    );
    setBusy(false);
    let failure = result?.error || error?.message || "";
    if (error && "context" in error) {
      try {
        const details = await (error as any).context.json();
        failure = details?.error || failure;
      } catch {}
    }
    if (error || result?.error || !result?.declined)
      return setError(failure || "Agreement could not be declined.");
    setDeclined(true);
  };
  const State = ({ tag, bad, title, copy, children }: { tag?: string; bad?: boolean; title: string; copy?: string; children?: React.ReactNode }) => (
    <main className="ds-auth-state">
      <div className="ds-auth-card">
        {data?.organization?.logo_url && <img className="ds-auth-logo" src={data.organization.logo_url} alt={data.organization.name} />}
        {tag && <span className={`ds-auth-tag pa-tag${bad ? " ds-auth-tag-bad" : ""}`}>{tag}</span>}
        <h2>{title}</h2>
        {copy && <p className="ds-auth-sub">{copy}</p>}
        {children}
      </div>
    </main>
  );
  if (loading)
    return (
      <div className="ds-auth-state ds-loading-screen" role="status">
        <span className="ds-spinner" />
        <p>Opening your agreement…</p>
      </div>
    );
  if (error && !data)
    return <State tag="Link problem" bad title="We could not open this agreement." copy={error} />;
  if (accepted && payStep === "card" && pay)
    return (
      <State
        tag="One last step"
        title={`Add a card to start your plan, ${data.member.first_name}.`}
        copy={`${data.organization.name} uses Stripe to take payments securely. Your card details never touch this site.`}
      >
        <div className="pay-due">
          {pay.plan.setup_cents > 0 && (
            <div>
              <b>{cents(pay.plan.setup_cents)}</b> charged today for your first payment.
            </div>
          )}
          {pay.plan.setup_paid && (
            <div>
              Your first payment of <b>{cents(pay.plan.plan_setup_cents || 0)}</b> is already paid. Nothing is charged today.
            </div>
          )}
          {pay.plan.recurring_cents > 0 && (
            <div>
              {pay.plan.setup_cents > 0 || pay.plan.setup_paid ? "Then " : ""}
              <b>{cents(pay.plan.recurring_cents)}</b> per {pay.plan.period}
              {pay.plan.recurring_starts_now ? ", starting today." : ` starting ${longDate(pay.plan.first_recurring_on)}.`}
            </div>
          )}
        </div>
        {payError && <div className="ds-alert-bad">{payError}</div>}
        <button className="ds-auth-submit" disabled={payBusy} onClick={() => void addCard()}>
          {payBusy ? "Opening secure page…" : "Add card securely"}
        </button>
        <button className="ds-auth-secondary" disabled={payBusy} onClick={() => setPayStep("")}>
          I&apos;ll do this later
        </button>
      </State>
    );
  if (accepted && payStep === "done")
    return (
      <State
        tag="You're all set"
        title={`Welcome to ${data.organization.program_name}, ${data.member.first_name}.`}
        copy="Your agreement is signed and your card is on file. We emailed you a link to set your portal password, where you can see your visits and payments."
      >
        {pay?.billing?.card_last4 && (
          <p className="pay-card-done">
            {cardLabel(pay.billing)} saved.
            {pay.billing.next_payment_on ? ` Next charge ${longDate(pay.billing.next_payment_on)}.` : ""}
          </p>
        )}
        <a className="ds-auth-submit" href={`/portal/${data.organization.slug}`}>Go to your portal</a>
      </State>
    );
  if (accepted)
    return (
      <State
        tag="Agreement accepted"
        title={`Welcome to ${data.organization.program_name}, ${data.member.first_name}.`}
        copy={
          acceptanceWarning ||
          (sms
            ? "We emailed and texted you a secure link to set your password. Set it once, then sign in with your email and password whenever you come back."
            : "We emailed you a secure link to set your password. Set it once, then sign in with your email and password whenever you come back.")
        }
      >
        {pay?.needs_card && (
          <p className="ds-note">You can add your card any time from the Agreement page in your portal.</p>
        )}
        <a className="ds-auth-submit" href={`/portal/${data.organization.slug}`}>Go to your portal</a>
      </State>
    );
  if (declined)
    return (
      <State
        tag="Agreement declined"
        title={`Thanks for letting us know, ${data.member.first_name}.`}
        copy={`${data.organization.name} has been told. If you change your mind, contact them and they can send a new agreement.`}
      >
        {data.organization.support_email && <a className="ds-auth-secondary" href={`mailto:${data.organization.support_email}`}>Contact {data.organization.name}</a>}
      </State>
    );
  const a = data.agreement,
    o = data.organization,
    m = data.member,
    p = data.property,
    schedule = a.service_schedule || {},
    billing = billingSummary(a),
    labels = [0, 1, 2, 3].map((i) => schedule?._labels?.[i] || `Q${i + 1}`),
    quarters = usedQuarters(schedule),
    services = Object.entries(schedule).filter(([service, visits]) => service !== "_labels" && Array.isArray(visits)) as [string, number[]][],
    mark = String(o.name || "").split(/\s+/).map((w: string) => w[0]).join("").slice(0, 2).toUpperCase(),
    open = ["sent", "viewed"].includes(a.status);
  return (
    <main className="app-shell pa">
      <div className="pa-wrap page">
        <article className="ds-card mp-doc">
          <header className="mp-doc-head">
            <div className="mp-doc-brand">
              {o.logo_url ? <img src={o.logo_url} alt={o.name} /> : <span className="ds-brand-mark">{mark}</span>}
              <span><b>{o.name}</b><small>{o.program_name} service agreement</small></span>
            </div>
            <div className="pa-head-actions">
              <StatusPill status={a.status} label={a.status === "accepted" ? "Signed" : a.status === "sent" || a.status === "viewed" ? "Waiting for you" : undefined} />
              <button className="ds-btn ds-btn-sm pa-print" onClick={() => window.print()}>
                <Icon name="agreement" size={14} /> Print or save PDF
              </button>
            </div>
          </header>
          <div className="mp-doc-body">
            <h1>{a.title}</h1>
            <p className="ds-note">
              Prepared for {m.first_name} {m.last_name}
              {p?.address_line1 ? ` · ${p.address_line1}, ${p.city}, ${p.state} ${p.postal_code || ""}` : ""}
            </p>
            <div className="mp-price-row">
              {billing.setup > 0 && (
                <div><small>First payment</small><b>{money(billing.setup)}</b><em>Due at signup</em></div>
              )}
              <div><small>{billing.setup > 0 ? "Then" : "Payment"} per {billing.periodLabel}</small><b>{money(billing.recurring)}</b><em>{billing.paymentsPerYear} payment{billing.paymentsPerYear === 1 ? "" : "s"} a year</em></div>
              <div><small>Yearly total</small><b>{money(billing.annual)}</b><em>Not counting the first payment</em></div>
            </div>

            {services.length > 0 && (
              <section className="mp-doc-section">
                <h2>Your visit schedule</h2>
                <div className="ds-table-wrap ds-bordered">
                  <table className="ds-table ds-matrix">
                    <thead>
                      <tr>
                        <th>Service</th>
                        {quarters.map((q) => <th className="ds-center" key={q}>{labels[q - 1]}{a.starts_on && <small style={{ display: "block", fontWeight: 400 }}>{usedQuarterCaption(a.starts_on, q, quarters)}</small>}</th>)}
                      </tr>
                    </thead>
                    <tbody>
                      {services.map(([service, visits]) => (
                        <tr key={service}>
                          <td><b>{service}</b></td>
                          {quarters.map((q) => (
                            <td className="ds-center" key={q}>
                              {visits.includes(q)
                                ? <span className="mp-yes" aria-label="Included"><Icon name="check" size={14} /></span>
                                : <span className="mp-no" aria-label="Not included">–</span>}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            )}

            {(a.included_benefits || []).length > 0 && (
              <section className="mp-doc-section">
                <h2>Included with your plan</h2>
                <ul className="mp-benefits">
                  {a.included_benefits.map((x: string) => (
                    <li key={x}><Icon name="check" size={14} />{x}</li>
                  ))}
                </ul>
              </section>
            )}

            {termsParagraphs(a.terms).length > 0 && (
              <section className="mp-doc-section">
                <h2>Terms</h2>
                <ol className="mp-terms">
                  {termsParagraphs(a.terms).map((x: string, i: number) => (
                    <li key={i}>{x.replace(/^\d+\.\s*/, "")}</li>
                  ))}
                </ol>
              </section>
            )}
          </div>

          {!open ? (
            <div className={`mp-signed ${a.status === "accepted" ? "ok" : "bad"}`}>
              <Icon name={a.status === "accepted" ? "check" : "alert"} size={16} />
              <span>
                {a.status === "accepted"
                  ? "This agreement has already been accepted."
                  : a.status === "declined"
                    ? "This agreement was declined."
                    : "This agreement is no longer open."}
              </span>
              {a.status === "accepted" && pay?.needs_card && (
                <button className="ds-btn ds-btn-primary ds-btn-sm" onClick={() => { setAccepted(true); setPayStep("card"); }}>
                  {pay.billing?.status === "past_due" ? "Update card" : "Add card"}
                </button>
              )}
              {a.status === "accepted" && (
                <a className="pa-signed-link" href={`/portal/${o.slug}`}>Open your portal <Icon name="chevron" size={14} /></a>
              )}
            </div>
          ) : (
            <div className="mp-sign">
              <h2>Accept this agreement</h2>
              <div className="ds-form-grid">
                <label className="ds-field">Your full legal name<input value={name} onChange={(e) => setName(e.target.value)} /></label>
                <label className="ds-field">Mobile number<input type="tel" autoComplete="tel" value={phone} onChange={(e) => setPhone(e.target.value)} /></label>
              </div>
              <label className="mp-consent">
                <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
                <span>I reviewed the services, pricing, benefits, and complete agreement and agree to these terms.</span>
              </label>
              <label className="mp-consent">
                <input type="checkbox" checked={sms} onChange={(e) => setSms(e.target.checked)} />
                <span>
                  I agree to optional service-related text messages from {o.name}.
                  Message frequency varies. Message and data rates may apply. Reply
                  STOP to opt out or HELP for help. Consent is not a condition of
                  purchase.
                </span>
              </label>
              <label className="mp-consent">
                <input type="checkbox" checked={dealsText} onChange={(e) => setDealsText(e.target.checked)} />
                <span>
                  Optional: text me occasional deals and seasonal reminders from {o.name}. Up to 4 msgs/mo.
                  Message and data rates may apply. Reply STOP to opt out. Consent is not a condition of purchase.
                </span>
              </label>
              <label className="mp-consent">
                <input type="checkbox" checked={dealsEmail} onChange={(e) => setDealsEmail(e.target.checked)} />
                <span>Optional: email me occasional deals and news from {o.name}. Unsubscribe any time.</span>
              </label>
              {error && <div className="ds-alert-bad">{error}</div>}
              <div className="pa-sign-actions">
                <button className="ds-btn ds-btn-primary" disabled={busy || !agree} onClick={accept}>
                  {busy && !declining ? "Accepting…" : "Accept agreement"}
                </button>
                {!declining && (
                  <button type="button" className="ds-btn ds-btn-ghost" disabled={busy} onClick={() => setDeclining(true)}>
                    Decline
                  </button>
                )}
              </div>
              <p className="ds-note">
                {pay?.enabled && pay.plan.due_now_cents + pay.plan.recurring_cents > 0
                  ? `After you accept, you'll add a card on a secure Stripe page${pay.plan.due_now_cents ? ` and ${cents(pay.plan.due_now_cents)} is charged today` : ""}. We'll also email you a one-time link to set your portal password.`
                  : "After you accept, we will email you a one-time link to set your portal password."}
              </p>
              {declining && (
                <div className="pa-decline">
                  <label className="ds-field">
                    Optional note for {o.name}
                    <input value={declineReason} maxLength={1000} onChange={(e) => setDeclineReason(e.target.value)} />
                  </label>
                  <div className="pa-sign-actions">
                    <button type="button" className="ds-btn ds-btn-danger" disabled={busy} onClick={() => void decline()}>
                      {busy ? "Declining…" : "Decline agreement"}
                    </button>
                    <button type="button" className="ds-btn ds-btn-ghost" disabled={busy} onClick={() => setDeclining(false)}>
                      Keep reviewing
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </article>
        <footer className="pa-footer">
          <span>{o.name} · Powered by ReWash Club</span>
          {o.support_email && <a href={`mailto:${o.support_email}`}>Questions? Contact us</a>}
        </footer>
      </div>
    </main>
  );
}
