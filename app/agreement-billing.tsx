"use client";
// Card on file, next charge and payment history for one agreement.
// Used in the admin agreement drawer (mode "admin") and the member portal (mode "member").
import "./payments.css";
import { useEffect, useState } from "react";
import { Icon } from "./theme/icons";
import { StatusPill } from "./theme/ui";
import { billingCall, cardLabel, cents, longDate, takeCheckoutReturn, type BillingState } from "./payments";

type Props = {
  agreementId: string;
  agreementStatus: string;
  mode: "admin" | "member";
  show: (message: string) => void;
  onChanged?: () => void;
};

export default function AgreementBilling({ agreementId, agreementStatus, mode, show, onChanged }: Props) {
  const [state, setState] = useState<BillingState | null>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(""),
    [link, setLink] = useState(""),
    [paidForm, setPaidForm] = useState<null | { method: string; paid_on: string; note: string }>(null);

  const load = async () => {
    const { data, error } = await billingCall<BillingState>({ action: "status", agreement_id: agreementId });
    if (error) setError(error);
    else {
      setError("");
      setState(data!);
    }
  };

  useEffect(() => {
    let alive = true;
    void (async () => {
      // Back from Stripe Checkout in the member portal.
      if (mode === "member" && new URLSearchParams(window.location.search).get("agreement") === agreementId) {
        const back = takeCheckoutReturn();
        if (back?.result === "done" && back.sessionId) {
          setBusy("confirm");
          const { error } = await billingCall({ action: "confirm", agreement_id: agreementId, session_id: back.sessionId });
          setBusy("");
          show(error ? `Your card was saved, but setup isn't finished yet: ${error}` : "Card saved. Thank you!");
        } else if (back?.result === "cancelled") show("No card was added.");
      }
      if (alive) await load();
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agreementId]);

  if (agreementStatus !== "accepted") return null;
  if (error)
    return mode === "admin" ? (
      <section className="ad-section">
        <h3 className="ds-section-title">Payments</h3>
        <p className="ds-note">{error}</p>
      </section>
    ) : null;
  if (!state) return null;
  if (!state.enabled) {
    if (mode === "member" || !state.plan.due_now_cents && !state.plan.recurring_cents) return null;
    return (
      <section className="ad-section">
        <h3 className="ds-section-title">Payments</h3>
        <p className="ds-note">Card payments are off. Connect Stripe in Settings &gt; Payments to bill this plan automatically.</p>
      </section>
    );
  }

  const b = state.billing,
    status = b?.status || (state.needs_card ? "card_needed" : ""),
    plan = state.plan;

  const checkout = async () => {
    setBusy("checkout");
    const { data, error } = await billingCall<{ url: string }>({
      action: "checkout",
      agreement_id: agreementId,
      origin: window.location.origin,
    });
    setBusy("");
    if (error || !data?.url) return show(error || "Card page could not be opened.");
    if (mode === "member") {
      window.location.assign(data.url);
      return;
    }
    setLink(data.url);
    navigator.clipboard?.writeText(data.url).then(
      () => show("Card link copied. It works for 24 hours."),
      () => show("Card link ready. Copy it below."),
    );
  };

  const cancel = async () => {
    if (!confirm("Stop billing this plan? The customer won't be charged again unless you restart it.")) return;
    setBusy("cancel");
    const { error } = await billingCall({ action: "cancel", agreement_id: agreementId });
    setBusy("");
    if (error) return show(error);
    show("Billing stopped.");
    await load();
    onChanged?.();
  };

  const recordPaid = async () => {
    if (!paidForm) return;
    setBusy("paid");
    const { error } = await billingCall({ action: "setup_paid", agreement_id: agreementId, ...paidForm });
    setBusy("");
    if (error) return show(error);
    setPaidForm(null);
    setLink("");
    show("First payment marked paid. Send a new card link: it won't charge it again.");
    await load();
    onChanged?.();
  };

  const undoPaid = async () => {
    if (!confirm("Remove the first payment record? Adding a card will then charge the first payment.")) return;
    setBusy("undo");
    const { error } = await billingCall({ action: "undo_setup_paid", agreement_id: agreementId });
    setBusy("");
    if (error) return show(error);
    setLink("");
    show("First payment record removed.");
    await load();
    onChanged?.();
  };

  const setupPaid = Boolean(plan.setup_paid),
    canMarkPaid = mode === "admin" && status === "card_needed" && !setupPaid && (plan.plan_setup_cents ?? plan.setup_cents) > 0,
    canUndoPaid =
      mode === "admin" && status === "card_needed" && setupPaid && state.payments.some((p) => p.kind === "setup" && p.status === "paid" && p.method && p.method !== "card");

  const smsHref = (url: string) => {
    const phone = (state.customer_phone || "").replace(/[^\d+]/g, "");
    const hi = state.customer_first_name ? `Hi ${state.customer_first_name}, ` : "";
    const text = `${hi}here's the secure link to add your card for your plan${setupPaid ? ". Your first payment is already paid, so nothing is charged today" : ""}: ${url}`;
    return `sms:${phone}${/iPhone|iPad|Mac/.test(navigator.userAgent) ? "&" : "?"}body=${encodeURIComponent(text)}`;
  };

  const schedule = [
    plan.setup_cents ? `First payment ${cents(plan.setup_cents)}` : "",
    setupPaid ? `First payment ${cents(plan.plan_setup_cents || 0)} already paid` : "",
    plan.recurring_cents
      ? `${cents(plan.recurring_cents)} per ${plan.period}${plan.first_recurring_on && !plan.recurring_starts_now ? ` from ${longDate(plan.first_recurring_on)}` : ""}`
      : "",
  ]
    .filter(Boolean)
    .join(", then ");

  const body = (
    <>
      {status === "past_due" && (
        <div className="ds-alert-bad pay-alert">
          <Icon name="alert" size={16} />
          <span>{mode === "member" ? "Your last payment didn't go through. Update your card to keep your plan active." : "The last payment failed. Stripe will retry the card; you can also send a card update link."}</span>
        </div>
      )}
      {status === "card_needed" && (
        <p className="pay-lead">
          {mode === "member"
            ? `Add a card to start your plan: ${schedule}.`
            : `Signed, but no card on file yet. Plan: ${schedule}.`}
          {mode === "admin" && setupPaid && " Adding a card won't charge the first payment again."}
        </p>
      )}
      <dl className="ds-kv">
        <div>
          <dt>Billing</dt>
          <dd>{status ? <StatusPill status={status} label={status === "active" ? "Active" : undefined} /> : "Not set up"}</dd>
        </div>
        {b?.card_last4 && (
          <div>
            <dt>Card</dt>
            <dd>
              {cardLabel(b)}
              {b.card_exp ? ` · ${b.card_exp}` : ""}
            </dd>
          </div>
        )}
        {b?.next_payment_on && status !== "canceled" && (
          <div>
            <dt>Next charge</dt>
            <dd>
              {longDate(b.next_payment_on)}
              {plan.recurring_cents ? ` · ${cents(plan.recurring_cents)}` : ""}
            </dd>
          </div>
        )}
        {b?.canceled_at && (
          <div>
            <dt>Stopped</dt>
            <dd>{longDate(b.canceled_at)}</dd>
          </div>
        )}
      </dl>
      <div className="pay-actions">
        {(status === "card_needed" || status === "past_due" || status === "active" || (mode === "admin" && status === "canceled")) && (
          <button className={`ds-btn ${status === "active" ? "" : "ds-btn-primary"}`} disabled={Boolean(busy)} onClick={checkout}>
            <Icon name="check" size={14} />
            {busy === "checkout"
              ? "Opening…"
              : mode === "member"
                ? status === "card_needed"
                  ? "Add card"
                  : "Update card"
                : status === "canceled"
                  ? "Restart billing (copy card link)"
                  : status === "card_needed"
                    ? "Copy card link"
                    : "Copy card update link"}
          </button>
        )}
        {canMarkPaid && !paidForm && (
          <button
            className="ds-btn"
            disabled={Boolean(busy)}
            onClick={() => setPaidForm({ method: "cash", paid_on: new Date().toLocaleDateString("en-CA"), note: "" })}
          >
            First payment already paid
          </button>
        )}
        {canUndoPaid && (
          <button className="ds-btn ds-btn-ghost" disabled={Boolean(busy)} onClick={undoPaid}>
            {busy === "undo" ? "Removing…" : "Undo paid"}
          </button>
        )}
        {mode === "admin" && ["active", "past_due"].includes(status) && (
          <button className="ds-btn ds-btn-ghost" disabled={Boolean(busy)} onClick={cancel}>
            {busy === "cancel" ? "Stopping…" : "Stop billing"}
          </button>
        )}
        {busy === "confirm" && <span className="ds-note">Finishing card setup…</span>}
      </div>
      {paidForm && (
        <div className="pay-paid-form">
          <p className="ds-note">
            Record the {cents(plan.plan_setup_cents || plan.setup_cents)} first payment you already took. Adding a card then only starts the{" "}
            {cents(plan.recurring_cents)} per {plan.period}
            {plan.first_recurring_on && !plan.recurring_starts_now ? ` from ${longDate(plan.first_recurring_on)}` : ""}.
          </p>
          <div className="pay-paid-fields">
            <label className="ds-field">
              Paid by
              <select value={paidForm.method} onChange={(e) => setPaidForm({ ...paidForm, method: e.target.value })}>
                <option value="cash">Cash</option>
                <option value="check">Check</option>
                <option value="other">Other</option>
              </select>
            </label>
            <label className="ds-field">
              Date paid
              <input type="date" value={paidForm.paid_on} onChange={(e) => setPaidForm({ ...paidForm, paid_on: e.target.value })} />
            </label>
            <label className="ds-field ds-wide">
              Note <small>(optional, e.g. check number)</small>
              <input value={paidForm.note} maxLength={200} onChange={(e) => setPaidForm({ ...paidForm, note: e.target.value })} />
            </label>
          </div>
          <div className="pay-actions">
            <button className="ds-btn ds-btn-primary" disabled={Boolean(busy)} onClick={recordPaid}>
              {busy === "paid" ? "Saving…" : "Mark paid"}
            </button>
            <button className="ds-btn ds-btn-ghost" disabled={Boolean(busy)} onClick={() => setPaidForm(null)}>
              Cancel
            </button>
          </div>
        </div>
      )}
      {link && (
        <div className="ad-link">
          <input readOnly aria-label="Secure card link" value={link} onFocus={(e) => e.currentTarget.select()} />
          <button className="ds-btn ds-btn-sm" onClick={() => navigator.clipboard?.writeText(link).then(() => show("Link copied."))}>
            Copy
          </button>
          <div className="pay-link-actions">
            <a className="ds-btn ds-btn-sm" href={smsHref(link)}>
              <Icon name="inbox" size={14} />
              Text it
            </a>
            <a className="ds-btn ds-btn-sm" href={link} target="_blank" rel="noreferrer">
              Enter card myself
            </a>
          </div>
          <small>
            Send this to the customer, or open it and type in the card they give you. It opens a secure Stripe page and works for 24 hours.
            {setupPaid ? " Nothing is charged today because the first payment is already paid." : ""}
          </small>
        </div>
      )}
      {state.payments.length > 0 && (
        <div className="ds-table-wrap pay-history">
          <table className="ds-table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Payment</th>
                <th className="ds-num">Amount</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {state.payments.map((p) => (
                <tr key={p.id}>
                  <td>{longDate(p.paid_at || p.created_at)}</td>
                  <td>
                    {p.description || "Payment"}
                    {p.status === "failed" && p.failure_message && <small className="pay-fail">{p.failure_message}</small>}
                  </td>
                  <td className="ds-num">{cents(Math.round(Number(p.amount) * 100))}</td>
                  <td>
                    {p.hosted_invoice_url ? (
                      <a href={p.hosted_invoice_url} target="_blank" rel="noreferrer" title="Open receipt">
                        <StatusPill status={p.status} />
                      </a>
                    ) : (
                      <StatusPill status={p.status} />
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );

  return mode === "admin" ? (
    <section className="ad-section pay-panel">
      <h3 className="ds-section-title">Payments</h3>
      {body}
    </section>
  ) : (
    <section className="mp-doc-section pay-panel">
      <h2>Your card and payments</h2>
      {body}
    </section>
  );
}
