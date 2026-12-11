"use client";
import { companyTimeZone } from "./company-time.mjs";
// Settings > Payments: connect the company's Stripe account and see money coming in.
import "./payments.css";
import { fetchAll } from "./fetch-all";
import { careInputToIso } from "./local-date-time-input";
import { useEffect, useState } from "react";
import { supabase as db } from "./supabase";
import { Icon } from "./theme/icons";
import { Card, Empty, Stat, StatusPill } from "./theme/ui";
import { cents, connectCall, longDate } from "./payments";

type ConnectState = {
  configured: boolean;
  livemode: boolean;
  can_manage: boolean;
  account: null | {
    stripe_account_id: string;
    charges_enabled: boolean;
    details_submitted: boolean;
    requirements_due: number;
    livemode: boolean;
  };
};

const PER_MONTH: Record<string, number> = { monthly: 1, quarterly: 1 / 3, semiannual: 1 / 6, annual: 1 / 12 };

export default function PaymentSettings({ organizationId, showToast }: { organizationId: string; showToast: (message: string) => void }) {
  const [connect, setConnect] = useState<ConnectState | null>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [payments, setPayments] = useState<any[]>([]),
    [monthPaid, setMonthPaid] = useState<number | null>(null),
    [billing, setBilling] = useState<any[]>([]),
    [unbilled, setUnbilled] = useState<any[]>([]);

  useEffect(() => {
    if (!organizationId) return;
    void (async () => {
      // Month start in Eastern time. The total reads every paid payment of
      // the month, not just the 40 shown in the list.
      const monthStartIso = careInputToIso(`${new Date().toLocaleDateString("en-CA", { timeZone: companyTimeZone() }).slice(0, 7)}-01T00:00`);
      const [state, pay, bill, signed, month] = await Promise.all([
        connectCall<ConnectState>({ action: "status", organization_id: organizationId }),
        db
          .from("payments")
          .select("id,amount,status,kind,description,failure_message,hosted_invoice_url,paid_at,created_at,members(first_name,last_name)")
          .eq("organization_id", organizationId)
          .order("created_at", { ascending: false })
          .limit(40),
        db
          .from("agreement_billing")
          .select("agreement_id,status,recurring_amount,billing_frequency")
          .eq("organization_id", organizationId),
        db
          .from("service_agreements")
          .select("id,title,setup_amount,recurring_amount,billing_frequency,accepted_at,members!inner(first_name,last_name,organization_id)")
          .eq("status", "accepted")
          .eq("members.organization_id", organizationId)
          .order("accepted_at", { ascending: false })
          .limit(200),
        fetchAll(() =>
          db
            .from("payments")
            .select("id,amount")
            .eq("organization_id", organizationId)
            .eq("status", "paid")
            .gte("paid_at", monthStartIso)
            .order("id"),
        ),
      ]);
      setMonthPaid(month.error ? null : month.data.reduce((sum: number, p: any) => sum + Number(p.amount || 0), 0));
      if (state.error) setError(state.error);
      else setConnect(state.data!);
      setPayments(pay.data || []);
      setBilling(bill.data || []);
      const started = new Set((bill.data || []).filter((b: any) => b.status !== "card_needed").map((b: any) => b.agreement_id));
      setUnbilled(
        (signed.data || []).filter(
          (a: any) => !started.has(a.id) && (Number(a.setup_amount) > 0 || Number(a.recurring_amount) > 0),
        ),
      );
    })();
  }, [organizationId]);

  const onboard = async () => {
    setBusy(true);
    const { data, error } = await connectCall<{ url: string }>({
      action: "onboard",
      organization_id: organizationId,
      origin: window.location.origin,
    });
    setBusy(false);
    if (error || !data?.url) return showToast(error || "Stripe could not be opened.");
    window.location.assign(data.url);
  };

  const account = connect?.account,
    ready = Boolean(account?.charges_enabled),
    monthStart = new Date(new Date().getFullYear(), new Date().getMonth(), 1).getTime(),
    collected =
      monthPaid ??
      payments
        .filter((p) => p.status === "paid" && new Date(p.paid_at || p.created_at).getTime() >= monthStart)
        .reduce((sum, p) => sum + Number(p.amount || 0), 0),
    active = billing.filter((b) => b.status === "active"),
    pastDue = billing.filter((b) => b.status === "past_due"),
    mrr = [...active, ...pastDue].reduce(
      (sum, b) => sum + Number(b.recurring_amount || 0) * (PER_MONTH[b.billing_frequency] ?? 1),
      0,
    ),
    dashboard = `https://dashboard.stripe.com/${connect?.livemode ? "" : "test/"}payments`;

  return (
    <div className="ds-stack">
      <Card
        title={
          <>
            Card payments
            {connect && !connect.livemode && connect.configured && <span className="pay-test">Test mode</span>}
          </>
        }
        meta="Paid straight into your own Stripe account"
      >
        <div className="ds-card-body">
          {error ? (
            <div className="ds-alert-bad">{error}</div>
          ) : !connect ? (
            <p className="ds-note">Checking your Stripe connection…</p>
          ) : !connect.configured ? (
            <div className="pay-connect">
              <span className="pay-connect-icon"><Icon name="alert" size={20} /></span>
              <div>
                <h3>Card payments aren&apos;t switched on yet</h3>
                <p>ReWash Club&apos;s Stripe key hasn&apos;t been added on the server. Once it is, you can connect your Stripe account here.</p>
              </div>
            </div>
          ) : ready ? (
            <div className="pay-connect">
              <span className="pay-connect-icon is-ok"><Icon name="check" size={20} /></span>
              <div>
                <h3>Stripe is connected</h3>
                <p>
                  Customers add a card when they accept their agreement. The first payment is charged right away and the plan
                  price is billed automatically. Refunds, payouts and disputes are handled in your Stripe dashboard.
                </p>
                <div className="pay-actions">
                  <a className="ds-btn" href={dashboard} target="_blank" rel="noreferrer">Open Stripe dashboard</a>
                  {connect.can_manage && account!.requirements_due > 0 && (
                    <button className="ds-btn ds-btn-primary" disabled={busy} onClick={onboard}>
                      {busy ? "Opening…" : `Stripe needs ${account!.requirements_due} more detail${account!.requirements_due === 1 ? "" : "s"}`}
                    </button>
                  )}
                </div>
              </div>
            </div>
          ) : (
            <div className="pay-connect">
              <span className={`pay-connect-icon ${account ? "is-warn" : ""}`}><Icon name="settings" size={20} /></span>
              <div>
                <h3>{account ? "Finish your Stripe setup" : "Get paid by card"}</h3>
                <p>
                  {account
                    ? "Stripe still needs a few details before you can take payments. It takes about five minutes."
                    : "Connect a Stripe account so customers can pay by card when they sign. Money goes straight to your bank; ReWash Club never holds it."}
                </p>
                {!account && (
                  <ol className="pay-steps">
                    <li>Click Connect Stripe and sign in or create a Stripe account.</li>
                    <li>Add your business details and the bank account for payouts.</li>
                    <li>Come back here. New agreements will ask customers for a card.</li>
                  </ol>
                )}
                <div className="pay-actions">
                  {connect.can_manage ? (
                    <button className="ds-btn ds-btn-primary" disabled={busy} onClick={onboard}>
                      {busy ? "Opening Stripe…" : account ? "Continue Stripe setup" : "Connect Stripe"}
                    </button>
                  ) : (
                    <span className="ds-note">Ask your company owner or an admin to connect Stripe.</span>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </Card>

      {ready && (
        <>
          <div className="ds-stats">
            <Stat label="Collected this month" value={new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(collected)} />
            <Stat label="Monthly recurring" value={new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(mrr)} sub={`${active.length + pastDue.length} plan${active.length + pastDue.length === 1 ? "" : "s"} billing`} />
            <Stat label="Past due" value={pastDue.length} tone={pastDue.length ? "bad" : undefined} sub={pastDue.length ? "Card needs updating" : "All caught up"} />
            <Stat label="Card needed" value={unbilled.length} tone={unbilled.length ? "warn" : undefined} sub="Signed, no card yet" />
          </div>

          {unbilled.length > 0 && (
            <Card title="Signed, no card yet" meta="Open the agreement to copy a card link for them">
              <ul className="ds-list">
                {unbilled.slice(0, 20).map((a) => (
                  <li key={a.id} className="ds-row">
                    <div className="ds-row-body">
                      <b>{`${a.members?.first_name || ""} ${a.members?.last_name || ""}`.trim() || "Customer"}</b>
                      <small>
                        {a.title} · signed {longDate(a.accepted_at)}
                      </small>
                    </div>
                    <StatusPill status="card_needed" />
                  </li>
                ))}
              </ul>
            </Card>
          )}

          <Card title="Recent payments" meta="Refunds and payouts are in your Stripe dashboard" flush>
            {payments.length ? (
              <div className="ds-table-wrap">
                <table className="ds-table">
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Customer</th>
                      <th>Payment</th>
                      <th className="ds-num">Amount</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {payments.map((p) => (
                      <tr key={p.id}>
                        <td>{longDate(p.paid_at || p.created_at)}</td>
                        <td>{`${p.members?.first_name || ""} ${p.members?.last_name || ""}`.trim() || "Customer"}</td>
                        <td>
                          {p.description || "Payment"}
                          {p.status === "failed" && p.failure_message && <small className="pay-fail">{p.failure_message}</small>}
                        </td>
                        <td className="ds-num">{cents(Math.round(Number(p.amount) * 100))}</td>
                        <td>
                          {p.hosted_invoice_url ? (
                            <a href={p.hosted_invoice_url} target="_blank" rel="noreferrer"><StatusPill status={p.status} /></a>
                          ) : (
                            <StatusPill status={p.status} />
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <Empty>No payments yet. They show up here as soon as a customer is charged.</Empty>
            )}
          </Card>
        </>
      )}
    </div>
  );
}
