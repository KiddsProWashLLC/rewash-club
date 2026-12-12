"use client";
import { companyTimeZone, setCompanyTimeZone } from "../company-time.mjs";
/* eslint-disable @typescript-eslint/no-explicit-any -- function results are untyped */
// The customer's private estimate (/estimate?token=…). They compare the
// options, tick any add-ons, and approve one. Picking the service plan sends
// them straight on to sign the plan agreement and add a card.
import "../theme/design-system.css";
import "../theme/portal.css";
import "../theme/auth.css";
import "../agreement/public-agreement.css";
import "../sales.css";
import "../sales-doc.css";
import { useEffect, useMemo, useState } from "react";
import { Icon } from "../theme/icons";
import { StatusPill } from "../theme/ui";
import { applyBrandColors } from "../tenant-brand";
import ReviewStrip from "../review-strip";
import { staffDeviceOrgs } from "../staff-device";
import { callFunction } from "../payments";
import {
  depositCents,
  depositLabel,
  FREQUENCIES,
  formatMoney as moneyWithCents,
  lineCents,
  oneTimeTotals,
  planTotals,
  UNITS,
  type EstimateOption,
} from "../../supabase/functions/_shared/sales-math.mjs";
import { marketingCheckboxText, serviceCheckboxText } from "../../supabase/functions/_shared/a2p-campaign.mjs";

/** "$375" for whole dollars, "$12.50" otherwise. */
const formatMoney = (cents: number) =>
  moneyWithCents(cents).replace(/\.00$/, "");
/** The draft an admin is previewing, handed over by the editor (same browser tab). */
const readPreview = (kind: "estimate" | "invoice"): { data?: any; error?: string } => {
  try {
    const raw = sessionStorage.getItem(`rewash:preview:${kind}`);
    return raw ? { data: JSON.parse(raw) } : { error: "Nothing to preview. Open the preview from the editor." };
  } catch {
    return { error: "Nothing to preview. Open the preview from the editor." };
  }
};
const call = (body: Record<string, unknown>) =>
  callFunction<any>("sales-public", body);
const longDay = (iso?: string | null) =>
  iso
    ? new Date(`${String(iso).slice(0, 10)}T12:00:00`).toLocaleDateString(
        "en-US",
        { month: "long", day: "numeric", year: "numeric" },
      )
    : "";
// The company's day (Eastern), the same day the server checks "Good until" against.
const today = () => new Date().toLocaleDateString("en-CA", { timeZone: companyTimeZone() });
const qtyText = (i: any) => {
  const unit = i.unit || "flat";
  if (unit === "flat") return "";
  const q = Number(i.quantity || 1);
  return unit === "each"
    ? `${q} × ${formatMoney(Math.round(Number(i.unit_price || 0) * 100))}`
    : `${q.toLocaleString()} ${UNITS[unit as "sqft"].short}`;
};

export default function PublicEstimate() {
  const [token, setToken] = useState(""),
    [data, setData] = useState<any>(null),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(true),
    [picked, setPicked] = useState(""),
    [addOns, setAddOns] = useState<Record<string, string[]>>({}),
    [name, setName] = useState(""),
    [agree, setAgree] = useState(false),
    [smsOptIn, setSmsOptIn] = useState(false),
    [dealsText, setDealsText] = useState(false),
    [dealsEmail, setDealsEmail] = useState(false),
    [busy, setBusy] = useState(false),
    [done, setDone] = useState<"" | "approved" | "plan" | "declined">(""),
    [declining, setDeclining] = useState(false),
    [reason, setReason] = useState(""),
    [planUrl, setPlanUrl] = useState(""),
    [preview, setPreview] = useState(false),
    // Deposit just asked for at approval: { cents, card }.
    [depositAsk, setDepositAsk] = useState<{ cents: number; card: boolean } | null>(null),
    [depositNotice, setDepositNotice] = useState(""),
    [paying, setPaying] = useState(false);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const value = params.get("token") || "";
    const isPreview = params.get("preview") === "1";
    setToken(value);
    setPreview(isPreview);
    void (async () => {
      // Back from paying the deposit on Stripe: record it before loading.
      const depositReturn = params.get("deposit");
      const sessionId = params.get("session_id");
      if (!isPreview && depositReturn === "done" && sessionId) {
        const { data: paid } = await call({ action: "estimate_deposit_confirm", token: value, session_id: sessionId });
        setDepositNotice(paid?.paid ? "Your deposit is paid. Thank you! A receipt is on its way from Stripe." : "We're confirming your deposit. Refresh in a minute if it still shows as owed.");
      } else if (depositReturn === "cancelled") setDepositNotice("The deposit wasn't paid. You can try again below.");
      if (depositReturn) window.history.replaceState(null, "", `${window.location.pathname}?token=${encodeURIComponent(value)}`);
      // Staff preview inside the app: the editor hands over the draft, nothing is fetched or marked viewed.
      const { data, error } = isPreview ? readPreview("estimate") : await call({ action: "estimate", token: value, staff_device: staffDeviceOrgs() });
      if (error) setError(error);
      else {
        setData(data);
        if (data.organization) {
        setCompanyTimeZone(data.organization.time_zone);
        applyBrandColors(data.organization);
      }
        setName(
          `${data.customer.first_name || ""} ${data.customer.last_name || ""}`.trim(),
        );
        const options = data.estimate.options || [];
        setPicked(
          data.estimate.chosen_option_id ||
            options.find((o: any) => o.recommended)?.id ||
            (options.length === 1 ? options[0].id : ""),
        );
      }
      setLoading(false);
    })();
  }, []);
  const est = data?.estimate;
  const options: EstimateOption[] = useMemo(() => est?.options || [], [est]);
  const chosen = options.find((o) => o.id === picked);
  const open =
    est &&
    ["sent", "viewed"].includes(est.status) &&
    !(est.valid_until && est.valid_until < today());
  const approve = async () => {
    if (preview) return setError("This is a preview. Your customer approves from their own link.");
    if (!chosen) return setError("Pick an option first.");
    if (name.trim().length < 2)
      return setError("Type your full name to approve.");
    if (!agree) return setError("Check the box to approve.");
    setBusy(true);
    setError("");
    const { data: result, error } = await call({
      action: "estimate_approve",
      token,
      option_id: chosen.id,
      optional_ids: addOns[chosen.id] || [],
      signer_name: name.trim(),
      sms_opt_in: smsOptIn,
      marketing_sms_opt_in: dealsText,
      marketing_email_opt_in: dealsEmail,
      origin: window.location.origin,
    });
    setBusy(false);
    if (error) return setError(error);
    if (result.kind === "plan" && result.agreement_url) {
      setPlanUrl(result.agreement_url);
      setDone("plan");
      window.setTimeout(
        () => window.location.assign(result.agreement_url),
        1800,
      );
    } else {
      if (result.deposit_due_cents > 0) setDepositAsk({ cents: result.deposit_due_cents, card: Boolean(result.deposit_can_pay_by_card) });
      setDone("approved");
    }
  };
  const payDeposit = async () => {
    if (preview) return setError("This is a preview. Your customer pays the deposit from their own link.");
    setPaying(true);
    setError("");
    const { data: result, error } = await call({ action: "estimate_deposit_pay", token, origin: window.location.origin });
    if (error || !result?.url) {
      setPaying(false);
      return setError(error || "The payment page could not be opened. Try again.");
    }
    window.location.assign(result.url);
  };
  const feeNote = (cents: number) =>
    Number(data?.card_fee_percent) > 0
      ? ` Paying by card adds a ${Number(data.card_fee_percent)}% card processing fee (${formatMoney(Math.round((cents * Number(data.card_fee_percent)) / 100))}).`
      : "";
  const decline = async () => {
    if (preview) return setError("This is a preview. Your customer declines from their own link.");
    setBusy(true);
    setError("");
    const { error } = await call({ action: "estimate_decline", token, reason });
    setBusy(false);
    if (error) return setError(error);
    setDone("declined");
  };
  const State = ({
    tag,
    bad,
    title,
    copy,
    children,
  }: {
    tag?: string;
    bad?: boolean;
    title: string;
    copy?: string;
    children?: React.ReactNode;
  }) => (
    <main className="ds-auth-state pd-state">
      {data?.organization && <div className="pd-band" aria-hidden="true" />}
      <div className="ds-auth-card">
        {data?.organization?.logo_url && (
          <img
            className="ds-auth-logo"
            src={data.organization.logo_url}
            alt={data.organization.name}
          />
        )}
        {tag && (
          <span
            className={`ds-auth-tag pa-tag${bad ? " ds-auth-tag-bad" : ""}`}
          >
            {tag}
          </span>
        )}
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
        <p>Opening your estimate…</p>
      </div>
    );
  if (error && !data)
    return (
      <State
        tag="Link problem"
        bad
        title="We could not open this estimate."
        copy={error}
      />
    );
  const o = data.organization,
    c = data.customer,
    p = data.property;
  if (done === "plan")
    return (
      <State
        tag="Great choice"
        title={`Let's set up your plan, ${c.first_name}.`}
        copy="Next, review your service plan agreement, sign it and add a card. Taking you there now…"
      >
        <a className="ds-auth-submit" href={planUrl}>
          Continue to your agreement
        </a>
      </State>
    );
  if (done === "approved" && depositAsk)
    return (
      <State
        tag="Approved"
        title={`Thank you, ${c.first_name}! One last step.`}
        copy={
          depositAsk.card
            ? `Pay your ${formatMoney(depositAsk.cents)} deposit to book. ${o.name} will then reach out to schedule your service. The deposit comes off your final invoice.${feeNote(depositAsk.cents)}`
            : `${o.name} has your approval and will reach out to collect your ${formatMoney(depositAsk.cents)} deposit and schedule your service. The deposit comes off your final invoice.`
        }
      >
        {depositAsk.card && (
          <button className="ds-auth-submit" onClick={payDeposit} disabled={paying}>
            {paying ? "Opening secure payment…" : `Pay ${formatMoney(depositAsk.cents)} deposit`}
          </button>
        )}
        {error && <div className="ds-alert-bad">{error}</div>}
        {o.support_email && (
          <a className="ds-auth-secondary" href={`mailto:${o.support_email}`}>
            Contact {o.name}
          </a>
        )}
      </State>
    );
  if (done === "approved")
    return (
      <State
        tag="Approved"
        title={`Thank you, ${c.first_name}!`}
        copy={`${o.name} has your approval and will reach out to schedule your service. You'll get an invoice once the work is done.`}
      >
        {o.support_email && (
          <a className="ds-auth-secondary" href={`mailto:${o.support_email}`}>
            Contact {o.name}
          </a>
        )}
      </State>
    );
  if (done === "declined")
    return (
      <State
        tag="Estimate declined"
        title={`Thanks for letting us know, ${c.first_name}.`}
        copy={`${o.name} has been told. If you change your mind, contact them for a new estimate.`}
      />
    );
  const mark = String(o.name || "")
    .split(/\s+/)
    .map((w: string) => w[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
  const statusLabel =
    est.status === "approved"
      ? "Approved"
      : est.status === "declined"
        ? "Declined"
        : !open
          ? "Expired"
          : "Waiting for you";
  const oneTime = options.filter((x) => x.kind !== "plan");
  const plans = options.filter((x) => x.kind === "plan");
  // The plan card compares itself with the lowest one-time quote on this estimate.
  const anchor = oneTime
    .map((x) => ({
      name: x.name,
      cents: oneTimeTotals(x, est.tax_rate, []).total,
    }))
    .filter((x) => x.cents > 0)
    .sort((a, b) => a.cents - b.cents)[0];
  return (
    <main className="app-shell pa pd">
      <div className="pd-band" aria-hidden="true" />
      <div className="pa-wrap page pd-wrap">
        <div className="pd-top">
          <div className="pd-brand">
            {o.logo_url ? (
              <img src={o.logo_url} alt="" />
            ) : (
              <span className="pd-mark">{mark}</span>
            )}
            <b>{o.name}</b>
          </div>
          <button className="pd-print" onClick={() => window.print()}>
            <Icon name="agreement" size={15} /> Save PDF
          </button>
        </div>
        <article className="ds-card mp-doc pe-doc pd-doc">
          <header className="pd-head">
            <div className="pd-kicker">
              <span>Estimate #{est.number}</span>
              <StatusPill
                status={
                  est.status === "approved"
                    ? "approved"
                    : est.status === "declined"
                      ? "declined"
                      : open
                        ? "sent"
                        : "expired"
                }
                label={statusLabel}
              />
            </div>
            <h1>{est.title}</h1>
            <dl className="pd-facts">
              <div>
                <dt>Prepared for</dt>
                <dd>
                  {c.first_name} {c.last_name}
                </dd>
              </div>
              {p?.address_line1 && (
                <div className="pd-fact-wide">
                  <dt>Service address</dt>
                  <dd>
                    {[p.address_line1, p.city, p.state]
                      .filter(Boolean)
                      .join(", ")}
                  </dd>
                </div>
              )}
              {est.valid_until && (
                <div>
                  <dt>Good until</dt>
                  <dd>{longDay(est.valid_until)}</dd>
                </div>
              )}
            </dl>
          </header>
          <div className="mp-doc-body pe-body">
            {preview && <p className="pe-preview-note">Preview: this is exactly what your customer will see. Buttons don&apos;t do anything here.</p>}
            {depositNotice && <p className="pe-message">{depositNotice}</p>}
            {est.message && <p className="pe-message">{est.message}</p>}
            <section
              className="pe-section"
              role="radiogroup"
              aria-label="Options"
            >
              {plans.length > 0 && (
                <>
                  <h2 className="pe-section-title">
                    {oneTime.length ? "Our recommendation" : "Your plan"}
                  </h2>
                  {plans.map((opt) => (
                    <PlanCard
                      key={opt.id}
                      opt={opt}
                      picked={picked === opt.id}
                      pick={() => open && setPicked(opt.id)}
                      open={open}
                      chosen={est.chosen_option_id === opt.id}
                      programName={o.program_name}
                      anchor={anchor}
                    />
                  ))}
                </>
              )}
              {oneTime.length > 0 && (
                <>
                  <h2 className="pe-section-title">
                    {plans.length
                      ? "Or book one time"
                      : oneTime.length > 1
                        ? "Choose an option"
                        : "Your estimate"}
                    {plans.length > 0 && (
                      <small>Prices are for a single visit.</small>
                    )}
                  </h2>
                  <div className="pe-options">
                    {oneTime.map((opt) => (
                      <OneTimeCard
                        key={opt.id}
                        opt={opt}
                        taxRate={est.tax_rate}
                        picked={picked === opt.id}
                        pick={() => open && setPicked(opt.id)}
                        open={open}
                        chosen={est.chosen_option_id === opt.id}
                        addOns={
                          est.chosen_option_id === opt.id
                            ? est.chosen_optional
                            : addOns[opt.id] || []
                        }
                        setAddOns={(ids: string[]) =>
                          setAddOns((m) => ({ ...m, [opt.id]: ids }))
                        }
                      />
                    ))}
                  </div>
                </>
              )}
            </section>
            {est.terms && (
              <section className="pe-terms">
                <h2>Terms</h2>
                <p className="sales-pre">{est.terms}</p>
              </section>
            )}
          </div>
          {!open ? (
            <div
              className={`mp-signed ${est.status === "approved" ? "ok" : "bad"}`}
            >
              <Icon
                name={est.status === "approved" ? "check" : "alert"}
                size={16}
              />
              <span>
                {est.status === "approved"
                  ? `You approved this estimate on ${longDay(est.approved_at)}.`
                  : est.status === "declined"
                    ? "This estimate was declined."
                    : `This estimate expired on ${longDay(est.valid_until)}. Contact ${o.name} for an updated one.`}
              </span>
            </div>
          ) : null}
          {!open && data.deposit && (
            <div className="mp-sign">
              {data.deposit.owed > 0 ? (
                <div className="pe-deposit">
                  <b>
                    {formatMoney(Math.round(data.deposit.owed * 100))} deposit due to book
                  </b>
                  <p>
                    {data.deposit.can_pay_by_card
                      ? `It comes off your final invoice.${feeNote(Math.round(data.deposit.owed * 100))}`
                      : `${o.name} will reach out to collect it. It comes off your final invoice.`}
                  </p>
                  {data.deposit.can_pay_by_card && (
                    <button className="ds-btn ds-btn-primary" onClick={payDeposit} disabled={paying}>
                      {paying ? "Opening secure payment…" : `Pay ${formatMoney(Math.round(data.deposit.owed * 100))} deposit`}
                    </button>
                  )}
                  {error && <div className="ds-alert-bad">{error}</div>}
                </div>
              ) : (
                <div className="pe-deposit is-paid">
                  <b>
                    <Icon name="check" size={14} /> Deposit of {formatMoney(Math.round(data.deposit.paid * 100))} paid
                  </b>
                  <p>It comes off your final invoice.</p>
                </div>
              )}
            </div>
          )}
          {open && (
            <div className="mp-sign">
              <h2>
                {chosen ? `Approve: ${chosen.name}` : "Pick an option above"}
              </h2>
              {chosen && (
                <p className="pe-total-line">
                  {chosen.kind === "plan" ? (
                    (() => {
                      const t = planTotals(chosen);
                      return (
                        <>
                          <b>{formatMoney(t.periodCents)}</b> per{" "}
                          {FREQUENCIES[t.frequency].label}
                          {t.prepayMonths
                            ? `. Your first payment is ${formatMoney(t.firstPaymentCents)} (${t.prepayMonths} months), then monthly payments start next month`
                            : t.setup
                              ? chosen.service_plan
                                ? `. Your first payment is ${formatMoney(t.setup)} for your first visit, then payments start next ${FREQUENCIES[t.frequency].label}`
                                : ` plus a ${formatMoney(t.setup)} sign-up fee`
                              : ""}
                          . Next you&apos;ll sign the plan agreement and add a
                          card.
                        </>
                      );
                    })()
                  ) : (
                    <>
                      Total{" "}
                      <b>
                        {formatMoney(
                          oneTimeTotals(
                            chosen,
                            est.tax_rate,
                            addOns[chosen.id] || [],
                          ).total,
                        )}
                      </b>
                      .{" "}
                      {(() => {
                        const total = oneTimeTotals(chosen, est.tax_rate, addOns[chosen.id] || []).total;
                        const dep = depositCents(est, total);
                        return dep
                          ? `A ${formatMoney(dep)} deposit (${depositLabel(est)}) is due when you approve to book. The rest is due after the work is done.`
                          : "Pay after the work is done.";
                      })()}
                      {Number(data.card_fee_percent) > 0 && ` Paying by card adds a ${Number(data.card_fee_percent)}% card processing fee; cash or check has no fee.`}
                    </>
                  )}
                </p>
              )}
              <div className="ds-form-grid">
                <label className="ds-field">
                  Your full name
                  <input
                    value={name}
                    autoComplete="name"
                    onChange={(e) => setName(e.target.value)}
                  />
                </label>
              </div>
              <label className="ds-check">
                <input
                  type="checkbox"
                  checked={agree}
                  onChange={(e) => setAgree(e.target.checked)}
                />
                I approve this estimate and the price shown.
              </label>
              {c.phone_last4 && (c.sms_status !== "opted_in" || (c.sms_status !== "opted_out" && c.marketing_sms_status !== "opted_in")) && (
                <p className="ds-note pe-sms-number">Texts go to the number ending in {c.phone_last4}. Not required to approve.</p>
              )}
              {c.phone_last4 && c.sms_status !== "opted_in" && (
                <label className="ds-check pe-sms-optin">
                  <input type="checkbox" checked={smsOptIn} onChange={(e) => setSmsOptIn(e.target.checked)} />
                  <span>{serviceCheckboxText(o.name)}</span>
                </label>
              )}
              {c.phone_last4 && c.sms_status !== "opted_out" && c.marketing_sms_status !== "opted_in" && (
                <label className="ds-check pe-sms-optin">
                  <input type="checkbox" checked={dealsText} onChange={(e) => setDealsText(e.target.checked)} />
                  <span>{marketingCheckboxText(o.name)}</span>
                </label>
              )}
              {c.has_email && c.marketing_email_status !== "subscribed" && (
                <label className="ds-check pe-sms-optin">
                  <input type="checkbox" checked={dealsEmail} onChange={(e) => setDealsEmail(e.target.checked)} />
                  <span>Optional: email me occasional deals and news. Unsubscribe any time.</span>
                </label>
              )}
              {error && <div className="ds-alert-bad">{error}</div>}
              <div className="pa-sign-actions">
                <button
                  className="ds-btn ds-btn-primary"
                  disabled={busy || !chosen}
                  onClick={approve}
                >
                  {busy
                    ? "Saving…"
                    : chosen?.kind === "plan"
                      ? "Choose the plan"
                      : "Approve estimate"}
                </button>
                <button
                  className="ds-btn ds-btn-ghost"
                  disabled={busy}
                  onClick={() => setDeclining((v) => !v)}
                >
                  Decline
                </button>
              </div>
              {declining && (
                <div className="pa-decline">
                  <label className="ds-field">
                    Anything we should know? (optional)
                    <textarea
                      rows={2}
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                    />
                  </label>
                  <div>
                    <button
                      className="ds-btn ds-btn-danger"
                      disabled={busy}
                      onClick={decline}
                    >
                      Decline estimate
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </article>
        <ReviewStrip slug={o.slug} place="estimates" />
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

function OneTimeCard({
  opt,
  taxRate,
  picked,
  pick,
  open,
  chosen,
  addOns,
  setAddOns,
}: any) {
  const t = oneTimeTotals(opt, taxRate, addOns);
  const required = (opt.items || []).filter((i: any) => !i.optional);
  const optional = (opt.items || []).filter((i: any) => i.optional);
  return (
    <div
      className={`pe-option ${picked ? "is-picked" : ""} ${chosen ? "is-chosen" : ""}`}
      role="radio"
      aria-checked={picked}
      tabIndex={open ? 0 : -1}
      onClick={pick}
      onKeyDown={(e) =>
        (e.key === " " || e.key === "Enter") && (e.preventDefault(), pick())
      }
    >
      <div className="pe-option-head">
        <span className="pe-radio" aria-hidden="true">
          {picked && <Icon name="check" size={12} />}
        </span>
        <div>
          <b>{opt.name}</b>
          {opt.description && <small>{opt.description}</small>}
        </div>
        {opt.recommended && <span className="pe-badge">Recommended</span>}
      </div>
      <ul className="pe-lines">
        {required.map((i: any) => (
          <li key={i.id}>
            <span>
              {i.name}
              {(qtyText(i) || i.description) && (
                <small className="sales-pre">
                  {[qtyText(i), i.description].filter(Boolean).join(" · ")}
                </small>
              )}
            </span>
            <b>
              {formatMoney(t.lines.find((l: any) => l.id === i.id)?.cents ?? 0)}
            </b>
          </li>
        ))}
      </ul>
      {optional.length > 0 && (
        <div className="pe-addons" onClick={(e) => e.stopPropagation()}>
          <small>Add-ons</small>
          {optional.map((i: any) => {
            const on = addOns.includes(i.id);
            const cents = lineCents(i);
            return (
              <label key={i.id} className="ds-check">
                <input
                  type="checkbox"
                  checked={on}
                  disabled={!open}
                  onChange={(e) => {
                    setAddOns(
                      e.target.checked
                        ? [...addOns, i.id]
                        : addOns.filter((x: string) => x !== i.id),
                    );
                    pick();
                  }}
                />
                <span>
                  {i.name} <em>+{formatMoney(cents)}</em>
                </span>
              </label>
            );
          })}
        </div>
      )}
      <dl className="pe-sum">
        {t.discount > 0 && (
          <div>
            <dt>Discount</dt>
            <dd>−{formatMoney(t.discount)}</dd>
          </div>
        )}
        {t.tax > 0 && (
          <div>
            <dt>Tax</dt>
            <dd>{formatMoney(t.tax)}</dd>
          </div>
        )}
        <div className="pe-sum-total">
          <dt>Total</dt>
          <dd>{formatMoney(t.total)}</dd>
        </div>
      </dl>
    </div>
  );
}

function PlanCard({
  opt,
  picked,
  pick,
  open,
  chosen,
  programName,
  anchor,
}: any) {
  const t = planTotals(opt);
  const per = FREQUENCIES[t.frequency].label;
  const size = Number(opt.square_feet) || 0;
  const yourHome = size
    ? `A home your size (about ${size.toLocaleString("en-US")} sq ft)`
    : "A home like yours";
  const showValue = t.oneTimeYear > t.planYear;
  return (
    <div
      className={`pe-option pe-plan ${picked ? "is-picked" : ""} ${chosen ? "is-chosen" : ""}`}
      role="radio"
      aria-checked={picked}
      tabIndex={open ? 0 : -1}
      onClick={pick}
      onKeyDown={(e) =>
        (e.key === " " || e.key === "Enter") && (e.preventDefault(), pick())
      }
    >
      <div className="pe-option-head">
        <span className="pe-radio" aria-hidden="true">
          {picked && <Icon name="check" size={12} />}
        </span>
        <div>
          <span className="pe-plan-tag">
            <Icon name="sparkle" size={12} /> {programName || "Service plan"}
          </span>
          <b>{opt.name}</b>
          {opt.description && <small>{opt.description}</small>}
        </div>
        {opt.recommended && <span className="pe-badge">Recommended</span>}
      </div>
      <div className="pe-plan-grid">
        <div className="pe-plan-main">
          <div className="pe-plan-price">
            <b>{formatMoney(t.periodCents)}</b>
            <span>/{per}</span>
            {t.prepayMonths > 0 ? (
              <small>
                First payment {formatMoney(t.firstPaymentCents)} (
                {t.prepayMonths} months), then monthly starting next month
              </small>
            ) : (
              t.setup > 0 &&
              (opt.service_plan ? (
                <small>
                  First payment {formatMoney(t.setup)} for your first visit, then every {per} starting next {per}
                </small>
              ) : (
                <small>+ {formatMoney(t.setup)} sign-up</small>
              ))
            )}
          </div>
          {anchor && (
            <div className="pe-compare">
              <div>
                <small>One time</small>
                <b>{formatMoney(anchor.cents)}</b>
                <span>{anchor.name}, one visit</span>
              </div>
              <em>or</em>
              <div className="is-plan">
                <small>On the plan</small>
                <b>
                  {formatMoney(t.periodCents)}
                  <span>/{per}</span>
                </b>
                <span>
                  All {t.lines.length} services, all year
            </span>
              </div>
            </div>
          )}
          {showValue && (
            <div className="pe-value">
              <p>
                {t.valueFromSize ? (
                  <>
                    {yourHome} would typically pay{" "}
                    <s>{formatMoney(t.oneTimeYear)}</s> a year to book all of
                    this one time.
                  </>
                ) : (
                  <>
                    Booked one time, all of this would cost{" "}
                    <s>{formatMoney(t.oneTimeYear)}</s> a year.
                  </>
                )}{" "}
                On the plan it&apos;s {formatMoney(t.planYear)} a year.
              </p>
              <div className="pe-savings">
                <Icon name="gift" size={16} />
                <span>
                  You save{" "}
                  <b>{formatMoney(t.oneTimeYear - t.planYear)} a year</b>
                </span>
              </div>
            </div>
          )}
        </div>
        <div className="pe-plan-side">
          <h3 className="pe-included-head">Everything included</h3>
          <ul className="pe-included">
            {t.lines.map((l: any) => (
              <li key={l.id}>
                <Icon name="check" size={14} />
                <span>{l.name}</span>
                <small>
                  {l.times === 1 ? "once a year" : `${l.times}× a year`}
                </small>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}
