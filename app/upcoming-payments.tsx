"use client";
import { companyTimeZone } from "./company-time.mjs";
/* eslint-disable @typescript-eslint/no-explicit-any -- Supabase rows are untyped across this app */
// Upcoming payments: when money is coming in. Plan charges Stripe will take
// from saved cards, open invoices by due date, plus what needs a nudge:
// failed payments, cards about to expire and signed plans with no card.
// Reads only tables the app already has (agreement_billing, payments,
// service_agreements, invoices); no new SQL.
import { fetchAll } from "./fetch-all";
import "./upcoming-payments.css";
import { useEffect, useMemo, useState } from "react";
import { supabase as db } from "./supabase";
import { Icon } from "./theme/icons";
import { Empty, PageHead, Stat, StatusPill, initialsOf } from "./theme/ui";
import { openRecord } from "./admin-links";
import { billingCall, cardLabel as paymentCardLabel } from "./payments";
import { DEFAULT_FEATURES, type BusinessFeatures } from "./business-features";
import {
  addDaysKey,
  expiringCards,
  openInvoices,
  pastDue,
  plansWithoutCard,
  sumAmount,
  upcomingCharges,
  whenLabel,
  within,
} from "./upcoming-payments-math";

const money = (n: number) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: Number(n) % 1 ? 2 : 0 }).format(n || 0);
const todayEastern = () => new Date().toLocaleDateString("en-CA", { timeZone: companyTimeZone() });
const dayHeading = (key: string) =>
  new Date(`${key}T12:00:00`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
const shortDay = (key: string) => new Date(`${key}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" });
const cardLabel = (row: any) => paymentCardLabel(row);
const personName = (m?: any) => `${m?.first_name || ""} ${m?.last_name || ""}`.trim() || "Member";
const RANGES = [
  [7, "7 days"],
  [30, "30 days"],
  [90, "90 days"],
] as const;

type Entry =
  | { kind: "plan"; key: string; date: string; amount: number; member: any; title: string; card: string; projected: boolean; cardExpired: boolean; agreementId: string; memberId: string }
  | { kind: "invoice"; key: string; date: string; amount: number; member: any; title: string; number: string | number; invoiceId: string };

export default function UpcomingPayments({
  organizationId,
  navigate,
  showToast,
  features = DEFAULT_FEATURES,
}: {
  organizationId: string;
  navigate: (section: string) => void;
  showToast: (message: string) => void;
  features?: BusinessFeatures;
}) {
  const [billing, setBilling] = useState<any[]>([]),
    [agreements, setAgreements] = useState<any[]>([]),
    [invoices, setInvoices] = useState<any[]>([]),
    [paid, setPaid] = useState<any[]>([]),
    [account, setAccount] = useState<any>(undefined),
    [range, setRange] = useState<number>(30),
    [busy, setBusy] = useState(""),
    [loading, setLoading] = useState(true),
    [error, setError] = useState("");
  const today = todayEastern();

  const load = async () => {
    const since = new Date(Date.now() - 30 * 86400000).toISOString();
    const [b, ag, inv, pay, acct] = await Promise.all([
      fetchAll(() =>
        db
          .from("agreement_billing")
          .select(
            "agreement_id,member_id,status,recurring_amount,billing_frequency,next_payment_on,card_brand,card_last4,card_exp,last_error,updated_at,members(first_name,last_name,phone),service_agreements(title)",
          )
          .eq("organization_id", organizationId)
          .order("agreement_id"),
      ),
      features.plans
        ? fetchAll(() =>
            db
              .from("service_agreements")
              .select("id,title,status,recurring_amount,billing_frequency,member_id,members!inner(first_name,last_name,phone,organization_id)")
              .eq("members.organization_id", organizationId)
              .eq("status", "accepted")
              .order("id"),
          )
        : Promise.resolve({ data: [], error: null } as any),
      features.oneTime
        ? db
            .from("invoices")
            .select("id,number,title,status,total,amount_paid,due_date,member_id,members(first_name,last_name,phone)")
            .eq("organization_id", organizationId)
            .in("status", ["sent", "viewed"])
        : Promise.resolve({ data: [], error: null } as any),
      db
        .from("payments")
        .select("id,amount,status,paid_at,kind")
        .eq("organization_id", organizationId)
        .eq("status", "paid")
        .gte("paid_at", since),
      db.from("payment_accounts").select("charges_enabled").eq("organization_id", organizationId).maybeSingle(),
    ]);
    if (b.error) setError("Payments couldn't be loaded. Turn on card payments in Settings > Payments first.");
    else setError("");
    setBilling(b.data || []);
    setAgreements(ag.data || []);
    setInvoices(inv.data || []); // a missing invoices table just means no invoices
    setPaid(pay.data || []);
    setAccount(acct.data || null);
    setLoading(false);
  };

  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 60000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [organizationId, features.plans, features.oneTime]);

  const charges = useMemo(() => upcomingCharges(billing, today, 90), [billing, today]);
  const failed = useMemo(() => pastDue(billing), [billing]);
  const expiring = useMemo(() => expiringCards(billing, today, 45), [billing, today]);
  const noCard = useMemo(() => plansWithoutCard(agreements, billing), [agreements, billing]);
  const owed = useMemo(() => openInvoices(invoices, today), [invoices, today]);
  const overdue = owed.filter((i) => i.overdue);
  const undated = owed.filter((i) => !i.dueOn);

  const next7 = within(charges, today, 7),
    next30 = within(charges, today, 30);
  const invoices30 = owed.filter((i) => i.dueOn && !i.overdue && i.dueOn <= addDaysKey(today, 30));
  const collected = sumAmount(paid.map((p) => ({ amount: Number(p.amount || 0) })));

  const end = addDaysKey(today, range);
  const entries: Entry[] = [
    ...charges
      .filter((c) => c.date <= end)
      .map((c) => ({
        kind: "plan" as const,
        key: c.key,
        date: c.date,
        amount: c.amount,
        member: c.row.members,
        title: c.row.service_agreements?.title || "Service plan",
        card: cardLabel(c.row),
        projected: c.projected,
        cardExpired: c.cardExpired,
        agreementId: c.agreementId,
        memberId: c.memberId,
      })),
    ...owed
      .filter((i) => i.dueOn && !i.overdue && i.dueOn <= end)
      .map((i) => ({
        kind: "invoice" as const,
        key: `inv:${i.row.id}`,
        date: i.dueOn as string,
        amount: i.owed,
        member: i.row.members,
        title: i.row.title || "Invoice",
        number: i.row.number,
        invoiceId: i.row.id,
      })),
  ].sort((a, b) => a.date.localeCompare(b.date) || b.amount - a.amount);
  const days = [...new Set(entries.map((e) => e.date))];

  // Make a secure card link and open a text to the customer with it.
  const textCardLink = async (agreementId: string, member: any, why: "failed" | "expiring" | "new") => {
    setBusy(`link:${agreementId}`);
    const { data, error } = await billingCall<{ url: string }>({
      action: "checkout",
      agreement_id: agreementId,
      origin: window.location.origin,
    });
    setBusy("");
    if (error || !data?.url) return showToast(error || "Couldn't make a card link.");
    await navigator.clipboard?.writeText(data.url).catch(() => undefined);
    const hi = member?.first_name ? `Hi ${member.first_name}, ` : "Hi, ";
    const text =
      why === "failed"
        ? `${hi}your last plan payment didn't go through. Here's a secure link to update your card: ${data.url}`
        : why === "expiring"
          ? `${hi}the card on file for your plan expires soon. Here's a secure link to add your new card: ${data.url}`
          : `${hi}here's the secure link to add your card for your plan: ${data.url}`;
    if (member?.phone) {
      window.location.assign(`sms:${member.phone}${/iPhone|iPad|Mac/.test(navigator.userAgent) ? "&" : "?"}body=${encodeURIComponent(text)}`);
      showToast("Card link copied and a text started. It works for 24 hours.");
    } else showToast("Card link copied (no phone on file). It works for 24 hours.");
  };

  const retry = async (agreementId: string) => {
    setBusy(`retry:${agreementId}`);
    const { data, error } = await billingCall<{ paid: boolean; amount_cents: number; reason?: string }>({
      action: "retry",
      agreement_id: agreementId,
    });
    setBusy("");
    if (error) return showToast(error);
    showToast(data?.paid ? `Payment of ${money((data.amount_cents || 0) / 100)} went through.` : `Still declined: ${data?.reason || "the card couldn't be charged."}`);
    setTimeout(() => void load(), 2500);
  };

  const openAgreement = (agreementId: string, memberId?: string) =>
    openRecord(navigate, { section: "Agreements", agreementId, memberId });
  const openInvoice = (id: string) => openRecord(navigate, { section: "Invoices", recordId: id });

  if (loading)
    return (
      <section className="ds-page up-page">
        <PageHead title="Upcoming payments" />
        <Empty>Loading payments…</Empty>
      </section>
    );

  const attention = failed.length + expiring.length + noCard.length + overdue.length;
  const stripeOff = account !== undefined && !account?.charges_enabled;

  return (
    <section className="ds-page up-page">
      <PageHead
        title="Upcoming payments"
        subtitle="When money is coming in: saved-card plan payments and invoices due, and anything that needs a nudge."
      />
      {error && <p className="ds-callout up-warn">{error}</p>}
      {stripeOff && !error && (
        <p className="ds-callout up-warn">
          Card payments aren&apos;t turned on yet, so no automatic payments are scheduled.{" "}
          <button className="ds-link" onClick={() => navigate("Payments")}>
            Set up payments
          </button>
        </p>
      )}

      <div className="ds-stats">
        <Stat label="Next 7 days" value={money(sumAmount(next7))} sub={`${next7.length} card payment${next7.length === 1 ? "" : "s"}`} onClick={() => setRange(7)} />
        <Stat
          label="Next 30 days"
          value={money(sumAmount(next30) + sumAmount(invoices30.map((i) => ({ amount: i.owed }))))}
          sub={
            invoices30.length
              ? `${money(sumAmount(next30))} cards + ${money(sumAmount(invoices30.map((i) => ({ amount: i.owed }))))} invoices`
              : `${next30.length} card payment${next30.length === 1 ? "" : "s"}`
          }
          onClick={() => setRange(30)}
        />
        <Stat
          label="Failed payments"
          value={money(sumAmount(failed.map((f) => ({ amount: Number(f.recurring_amount || 0) }))))}
          sub={failed.length ? `${failed.length} need a new card or retry` : "None"}
          tone={failed.length ? "bad" : "ok"}
        />
        <Stat label="Collected last 30 days" value={money(collected)} sub={`${paid.length} payment${paid.length === 1 ? "" : "s"}`} />
      </div>

      {attention > 0 && (
        <section className="ds-card ds-card-flush up-attention">
          <div className="ds-card-head">
            <h2>Needs a nudge</h2>
            <span className="ds-count">{attention}</span>
          </div>
          {failed.map((b) => (
            <div className="ds-item up-row" key={`f-${b.agreement_id}`}>
              <span className="ds-avatar up-avatar up-bad">{initialsOf(b.members?.first_name, b.members?.last_name)}</span>
              <div className="ds-item-body">
                <b>
                  {personName(b.members)} <StatusPill status="past_due" label="Payment failed" />
                </b>
                <small>
                  {money(Number(b.recurring_amount || 0))} · {b.service_agreements?.title || "Service plan"}
                  {cardLabel(b) ? ` · ${cardLabel(b)}` : ""}. Stripe retries on its own over the next few days.
                </small>
              </div>
              <div className="ds-item-actions">
                <button className="ds-btn ds-btn-sm" disabled={Boolean(busy)} onClick={() => retry(b.agreement_id)}>
                  {busy === `retry:${b.agreement_id}` ? "Trying…" : "Retry now"}
                </button>
                <button className="ds-btn ds-btn-sm ds-btn-primary" disabled={Boolean(busy)} onClick={() => textCardLink(b.agreement_id, b.members, "failed")}>
                  {busy === `link:${b.agreement_id}` ? "Making link…" : "Text card link"}
                </button>
              </div>
            </div>
          ))}
          {expiring.map(({ row: b, expiresOn }) => (
            <div className="ds-item up-row" key={`e-${b.agreement_id}`}>
              <span className="ds-avatar up-avatar up-warn-dot">{initialsOf(b.members?.first_name, b.members?.last_name)}</span>
              <div className="ds-item-body">
                <b>
                  {personName(b.members)}{" "}
                  <StatusPill status={expiresOn < today ? "expired" : "pending"} label={expiresOn < today ? "Card expired" : "Card expiring"} />
                </b>
                <small>
                  {cardLabel(b) || "Card"} {expiresOn < today ? "expired" : "expires"} {shortDay(expiresOn)}
                  {b.next_payment_on ? ` · next payment ${shortDay(b.next_payment_on)}` : ""}
                </small>
              </div>
              <div className="ds-item-actions">
                <button className="ds-btn ds-btn-sm" disabled={Boolean(busy)} onClick={() => textCardLink(b.agreement_id, b.members, "expiring")}>
                  {busy === `link:${b.agreement_id}` ? "Making link…" : "Text card link"}
                </button>
              </div>
            </div>
          ))}
          {noCard.map((a) => (
            <div className="ds-item up-row" key={`n-${a.id}`}>
              <span className="ds-avatar up-avatar">{initialsOf(a.members?.first_name, a.members?.last_name)}</span>
              <div className="ds-item-body">
                <b>
                  {personName(a.members)} <StatusPill status="card_needed" label="No card on file" />
                </b>
                <small>
                  {a.title || "Service plan"} · {money(Number(a.recurring_amount || 0))} per{" "}
                  {{ quarterly: "quarter", semiannual: "6 months", annual: "year" }[String(a.billing_frequency)] || "month"}. Nothing charges until they add a card.
                </small>
              </div>
              <div className="ds-item-actions">
                <button className="ds-btn ds-btn-sm" onClick={() => openAgreement(a.id, a.member_id)}>
                  Open
                </button>
                {!stripeOff && (
                  <button className="ds-btn ds-btn-sm" disabled={Boolean(busy)} onClick={() => textCardLink(a.id, a.members, "new")}>
                    {busy === `link:${a.id}` ? "Making link…" : "Text card link"}
                  </button>
                )}
              </div>
            </div>
          ))}
          {overdue.map((i) => (
            <button className="ds-item up-row up-click" key={`o-${i.row.id}`} onClick={() => openInvoice(i.row.id)}>
              <span className="ds-avatar up-avatar up-bad">{initialsOf(i.row.members?.first_name, i.row.members?.last_name)}</span>
              <span className="ds-item-body">
                <b>
                  {personName(i.row.members)} <StatusPill status="overdue" />
                </b>
                <small>
                  Invoice #{i.row.number} · {money(i.owed)} was due {shortDay(i.dueOn as string)} ({whenLabel(today, i.dueOn as string)})
                </small>
              </span>
              <Icon name="chevron" size={16} />
            </button>
          ))}
        </section>
      )}

      <section className="ds-card ds-card-flush up-timeline">
        <div className="ds-card-head up-head">
          <h2>Coming in</h2>
          <div className="ds-seg" role="group" aria-label="How far ahead">
            {RANGES.map(([n, label]) => (
              <button key={n} aria-pressed={range === n} onClick={() => setRange(n)}>
                {label}
              </button>
            ))}
          </div>
        </div>
        {days.length ? (
          days.map((d) => {
            const rows = entries.filter((e) => e.date === d);
            return (
              <div className="up-day" key={d}>
                <div className="up-day-head">
                  <b>{d === today ? "Today" : dayHeading(d)}</b>
                  {d !== today && <span>{whenLabel(today, d)}</span>}
                  <b className="up-day-total">{money(sumAmount(rows))}</b>
                </div>
                {rows.map((e) => (
                  <button
                    className="ds-item up-row up-click"
                    key={e.key}
                    onClick={() => (e.kind === "plan" ? openAgreement(e.agreementId, e.memberId) : openInvoice(e.invoiceId))}
                  >
                    <span className="ds-avatar up-avatar">{initialsOf(e.member?.first_name, e.member?.last_name)}</span>
                    <span className="ds-item-body">
                      <b>{personName(e.member)}</b>
                      <small>
                        {e.kind === "plan" ? (
                          <>
                            {e.title}
                            {e.card ? ` · ${e.card}` : ""}
                            {e.projected ? " · repeats" : ""}
                          </>
                        ) : (
                          <>Invoice #{e.number} due · {e.title}</>
                        )}
                      </small>
                      {e.kind === "plan" && e.cardExpired && <small className="ds-tone-bad">Card expires before this payment</small>}
                    </span>
                    <span className="up-amount">
                      <b>{money(e.amount)}</b>
                      <small>{e.kind === "plan" ? "Auto card" : "Invoice"}</small>
                    </span>
                  </button>
                ))}
              </div>
            );
          })
        ) : (
          <Empty>
            <b>No payments scheduled in the next {range} days.</b>
            <br />
            Payments show here once a customer saves a card on a signed plan
            {features.oneTime ? ", or when an invoice has a due date" : ""}.
          </Empty>
        )}
        {undated.length > 0 && (
          <div className="up-undated">
            <span>
              {undated.length} open invoice{undated.length === 1 ? "" : "s"} with no due date ({money(sumAmount(undated.map((i) => ({ amount: i.owed }))))})
            </span>
            <button className="ds-link" onClick={() => navigate("Invoices")}>
              Open invoices <Icon name="chevron" size={14} />
            </button>
          </div>
        )}
      </section>
      <p className="ds-note up-foot">
        Card payments use the next date Stripe has on file; later repeats are worked out from each plan&apos;s billing period. Stripe takes its fee and pays out to your bank on its normal schedule.
      </p>
    </section>
  );
}
