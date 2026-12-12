"use client";
import { companyTimeZone, setCompanyTimeZone } from "../company-time.mjs";
/* eslint-disable @typescript-eslint/no-explicit-any -- function results are untyped */
// The customer's private invoice (/invoice?token=…), with a card payment
// through Stripe Checkout on the company's own Stripe account.
import "../theme/design-system.css";
import "../theme/portal.css";
import "../theme/auth.css";
import "../agreement/public-agreement.css";
import "../sales.css";
import "../sales-doc.css";
import { useEffect, useState } from "react";
import { Icon } from "../theme/icons";
import { StatusPill } from "../theme/ui";
import { applyBrandColors } from "../tenant-brand";
import { staffDeviceOrgs } from "../staff-device";
import { callFunction, takeCheckoutReturn } from "../payments";
import { balanceCents, formatMoney, invoiceShownStatus, lineCents, UNITS } from "../../supabase/functions/_shared/sales-math.mjs";

/** The draft an admin is previewing, handed over by the editor (same browser tab). */
const readPreview = (): { data?: any; error?: string } => {
  try {
    const raw = sessionStorage.getItem("rewash:preview:invoice");
    return raw ? { data: JSON.parse(raw) } : { error: "Nothing to preview. Open the preview from the editor." };
  } catch {
    return { error: "Nothing to preview. Open the preview from the editor." };
  }
};
const call = (body: Record<string, unknown>) => callFunction<any>("sales-public", body);
const longDay = (iso?: string | null) =>
  iso ? new Date(`${String(iso).slice(0, 10)}T12:00:00`).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" }) : "";

export default function PublicInvoice() {
  const [token, setToken] = useState(""),
    [data, setData] = useState<any>(null),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [loading, setLoading] = useState(true),
    [busy, setBusy] = useState(false),
    [preview, setPreview] = useState(false);
  const load = async (value: string) => {
    const isPreview = new URLSearchParams(window.location.search).get("preview") === "1";
    setPreview(isPreview);
    // Staff preview inside the app: the editor hands over the draft, nothing is fetched or marked viewed.
    const { data, error } = isPreview ? readPreview() : await call({ action: "invoice", token: value, staff_device: staffDeviceOrgs() });
    if (error) setError(error);
    else {
      setData(data);
      if (data.organization) {
        setCompanyTimeZone(data.organization.time_zone);
        applyBrandColors(data.organization);
      }
    }
    return data;
  };
  useEffect(() => {
    const value = new URLSearchParams(window.location.search).get("token") || "";
    setToken(value);
    void (async () => {
      const back = takeCheckoutReturn();
      if (back?.result === "done" && back.sessionId) {
        const { data: paid, error } = await call({ action: "invoice_confirm", token: value, session_id: back.sessionId });
        if (error) setNotice(`Your payment went through, but we couldn't update this page yet: ${error}. Refresh in a minute.`);
        else if (!paid?.paid) setNotice("Your payment is processing. This page will show it as paid shortly.");
      } else if (back?.result === "cancelled") setNotice("No payment was made.");
      await load(value);
      setLoading(false);
    })();
  }, []);
  const pay = async () => {
    if (preview) return setError("This is a preview. Your customer pays from their own link.");
    setBusy(true);
    setError("");
    const { data: result, error } = await call({ action: "invoice_pay", token, origin: window.location.origin });
    if (error || !result?.url) {
      setBusy(false);
      return setError(error || "The secure payment page could not be opened.");
    }
    window.location.assign(result.url);
  };
  if (loading)
    return (
      <div className="ds-auth-state ds-loading-screen" role="status">
        <span className="ds-spinner" />
        <p>Opening your invoice…</p>
      </div>
    );
  if (!data)
    return (
      <main className="ds-auth-state">
        <div className="ds-auth-card">
          <span className="ds-auth-tag pa-tag ds-auth-tag-bad">Link problem</span>
          <h2>We could not open this invoice.</h2>
          <p className="ds-auth-sub">{error}</p>
        </div>
      </main>
    );
  const o = data.organization,
    c = data.customer,
    inv = data.invoice;
  const status = invoiceShownStatus(inv, new Date().toLocaleDateString("en-CA", { timeZone: companyTimeZone() }));
  const owed = balanceCents(inv);
  // One-time customers paying by card add the company's card fee; plan members never do.
  const feePercent = Number(data.card_fee_percent || 0);
  const feeCents = feePercent ? Math.round(Number(data.card_fee || 0) * 100) : 0;
  const mark = String(o.name || "")
    .split(/\s+/)
    .map((w: string) => w[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
  return (
    <main className="app-shell pa pd">
      <div className="pd-band" aria-hidden="true" />
      <div className="pa-wrap page pd-wrap pd-narrow">
        <div className="pd-top">
          <div className="pd-brand">
            {o.logo_url ? <img src={o.logo_url} alt="" /> : <span className="pd-mark">{mark}</span>}
            <b>{o.name}</b>
          </div>
          <button className="pd-print" onClick={() => window.print()}>
            <Icon name="agreement" size={15} /> Save PDF
          </button>
        </div>
        <article className="ds-card mp-doc pd-doc">
          <header className="pd-head">
            <div className="pd-kicker">
              <span>Invoice #{inv.number}</span>
              <StatusPill status={status} label={status === "viewed" || status === "sent" ? "Due" : undefined} tone={status === "viewed" || status === "sent" ? "warn" : undefined} />
            </div>
            <h1>{inv.title}</h1>
            <div className="pd-amount">
              <small>{inv.status === "paid" ? "Total paid" : "Amount due"}</small>
              <b>{formatMoney(inv.status === "paid" ? Math.round(inv.total * 100) : owed)}</b>
              {inv.due_date && inv.status !== "paid" && <span>Due {longDay(inv.due_date)}</span>}
              {inv.status === "paid" && inv.paid_at && <span>Paid {longDay(inv.paid_at)}</span>}
            </div>
            <dl className="pd-facts">
              <div>
                <dt>Billed to</dt>
                <dd>
                  {c.first_name} {c.last_name}
                </dd>
              </div>
              <div>
                <dt>Issued</dt>
                <dd>{longDay(inv.issued_on)}</dd>
              </div>
            </dl>
          </header>
          <div className="mp-doc-body pd-body">
            {preview && <p className="pe-preview-note">Preview: this is exactly what your customer will see. Buttons don&apos;t do anything here.</p>}
            {notice && <p className="pe-message">{notice}</p>}
            {inv.message && <p className="pe-message">{inv.message}</p>}
            <h2 className="pd-section-title">Services</h2>
            <ul className="pd-items">
              {(inv.items || []).map((i: any) => (
                <li key={i.id || i.name}>
                  <span>
                    <b>{i.name}</b>
                    {(i.description || (i.unit && i.unit !== "flat")) && (
                      <small className="sales-pre">
                        {[i.unit && i.unit !== "flat" ? `${Number(i.quantity || 1).toLocaleString()} ${UNITS[i.unit as "sqft"]?.short || ""}` : "", i.description].filter(Boolean).join(" · ")}
                      </small>
                    )}
                  </span>
                  <b>{formatMoney(lineCents(i))}</b>
                </li>
              ))}
            </ul>
            <dl className="pe-sum pi-sum">
              <div>
                <dt>Subtotal</dt>
                <dd>{formatMoney(Math.round(inv.subtotal * 100))}</dd>
              </div>
              {inv.discount > 0 && (
                <div>
                  <dt>Discount</dt>
                  <dd>−{formatMoney(Math.round(inv.discount * 100))}</dd>
                </div>
              )}
              {inv.tax > 0 && (
                <div>
                  <dt>Tax ({inv.tax_rate}%)</dt>
                  <dd>{formatMoney(Math.round(inv.tax * 100))}</dd>
                </div>
              )}
              {Number(inv.deposit_applied) > 0 && (
                <div>
                  <dt>Deposit paid</dt>
                  <dd>−{formatMoney(Math.round(inv.deposit_applied * 100))}</dd>
                </div>
              )}
              {Math.round(inv.amount_paid * 100) - Math.round(Number(inv.deposit_applied || 0) * 100) > 0 && (
                <div>
                  <dt>Paid</dt>
                  <dd>−{formatMoney(Math.round(inv.amount_paid * 100) - Math.round(Number(inv.deposit_applied || 0) * 100))}</dd>
                </div>
              )}
              <div className="pe-sum-total">
                <dt>{inv.status === "paid" ? "Total paid" : "Amount due"}</dt>
                <dd>{formatMoney(inv.status === "paid" ? Math.round(inv.total * 100) : owed)}</dd>
              </div>
            </dl>
            {inv.terms && (
              <section className="pe-terms">
                <h2>Terms</h2>
                <p className="sales-pre">{inv.terms}</p>
              </section>
            )}
          </div>
          {inv.status === "paid" ? (
            <div className="mp-signed ok">
              <Icon name="check" size={16} />
              <span>
                Paid {longDay(inv.paid_at)}
                {inv.paid_method === "card" ? " by card" : ""}. Thank you!
              </span>
            </div>
          ) : (
            <div className="mp-sign">
              <h2>Pay {formatMoney(owed)}</h2>
              {data.can_pay_by_card ? (
                <>
                  <p className="ds-note">Pay securely by card through Stripe. Your card details never touch this site.</p>
                  {feeCents > 0 && (
                    <p className="pe-message pi-card-fee">
                      Paying by card adds a {feePercent}% card processing fee ({formatMoney(feeCents)}), so the card total is{" "}
                      <b>{formatMoney(owed + feeCents)}</b>. Pay {o.name} by cash or check to skip the fee.
                    </p>
                  )}
                  {error && <div className="ds-alert-bad">{error}</div>}
                  <div className="pa-sign-actions">
                    <button className="ds-btn ds-btn-primary" disabled={busy || owed <= 0} onClick={pay}>
                      <Icon name="check" size={16} />
                      {busy ? "Opening secure page…" : `Pay ${formatMoney(owed + feeCents)} by card`}
                    </button>
                  </div>
                </>
              ) : (
                <p className="ds-note">
                  Paying by card online isn't switched on yet. Contact {o.name} to pay another way, such as cash or check.{" "}
                  {o.support_email ? `Email ${o.support_email}.` : ""}
                </p>
              )}
            </div>
          )}
        </article>
        <footer className="pa-footer pd-footer">
          {o.support_email && (
            <a href={`mailto:${o.support_email}`}>
              <Icon name="mail" size={14} /> Questions? Contact {o.name}
            </a>
          )}
          <span>Secure page · Powered by ReWash Club</span>
        </footer>
      </div>
    </main>
  );
}
