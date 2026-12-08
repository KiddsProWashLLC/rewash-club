"use client";
import "./member-agreements.css";
import "./member-agreement-consent.css";
import { useEffect, useState } from "react";
import { supabase as db } from "./supabase";
import {
  CARE_SERVICES,
  CARE_TERMS,
  DEFAULT_BENEFITS,
  DEFAULT_SCHEDULE,
} from "./agreement-content";
import { billingSummary, termsParagraphs } from "./plan-helpers";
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
  const billing = selected ? billingSummary(selected) : null;
  if (selected && billing)
    return (
      <section className="member-agreement-detail">
        <button className="agreement-back" onClick={() => setSelected(null)}>
          ← Back to agreements
        </button>
        <article>
          <div className="member-agreement-brand">
            <img src={brand.logo_url || "/rewash-club-logo.png"} alt={brand.name} />
            <span>
              <small>SERVICE AGREEMENT</small>
              <b>{String(selected.status).toUpperCase()}</b>
            </span>
          </div>
          <h1>{selected.title}</h1>
          <p>
            Prepared for {member.first_name} {member.last_name}
          </p>
          <div className="member-agreement-pricing">
            <span>
              <small>{selected.billing_frequency} service plan</small>
              <b>{money(selected.recurring_amount)}</b>
            </span>
            <span>
              <small>Initial investment</small>
              <b>{money(selected.setup_amount)}</b>
            </span>
            <span>
              <small>Starts</small>
              <b>
                {selected.starts_on
                  ? new Date(
                      selected.starts_on + "T12:00:00",
                    ).toLocaleDateString()
                  : "Upon acceptance"}
              </b>
            </span>
          </div>
          {selected.service_agreement_items?.length > 0 && (
            <div className="member-agreement-services">
              <h2>Included services</h2>
              {selected.service_agreement_items.map((x: any) => (
                <div key={x.id}>
                  <span>
                    <b>{x.name}</b>
                    <small>{x.description}</small>
                  </span>
                  <em>{money(x.quantity * x.unit_price)}</em>
                </div>
              ))}
            </div>
          )}
          <div className="digital-care-agreement">
            <section>
              <p className="eyebrow">SERVICE SCHEDULE</p>
              <h2>Your four-visit {brand.program_name} plan</h2>
              <div className="member-schedule-table">
                <div className="member-schedule-row head">
                  <b>Services</b>
                  {[1, 2, 3, 4].map((q) => (
                    <b key={q}>
                      {agreementLabels(selected)[q - 1]}
                      <small>
                        {(selected.visit_months || {})[String(q)] ||
                          ["January", "April", "July", "October"][q - 1]}
                      </small>
                    </b>
                  ))}
                </div>
                {agreementServices(selected).map(([service, copy]) => (
                  <div className="member-schedule-row" key={service}>
                    <span>
                      <b>{service}</b>
                      {copy && <small>{copy}</small>}
                    </span>
                    {[1, 2, 3, 4].map((q) => (
                      <i key={q}>
                        {(
                          (selected.service_schedule &&
                            selected.service_schedule[service]) ||
                          DEFAULT_SCHEDULE[service] ||
                          []
                        ).includes(q)
                          ? "✓"
                          : ""}
                      </i>
                    ))}
                  </div>
                ))}
              </div>
              <ul className="member-benefits">
                {(selected.included_benefits?.length
                  ? selected.included_benefits
                  : DEFAULT_BENEFITS
                ).map((x: string) => (
                  <li key={x}>{x}</li>
                ))}
              </ul>
            </section>
            <section className="member-agreement-terms">
              <p className="eyebrow">SERVICE AGREEMENT</p>
              <h2>Terms you are accepting</h2>
              <div className="care-term-list">
                {(termsParagraphs(selected.terms).length
                  ? termsParagraphs(selected.terms)
                  : CARE_TERMS.map(([title, copy]) => `${title} — ${copy}`)
                ).map((term, i) => (
                  <div key={i}>
                    <span>{i + 1}</span>
                    <p>{term.replace(/^\d+\.\s*/, "")}</p>
                  </div>
                ))}
              </div>
            </section>
            <section className="payment-schedule">
              <p className="eyebrow">PAYMENT SCHEDULE</p>
              <h2>{billing.cadence} investment</h2>
              <div>
                {billing.setup > 0 && (
                  <span>
                    <small>Initial payment</small>
                    <b>{money(billing.setup)}</b>
                    <em>Due when your plan starts</em>
                  </span>
                )}
                <span>
                  <small>
                    {billing.setup > 0 ? "Then" : "Payment"} per {billing.periodLabel}
                  </small>
                  <b>{money(billing.recurring)}</b>
                  <em>
                    {billing.paymentsPerYear} payment
                    {billing.paymentsPerYear === 1 ? "" : "s"} per year
                  </em>
                </span>
                <span>
                  <small>Annual recurring value</small>
                  <b>{money(billing.annual)}</b>
                  <em>Not including the initial payment</em>
                </span>
              </div>
            </section>
          </div>
          {["sent", "viewed"].includes(selected.status) && (
            <div className="member-agreement-accept">
              <label>
                Legal name
                <input value={name} onChange={(e) => setName(e.target.value)} />
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={agree}
                  onChange={(e) => setAgree(e.target.checked)}
                />{" "}
                I have reviewed the complete {brand.program_name} Service Agreement, service
                schedule, pricing, and included benefits, and I agree to these
                terms.
              </label>
              <div className="agreement-sms-consent">
                <label>
                  Mobile number
                  <input type="tel" autoComplete="tel" placeholder="(555) 555-5555" value={mobilePhone} onChange={(e) => setMobilePhone(e.target.value)} />
                </label>
                <label>
                  <input type="checkbox" checked={smsOptIn} onChange={(e) => setSmsOptIn(e.target.checked)} />{" "}
                  I agree to receive service-related text messages from {brand.name}, including appointment reminders, scheduling changes, technician arrival notices, work-status updates, report links, and support replies. Message frequency varies. Message and data rates may apply. Reply STOP to opt out or HELP for help. Consent is not a condition of purchase.
                </label>
                <p>
                  Review the <a href={`/legal/${brand.slug}/privacy`} target="_blank" rel="noreferrer">Privacy Policy</a> and <a href={`/legal/${brand.slug}/sms-terms`} target="_blank" rel="noreferrer">SMS Terms</a>.
                </p>
              </div>
              <div>
                <button className="secondary" disabled={busy} onClick={decline}>
                  Decline
                </button>
                <button className="agreement-accept-button" disabled={busy || !agree} onClick={accept}>
                  {busy ? "Saving…" : "Accept agreement"}
                </button>
              </div>
            </div>
          )}
          {selected.status === "accepted" && (
            <div className="agreement-accepted">
              ✓ Accepted by {selected.accepted_by_name} on{" "}
              {new Date(selected.accepted_at).toLocaleDateString()}
            </div>
          )}
          {selected.status === "declined" && (
            <div className="agreement-declined">
              Agreement declined. Contact your service team if you would like to
              reconsider.
            </div>
          )}
        </article>
      </section>
    );
  return (
    <section>
      <div className="live-title">
        <p>{brand.program_name.toUpperCase()} SERVICE PLAN</p>
        <h1>Agreements</h1>
        <span>Review your service pricing, terms, and acceptance status.</span>
      </div>
      <div className="member-agreement-list">
        {items.length ? (
          items.map((a) => (
            <button key={a.id} onClick={() => setSelected(a)}>
              <span>
                <small>{a.status.replaceAll("_", " ")}</small>
                <b>{a.title}</b>
                <em>
                  {a.starts_on
                    ? "Starts " +
                      new Date(a.starts_on + "T12:00:00").toLocaleDateString()
                    : "Start date pending"}
                </em>
              </span>
              <span>
                <b>{money(a.recurring_amount)}</b>
                <small>{a.billing_frequency}</small>
                <em>Review →</em>
              </span>
            </button>
          ))
        ) : (
          <div className="live-empty agreement-preparing">
            <i>▤</i>
            <b>Your agreement is being prepared</b>
            <span>
              You can explore your portal now. Your service details, visits, and
              benefits will populate after your team sends the agreement and you
              accept it.
            </span>
          </div>
        )}
      </div>
    </section>
  );
}
