"use client";
import { Icon } from "./theme/icons";
import { StatusPill } from "./theme/ui";
import { useEffect, useState } from "react";
import { supabase as db } from "./supabase";
import {
  CARE_SERVICES,
  CARE_TERMS,
  DEFAULT_BENEFITS,
  DEFAULT_SCHEDULE,
} from "./agreement-content";
import { billingSummary, termsParagraphs, usedQuarterCaption, usedQuarters } from "./plan-helpers";
import AgreementBilling from "./agreement-billing";
import { FALLBACK_BRAND, type TenantBrand } from "./tenant-brand";
const money = (n: number) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(
    n || 0,
  );
const agreementLabels = (agreement: any) =>
  [0, 1, 2, 3].map(
    (index) => agreement.service_schedule?._labels?.[index] || `Q${index + 1}`,
  );
const agreementServices = (agreement: any) => {
  const schedule = agreement.service_schedule || DEFAULT_SCHEDULE;
  return Object.keys(schedule)
    .filter((service) => service !== "_labels")
    .map((service) => [
      service,
      CARE_SERVICES.find(([defaultName]) => defaultName === service)?.[1] || "",
    ] as const);
};
const humanFrequency = (value?: string | null) => {
  const v = String(value || "monthly").replaceAll("_", " ");
  return v.charAt(0).toUpperCase() + v.slice(1);
};
export default function MemberAgreements({
  brand = FALLBACK_BRAND,
  member,
  show,
  onAccepted,
  initialAgreementId,
}: {
  brand?: TenantBrand;
  member: any;
  show: (s: string) => void;
  onAccepted?: () => void;
  initialAgreementId?: string | null;
}) {
  const [items, setItems] = useState<any[]>([]),
    [selected, setSelected] = useState<any>(null),
    [name, setName] = useState(member.first_name + " " + member.last_name),
    [agree, setAgree] = useState(false),
    [smsOptIn, setSmsOptIn] = useState(false),
    [mobilePhone, setMobilePhone] = useState(member.phone || ""),
    [busy, setBusy] = useState(false);
  const load = async () => {
    const { data, error } = await db
      .from("service_agreements")
      .select("*,service_agreement_items(*)")
      .eq("member_id", member.id)
      .order("created_at", { ascending: false });
    if (error) show("Agreements could not be loaded.");
    else {
      setItems(data || []);
      if (initialAgreementId && !selected)
        setSelected((data || []).find((x) => x.id === initialAgreementId) || null);
      else if (selected)
        setSelected((data || []).find((x) => x.id === selected.id) || null);
    }
  };
  useEffect(() => {
    void load();
  }, [member.id, initialAgreementId]);
  const accept = async () => {
    if (!agree) return show("Confirm that you agree to the terms.");
    if (smsOptIn && mobilePhone.replace(/\D/g, "").length < 10)
      return show("Enter a valid mobile number to opt in to text messages.");
    setBusy(true);
    const { error } = await db.rpc("care_accept_agreement_with_sms", {
      p_agreement_id: selected.id,
      p_name: name,
      p_sms_opt_in: smsOptIn,
      p_mobile_phone: smsOptIn ? mobilePhone : null,
    });
    setBusy(false);
    if (error) return show(error.message);
    const notice = await db.functions.invoke("send-agreement-accepted-email", {
      body: { agreement_id: selected.id },
    });
    show(notice.error || notice.data?.error
      ? `Agreement accepted. Welcome to ${brand.program_name}! Your team can see the acceptance in ReWash.`
      : `Agreement accepted. Welcome to ${brand.program_name}! Your team was notified by email.`);
    await load();
    onAccepted?.();
  };
  const decline = async () => {
    if (
      !confirm(
        `Decline this service agreement? Your ${brand.program_name} team will be notified.`,
      )
    )
      return;
    setBusy(true);
    const { error } = await db.rpc("care_decline_agreement", {
      p_agreement_id: selected.id,
    });
    setBusy(false);
    if (error) return show(error.message);
    show("Agreement declined.");
    await load();
  };
  const mark = brand.name.split(/\s+/).map((w: string) => w[0]).join("").slice(0, 2).toUpperCase();
  const startText = (a: any) => (a.starts_on ? new Date(a.starts_on + "T12:00:00").toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" }) : "");
  const billing = selected ? billingSummary(selected) : null;
  if (selected && billing)
    return (
      <div className="ds-page mp-agreement">
        <button className="ds-back ds-back-inline" onClick={() => setSelected(null)}>
          <Icon name="back" size={16} /> All agreements
        </button>
        <article className="ds-card mp-doc">
          <header className="mp-doc-head">
            <div className="mp-doc-brand">
              {brand.logo_url ? <img src={brand.logo_url} alt={brand.name} /> : <span className="ds-brand-mark">{mark}</span>}
              <span><b>{brand.name}</b><small>Service agreement</small></span>
            </div>
            <StatusPill status={selected.status} />
          </header>
          <div className="mp-doc-body">
            <h1>{selected.title}</h1>
            <p className="ds-note">Prepared for {member.first_name} {member.last_name}</p>
            <div className="mp-price-row">
              <div><small>{humanFrequency(selected.billing_frequency)} price</small><b>{money(selected.recurring_amount)}</b></div>
              <div><small>First payment</small><b>{money(selected.setup_amount)}</b></div>
              <div><small>Starts</small><b>{startText(selected) || "When you accept"}</b></div>
            </div>
            {selected.service_agreement_items?.length > 0 && (
              <section className="mp-doc-section">
                <h2>Included services</h2>
                <div className="ds-list ds-bordered">
                  {selected.service_agreement_items.map((x: any) => (
                    <div className="ds-item" key={x.id}>
                      <span className="ds-item-body"><b>{x.name || x.service_name}</b>{x.description && <small>{x.description}</small>}</span>
                      <b className="mp-price">{money(x.quantity * x.unit_price)}</b>
                    </div>
                  ))}
                </div>
              </section>
            )}
            <section className="mp-doc-section">
              <h2>Your visit schedule</h2>
              <div className="ds-table-wrap ds-bordered">
                <table className="ds-table ds-matrix">
                  <thead>
                    <tr>
                      <th>Service</th>
                      {usedQuarters(selected.service_schedule || DEFAULT_SCHEDULE).map((q, _i, used) => (
                        <th className="ds-center" key={q}>
                          {agreementLabels(selected)[q - 1]}
                          <small>{selected.starts_on ? usedQuarterCaption(selected.starts_on, q, used) : (selected.visit_months || {})[String(q)] || ["January", "April", "July", "October"][q - 1]}</small>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {agreementServices(selected).map(([service, copy]) => (
                      <tr key={service}>
                        <td><b>{service}</b>{copy && <span className="ds-cell-sub">{copy}</span>}</td>
                        {usedQuarters(selected.service_schedule || DEFAULT_SCHEDULE).map((q) => {
                          const on = ((selected.service_schedule && selected.service_schedule[service]) || DEFAULT_SCHEDULE[service] || []).includes(q);
                          return <td className="ds-center" key={q}>{on ? <span className="mp-yes" aria-label="Included"><Icon name="check" size={14} /></span> : <span className="mp-no" aria-label="Not included">–</span>}</td>;
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <ul className="mp-benefits">
                {(selected.included_benefits?.length ? selected.included_benefits : DEFAULT_BENEFITS).map((x: string) => (
                  <li key={x}><Icon name="check" size={14} />{x}</li>
                ))}
              </ul>
            </section>
            <section className="mp-doc-section">
              <h2>Terms</h2>
              <ol className="mp-terms">
                {(termsParagraphs(selected.terms).length
                  ? termsParagraphs(selected.terms)
                  : CARE_TERMS.map(([title, copy]) => `${title}. ${copy}`)
                ).map((term, i) => (
                  <li key={i}>{term.replace(/^\d+\.\s*/, "")}</li>
                ))}
              </ol>
            </section>
            <section className="mp-doc-section">
              <h2>Payments</h2>
              <div className="mp-price-row">
                {billing.setup > 0 && (
                  <div><small>First payment</small><b>{money(billing.setup)}</b><em>Due at signup</em></div>
                )}
                <div><small>{billing.setup > 0 ? "Then" : "Payment"} per {billing.periodLabel}</small><b>{money(billing.recurring)}</b><em>{billing.paymentsPerYear} payment{billing.paymentsPerYear === 1 ? "" : "s"} a year</em></div>
                <div><small>Yearly total</small><b>{money(billing.annual)}</b><em>Not counting the first payment</em></div>
              </div>
            </section>
            <AgreementBilling key={selected.id} agreementId={selected.id} agreementStatus={selected.status} mode="member" show={show} />
          </div>
          {["sent", "viewed"].includes(selected.status) && (
            <div className="mp-sign">
              <h2>Accept this agreement</h2>
              <div className="ds-form-grid">
                <label className="ds-field">Your full legal name<input value={name} onChange={(e) => setName(e.target.value)} /></label>
                <label className="ds-field">Mobile number<input type="tel" autoComplete="tel" placeholder="(555) 555-5555" value={mobilePhone} onChange={(e) => setMobilePhone(e.target.value)} /></label>
              </div>
              <label className="mp-consent">
                <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
                <span>I have reviewed the complete {brand.program_name} Service Agreement, service schedule, pricing, and included benefits, and I agree to these terms.</span>
              </label>
              <label className="mp-consent">
                <input type="checkbox" checked={smsOptIn} onChange={(e) => setSmsOptIn(e.target.checked)} />
                <span>I agree to receive service-related text messages from {brand.name}, including appointment reminders, scheduling changes, technician arrival notices, work-status updates, report links, and support replies. Message frequency varies. Message and data rates may apply. Reply STOP to opt out or HELP for help. Consent is not a condition of purchase.</span>
              </label>
              <p className="ds-note">
                Review the <a href={`/legal/${brand.slug}/privacy`} target="_blank" rel="noreferrer">Privacy Policy</a> and <a href={`/legal/${brand.slug}/sms-terms`} target="_blank" rel="noreferrer">SMS Terms</a>.
              </p>
              <div className="ds-form-actions">
                <button className="ds-btn ds-btn-ghost" disabled={busy} onClick={decline}>Decline</button>
                <button className="ds-btn ds-btn-primary" disabled={busy || !agree} onClick={accept}>{busy ? "Saving…" : "Accept agreement"}</button>
              </div>
            </div>
          )}
          {selected.status === "accepted" && (
            <div className="mp-signed ok"><Icon name="check" size={16} /> Accepted{selected.accepted_by_name ? ` by ${selected.accepted_by_name}` : ""} on {new Date(selected.accepted_at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}</div>
          )}
          {selected.status === "declined" && (
            <div className="mp-signed bad">You declined this agreement. Contact your service team if you&apos;d like to reconsider.</div>
          )}
        </article>
      </div>
    );
  return (
    <div className="ds-page">
      <div className="ds-page-head mp-title"><div><h1>Agreement</h1><p>Your service plan, pricing and terms.</p></div></div>
      <section className="ds-card">
        {items.length ? (
          <div className="ds-list">
            {items.map((a) => (
              <button key={a.id} className="ds-route-pick" onClick={() => setSelected(a)}>
                <span className="ds-icon-tile"><Icon name="agreement" size={18} /></span>
                <span className="ds-item-body"><b>{a.title}</b><small>{startText(a) ? `Starts ${startText(a)}` : "Start date to be set"}</small></span>
                <span className="mp-agree-price"><b>{money(a.recurring_amount)}</b><small>{humanFrequency(a.billing_frequency)}</small></span>
                <StatusPill status={a.status} />
                <Icon name="chevron" size={16} />
              </button>
            ))}
          </div>
        ) : (
          <div className="mp-empty">
            <span className="ds-icon-tile"><Icon name="agreement" size={20} /></span>
            <h3>Your agreement is being prepared</h3>
            <p>Look around in the meantime. Your visits and benefits fill in once your team sends the agreement and you accept it.</p>
          </div>
        )}
      </section>
    </div>
  );
}
