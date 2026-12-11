"use client";
import { companyTimeZone } from "../company-time.mjs";
import { useEffect, useState } from "react";
import { supabase as db } from "../supabase";
import { useAuthSession } from "../use-auth-session";
import "../theme/design-system.css";
import "../theme/auth.css";
import "./rewash-owner.css";
import { Icon } from "../theme/icons";
import { PageHead, Stat } from "../theme/ui";
import { callFunction, longDate } from "../payments";
import type { CrmAccess } from "../../supabase/functions/_shared/crm-access.mjs";
import type { CrmPlan, CrmSubscription } from "../crm-billing-settings";
import "../payments.css";
import "../crm-billing.css";
const PLATFORM_OWNER_EMAIL = "kiddsprowash@gmail.com";
type CrmCompany = {
  organization_id: string;
  subscription: (CrmSubscription & { stripe_customer_id: string | null; stripe_subscription_id: string | null }) | null;
  access: CrmAccess;
};
type CrmOverview = {
  configured: boolean;
  livemode: boolean;
  webhook_ready: boolean;
  plans: (CrmPlan & { sort: number })[];
  companies: CrmCompany[];
  text_addon?: Record<string, OwnerTextAddon | null>;
};
type OwnerTextAddon = {
  sql_needed: boolean;
  exempt: boolean;
  status: string;
  unlocked: boolean;
  unlimited: boolean;
  allowance: number;
  used: number;
  sent: number;
  credits: number;
  left: number | null;
};
const textAddonLabel = (t?: OwnerTextAddon | null) =>
  !t || t.sql_needed
    ? "–"
    : t.exempt
      ? `Included · ${t.sent.toLocaleString("en-US")} sent this month`
      : t.status === "comped"
        ? `Free · ${Number(t.left).toLocaleString("en-US")} texts left`
        : t.unlocked
          ? `${t.status === "past_due" ? "Payment failed" : "Paid"} · ${Number(t.left).toLocaleString("en-US")} texts left`
          : "Not added";
const pilotCall = (body: Record<string, unknown>) => callFunction<any>("create-pilot-company", body);
const crmOwner = (body: Record<string, unknown>) => callFunction<CrmOverview>("crm-billing", body);
type PilotStatus = "invited" | "signed_in" | "setup_started" | "ready";
type Org = {
  id: string;
  name: string;
  slug: string;
  program_name: string;
  subscription_status: string;
  support_email: string;
  created_at: string;
  pilot_status?: PilotStatus;
  last_sign_in_at?: string | null;
  texting?: Texting;
};
type Texting = {
  state: "closed" | "none" | "twilio_suspended" | "paused" | "main" | "subaccount";
  label: string;
  account_sid: string | null;
  paused_reason: string | null;
  paused_at: string | null;
  can_pause: boolean;
  can_resume: boolean;
};
export default function ReWashOwner() {
  // The owner console is ReWash Club's own page: wear the House Wave colors.
  useEffect(() => {
    document.documentElement.classList.add("rw-platform");
    return () => document.documentElement.classList.remove("rw-platform");
  }, []);
  const { session, loading } = useAuthSession();
  const authorized =
    session?.user.app_metadata?.platform_role === "owner" &&
    session.user.email?.toLowerCase() === PLATFORM_OWNER_EMAIL;
  const [orgs, setOrgs] = useState<Org[]>([]),
    [adding, setAdding] = useState(false),
    [saving, setSaving] = useState(false),
    [resending, setResending] = useState(""),
    [switching, setSwitching] = useState(""),
    [deleting, setDeleting] = useState(""),
    [deleteTarget, setDeleteTarget] = useState<Org | null>(null),
    [deleteName, setDeleteName] = useState(""),
    [notice, setNotice] = useState(""),
    [crm, setCrm] = useState<CrmOverview | null>(null),
    [billingTarget, setBillingTarget] = useState<Org | null>(null),
    [planEdit, setPlanEdit] = useState<null | { key: string; name: string; description: string; monthly_price: string; member_limit: string; active: boolean; sort: number; isNew: boolean }>(null),
    [crmBusy, setCrmBusy] = useState(""),
    [textingBusy, setTextingBusy] = useState(""),
    [error, setError] = useState("");
  const [form, setForm] = useState({
    name: "",
    slug: "",
    owner_email: "",
    program_name: "Service Plan",
    primary_color: "#0797b4",
    accent_color: "#ef4050",
  });
  useEffect(() => {
    if (authorized) load();
    else setOrgs([]);
  }, [authorized]);
  const load = async () => {
    setError("");
    const { data, error } = await pilotCall({ action: "pilot_statuses" });
    if (error)
      return setError(
        error || "Pilot status could not be loaded.",
      );
    setOrgs(data?.companies || []);
    const billing = await crmOwner({ action: "owner_list" });
    if (billing.data) setCrm(billing.data);
  };
  const setTexting = async (org: Org, pause: boolean) => {
    setTextingBusy(org.id);
    setError("");
    setNotice("");
    const { error } = await pilotCall({ action: pause ? "texting_pause" : "texting_resume", organization_id: org.id });
    setTextingBusy("");
    if (error) return setError(error);
    setNotice(
      pause
        ? `Texting paused for ${org.name}. No texts will go out from their number until you resume it.`
        : `Texting is back on for ${org.name}.`,
    );
    await load();
  };
  const crmAction = async (key: string, body: Record<string, unknown>, done: string) => {
    setCrmBusy(key);
    setError("");
    const { data, error } = await crmOwner(body);
    setCrmBusy("");
    if (error) return setError(error);
    setCrm(data!);
    setNotice(done);
    return true;
  };
  const savePlan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!planEdit) return;
    const ok = await crmAction(
      "plan",
      {
        action: "owner_save_plan",
        key: planEdit.key,
        name: planEdit.name,
        description: planEdit.description,
        monthly_price: Number(planEdit.monthly_price),
        member_limit: planEdit.member_limit.trim() ? Number(planEdit.member_limit) : null,
        active: planEdit.active,
        sort: planEdit.sort,
      },
      `${planEdit.name} saved. New signups see the new price; companies already on it keep theirs.`,
    );
    if (ok) setPlanEdit(null);
  };
  const set = (key: string, value: string) =>
    setForm((x) => ({ ...x, [key]: value }));
  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError("");
    setNotice("");
    const { data, error } = await pilotCall({ ...form, origin: window.location.origin });
    setSaving(false);
    if (error)
      return setError(
        error || "Company could not be created.",
      );
    setAdding(false);
    if (data.email_warning)
      setError(
        `${form.name} was created, but the invite email to ${data.owner_email} did not send (${data.email_warning}). Use Resend invite once email is fixed.`,
      );
    else
      setNotice(
        data.existing_login
          ? `${data.owner_email} already had a ReWash Club login, so we added them as owner and emailed a link to set their password. Their workspace is ready.`
          : `Invitation sent to ${data.owner_email}. Their workspace is ready.`,
      );
    setForm({
      name: "",
      slug: "",
      owner_email: "",
      program_name: "Service Plan",
      primary_color: "#0797b4",
      accent_color: "#ef4050",
    });
    await load();
  };
  const resend = async (org: Org) => {
    setResending(org.id);
    setError("");
    setNotice("");
    const { data, error } = await pilotCall({
        action: "resend",
        organization_id: org.id,
        origin: window.location.origin,
      });
    setResending("");
    if (error)
      return setError(
        error || "Invitation could not be resent.",
      );
    setNotice(`A fresh password setup link was sent to ${data.owner_email}.`);
  };
  const openWorkspace = async (org: Org) => {
    setSwitching(org.id);
    setError("");
    const { data, error } = await pilotCall({ action: "switch_context", organization_id: org.id });
    if (error) {
      setSwitching("");
      return setError(
        error || "Company workspace could not be opened.",
      );
    }
    const refreshed = await db.auth.refreshSession();
    if (refreshed.error) {
      setSwitching("");
      return setError(
        "Your company was selected, but the secure session could not be refreshed.",
      );
    }
    window.location.assign("/admin");
  };
  const removeCompany = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!deleteTarget || deleteName.trim() !== deleteTarget.name) return;
    setDeleting(deleteTarget.id);
    setError("");
    setNotice("");
    const { data, error } = await pilotCall({
        action: "delete_company",
        organization_id: deleteTarget.id,
        confirmation_name: deleteName.trim(),
      });
    setDeleting("");
    if (error)
      return setError(
        error || "Company could not be deleted.",
      );
    setDeleteTarget(null);
    setDeleteName("");
    setNotice(`${data.company_name} and its workspace data were deleted.`);
    await load();
  };
  if (loading)
    return (
      <div className="ds-auth-state ds-loading-screen" role="status">
        <span className="ds-spinner" />
        <p>Opening your owner console…</p>
      </div>
    );
  if (!session)
    return (
      <Center
        title="Sign in to the admin first."
        copy="The owner console uses your ReWash Club admin sign-in."
        link="/admin"
        linkText="Go to admin sign in"
      />
    );
  if (!authorized)
    return (
      <Center
        tag="No access"
        title="This console is for the ReWash Club owner."
        copy="Only the platform owner can add, open, or remove companies."
        action="Sign out"
        onAction={async () => {
          await db.auth.signOut();
          window.location.assign("/admin");
        }}
      />
    );
  const crmByOrg = new Map((crm?.companies || []).map((c) => [c.organization_id, c]));
  const paying = (crm?.companies || []).filter((c) => c.access.state === "active" || c.access.state === "grace"),
    mrr = paying.reduce((sum, c) => sum + Number(c.subscription?.monthly_amount || 0), 0),
    trials = (crm?.companies || []).filter((c) => c.access.state === "trial").length;
  const targetBilling = billingTarget ? crmByOrg.get(billingTarget.id) : undefined;
  const signedIn = orgs.filter((org) => ["signed_in", "setup_started", "ready"].includes(org.pilot_status || "")).length,
    ready = orgs.filter((org) => org.pilot_status === "ready").length;
  return (
    <main className="app-shell ow">
      <header className="ow-top">
        <div className="ow-top-row">
          <Logo />
          <span className="ow-top-label">Owner console</span>
          <button className="ds-btn ds-btn-ghost" onClick={() => db.auth.signOut()}>
            <Icon name="signout" size={16} /> Sign out
          </button>
        </div>
      </header>
      <div className="page ow-page">
        <PageHead
          title="Companies"
          subtitle="Every company on ReWash Club. Add a company to give it its own branded workspace and send the owner an invite."
          actions={
            <button className="ds-btn ds-btn-primary" onClick={() => setAdding(true)}>
              <Icon name="plus" size={16} /> Add company
            </button>
          }
        />
        {notice && (
          <div className="ow-notice" role="status">
            <Icon name="check" size={16} /> {notice}
          </div>
        )}
        {error && <div className="ds-alert-bad">{error}</div>}
        <div className="ds-stats ow-stats">
          <Stat label="Companies" value={orgs.length} sub="Workspaces on the platform" />
          <Stat label="Owners signed in" value={signedIn} sub="Opened their invite" />
          <Stat label="Ready" value={ready} sub="Finished setup" tone={ready ? "ok" : undefined} />
          <Stat
            label="Monthly revenue"
            value={new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(mrr)}
            sub={`${paying.length} paying · ${trials} on trial`}
            tone={paying.length ? "ok" : undefined}
          />
        </div>
        {crm && (!crm.configured || !crm.webhook_ready) && (
          <div className="crm-banner is-bad" role="status">
            <Icon name="alert" size={18} />
            <span>
              {!crm.configured
                ? "Subscription billing is off: the Stripe key isn't set on the server."
                : "Add the STRIPE_CRM_WEBHOOK_SECRET function secret so payments and cancellations update here automatically."}
            </span>
          </div>
        )}
        <section className="ds-card">
          <div className="ds-card-head">
            <h2>Company workspaces</h2>
            <span className="ds-card-meta">Status updates after the owner signs in and finishes setup</span>
          </div>
          {orgs.length === 0 ? (
            <div className="ds-empty-state">
              {error ? "Companies could not be loaded." : "No companies yet. Add your first one to get started."}
            </div>
          ) : (
            <div className="ds-table-wrap">
              <table className="ds-table ow-table">
                <thead>
                  <tr>
                    <th>Company</th>
                    <th>Owner setup</th>
                    <th className="ds-hide-sm">Billing</th>
                    <th className="ds-hide-sm">Texting</th>
                    <th aria-label="Actions" />
                  </tr>
                </thead>
                <tbody>
                  {orgs.map((org) => (
                    <tr key={org.id}>
                      <td>
                        <div className="ds-who">
                          <div className="ds-avatar ow-mark">{org.name.slice(0, 2).toUpperCase()}</div>
                          <span>
                            <b>{org.name}</b>
                            <small>{org.program_name} · {org.support_email}</small>
                          </span>
                        </div>
                      </td>
                      <td><PilotState org={org} /></td>
                      <td className="ds-hide-sm">
                        <BillingState company={crmByOrg.get(org.id)} plans={crm?.plans || []} />
                        {crm?.text_addon?.[org.id] && <small className="ow-addon-line">Text marketing: {textAddonLabel(crm.text_addon[org.id])}</small>}
                      </td>
                      <td className="ds-hide-sm">
                        <TextingState texting={org.texting} />
                      </td>
                      <td>
                        <div className="ds-item-actions ow-actions">
                          <button
                            className="ds-btn ds-btn-sm"
                            disabled={resending === org.id || Boolean(switching)}
                            onClick={() => resend(org)}
                          >
                            {resending === org.id ? "Sending…" : "Resend invite"}
                          </button>
                          {(org.texting?.can_pause || org.texting?.can_resume) && (
                            <button
                              className="ds-btn ds-btn-sm"
                              disabled={textingBusy === org.id}
                              onClick={() => setTexting(org, Boolean(org.texting?.can_pause))}
                            >
                              {textingBusy === org.id ? "Saving…" : org.texting?.can_pause ? "Pause texting" : "Resume texting"}
                            </button>
                          )}
                          {crm && (
                            <button className="ds-btn ds-btn-sm" onClick={() => setBillingTarget(org)}>
                              Billing
                            </button>
                          )}
                          <button
                            className="ds-btn ds-btn-sm ds-btn-primary"
                            disabled={Boolean(switching)}
                            onClick={() => openWorkspace(org)}
                          >
                            {switching === org.id ? "Opening…" : "Open workspace"}
                          </button>
                          {org.slug !== "kidds-prowash" && org.name !== "Kidd's ProWash" && (
                            <button
                              className="ds-btn ds-btn-sm ds-btn-ghost ds-danger-text"
                              onClick={() => {
                                setDeleteTarget(org);
                                setDeleteName("");
                              }}
                            >
                              Delete
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {crm && (
          <section className="ds-card ow-plans">
            <div className="ds-card-head">
              <h2>Subscription plans {!crm.livemode && crm.configured && <span className="pay-test">Test mode</span>}</h2>
              <span className="ds-card-meta">21-day free trial on every plan. Promo codes you make in Stripe work at checkout.</span>
              <div className="ds-card-actions">
                <button
                  className="ds-btn ds-btn-sm"
                  onClick={() =>
                    setPlanEdit({ key: "", name: "", description: "", monthly_price: "", member_limit: "", active: true, sort: crm.plans.length + 1, isNew: true })
                  }
                >
                  <Icon name="plus" size={14} /> Add plan
                </button>
              </div>
            </div>
            <div className="ds-table-wrap">
              <table className="ds-table">
                <thead>
                  <tr>
                    <th>Plan</th>
                    <th className="ds-num">Monthly</th>
                    <th className="ds-hide-sm">Members</th>
                    <th className="ds-hide-sm">Companies on it</th>
                    <th className="ds-hide-sm">Status</th>
                    <th aria-label="Actions" />
                  </tr>
                </thead>
                <tbody>
                  {crm.plans.map((p) => (
                    <tr key={p.key}>
                      <td>
                        <b>{p.name}</b>
                        {p.description && <small className="ds-cell-sub">{p.description}</small>}
                        {!p.active && <small className="ds-cell-sub ds-only-sm">Hidden</small>}
                      </td>
                      <td className="ds-num">${Number(p.monthly_price).toLocaleString("en-US")}</td>
                      <td className="ds-hide-sm">{p.member_limit ? `Up to ${p.member_limit}` : "Unlimited"}</td>
                      <td className="ds-hide-sm">
                        {crm.companies.filter((c) => c.subscription?.plan_key === p.key && c.access.has_plan).length}
                      </td>
                      <td className="ds-hide-sm">
                        <span className={`ds-pill ${p.active ? "ds-pill-ok" : "ds-pill-idle"}`}>{p.active ? "Offered" : "Hidden"}</span>
                      </td>
                      <td>
                        <button
                          className="ds-btn ds-btn-sm ds-btn-ghost"
                          onClick={() =>
                            setPlanEdit({
                              key: p.key,
                              name: p.name,
                              description: p.description || "",
                              monthly_price: String(p.monthly_price),
                              member_limit: p.member_limit ? String(p.member_limit) : "",
                              active: p.active,
                              sort: p.sort,
                              isNew: false,
                            })
                          }
                        >
                          Edit
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

      {billingTarget && (
        <div className="ds-modal-layer">
          <button className="ds-modal-backdrop" aria-label="Close" onClick={() => setBillingTarget(null)} />
          <div className="ds-modal" role="dialog" aria-modal="true" aria-labelledby="billing-title">
            <div className="ds-modal-head">
              <h2 id="billing-title">{billingTarget.name} billing</h2>
              <button type="button" className="ds-btn ds-btn-ghost ds-btn-sm ds-icon-btn" aria-label="Close" onClick={() => setBillingTarget(null)}>
                <Icon name="close" size={18} />
              </button>
            </div>
            <BillingState company={targetBilling} plans={crm?.plans || []} />
            {!targetBilling?.subscription?.exempt && <dl className="ds-kv ow-billing-kv">
              <div><dt>Trial ends</dt><dd>{longDate(targetBilling?.subscription?.trial_ends_at) || "–"}</dd></div>
              <div><dt>Card</dt><dd>{targetBilling?.subscription?.card_last4 ? `${targetBilling.subscription.card_brand || "Card"} ending ${targetBilling.subscription.card_last4}` : "None yet"}</dd></div>
              <div><dt>Next payment</dt><dd>{targetBilling?.access.state === "active" ? longDate(targetBilling.subscription?.current_period_end) : "–"}</dd></div>
            </dl>}
            {targetBilling?.subscription?.stripe_customer_id && (
              <p>
                <a
                  className="ds-link"
                  href={`https://dashboard.stripe.com/${crm?.livemode ? "" : "test/"}customers/${targetBilling.subscription.stripe_customer_id}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  Open in Stripe
                </a>
              </p>
            )}
            <div className="ds-form-actions ow-billing-actions">
              {!targetBilling?.subscription?.exempt && !["active", "grace"].includes(targetBilling?.access.state || "") && (
                <>
                  <button
                    className="ds-btn"
                    disabled={Boolean(crmBusy)}
                    onClick={() =>
                      crmAction("extend", { action: "owner_extend_trial", organization_id: billingTarget.id, days: 7 }, `${billingTarget.name}'s trial was extended by 7 days.`)
                    }
                  >
                    {crmBusy === "extend" ? "Extending…" : "Extend trial 7 days"}
                  </button>
                  <button
                    className="ds-btn"
                    disabled={Boolean(crmBusy)}
                    onClick={() =>
                      crmAction("extend", { action: "owner_extend_trial", organization_id: billingTarget.id, days: 30 }, `${billingTarget.name}'s trial was extended by 30 days.`)
                    }
                  >
                    +30 days
                  </button>
                </>
              )}
              <button
                className={`ds-btn ${targetBilling?.subscription?.exempt ? "" : "ds-btn-primary"}`}
                disabled={Boolean(crmBusy) || billingTarget.slug === "kidds-prowash"}
                onClick={() =>
                  crmAction(
                    "exempt",
                    { action: "owner_set_exempt", organization_id: billingTarget.id, exempt: !targetBilling?.subscription?.exempt },
                    targetBilling?.subscription?.exempt
                      ? `${billingTarget.name} is no longer comped.`
                      : `${billingTarget.name} is comped and never billed.`,
                  )
                }
              >
                {targetBilling?.subscription?.exempt ? "Stop comping" : "Comp this company"}
              </button>
            </div>
            <p className="ds-note">
              Comped companies are never charged or locked. Refunds, coupons and cancelling a paying company are done in Stripe.
            </p>
            {(() => {
              const t = crm?.text_addon?.[billingTarget.id];
              if (!t) return null;
              if (t.sql_needed) return <p className="ds-note">Text marketing: run the text marketing add-on SQL file to manage it here.</p>;
              return (
                <section className="ow-addon">
                  <h3>Text marketing add-on</h3>
                  <p>{textAddonLabel(t)}{!t.exempt && t.unlocked ? ` (${t.credits.toLocaleString("en-US")} from packs)` : ""}</p>
                  {t.exempt ? (
                    <p className="ds-note">Comped companies send text blasts without limit.</p>
                  ) : (
                    <div className="ds-form-actions ow-billing-actions">
                      {t.status !== "comped" && (
                        <button
                          className="ds-btn"
                          disabled={Boolean(crmBusy)}
                          onClick={() =>
                            crmAction("addon", { action: "owner_text_addon", organization_id: billingTarget.id, mode: "comp" }, `${billingTarget.name} has Text marketing free, with 1,000 texts a month.`)
                          }
                        >
                          {crmBusy === "addon" ? "Saving…" : "Give it free"}
                        </button>
                      )}
                      {t.unlocked && (
                        <button
                          className="ds-btn"
                          disabled={Boolean(crmBusy)}
                          onClick={() =>
                            crmAction("addon", { action: "owner_text_addon", organization_id: billingTarget.id, mode: "remove" }, `Text marketing removed for ${billingTarget.name}. Text blasts are locked.`)
                          }
                        >
                          Remove
                        </button>
                      )}
                      <button
                        className="ds-btn"
                        disabled={Boolean(crmBusy)}
                        onClick={() =>
                          crmAction("addon", { action: "owner_text_addon", organization_id: billingTarget.id, mode: "credits", texts: 1000 }, `Gave ${billingTarget.name} 1,000 free texts.`)
                        }
                      >
                        Give 1,000 texts
                      </button>
                    </div>
                  )}
                  <p className="ds-note">Removing or giving it free ends a paid add-on right away with a prorated credit.</p>
                </section>
              );
            })()}
          </div>
        </div>
      )}

      {planEdit && (
        <div className="ds-modal-layer">
          <button className="ds-modal-backdrop" aria-label="Close" onClick={() => setPlanEdit(null)} />
          <form className="ds-modal" role="dialog" aria-modal="true" aria-labelledby="plan-title" onSubmit={savePlan}>
            <div className="ds-modal-head">
              <h2 id="plan-title">{planEdit.isNew ? "Add a plan" : `Edit ${planEdit.name}`}</h2>
              <button type="button" className="ds-btn ds-btn-ghost ds-btn-sm ds-icon-btn" aria-label="Close" onClick={() => setPlanEdit(null)}>
                <Icon name="close" size={18} />
              </button>
            </div>
            <div className="ds-form-grid">
              <label className="ds-field wide">
                Plan name
                <input
                  required
                  value={planEdit.name}
                  onChange={(e) =>
                    setPlanEdit({
                      ...planEdit,
                      name: e.target.value,
                      key: planEdit.isNew ? e.target.value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") : planEdit.key,
                    })
                  }
                />
              </label>
              <label className="ds-field">
                Monthly price ($)
                <input required type="number" min="1" step="1" value={planEdit.monthly_price} onChange={(e) => setPlanEdit({ ...planEdit, monthly_price: e.target.value })} />
              </label>
              <label className="ds-field">
                Member limit
                <input type="number" min="1" placeholder="Unlimited" value={planEdit.member_limit} onChange={(e) => setPlanEdit({ ...planEdit, member_limit: e.target.value })} />
              </label>
              <label className="ds-field wide">
                Short description
                <input value={planEdit.description} onChange={(e) => setPlanEdit({ ...planEdit, description: e.target.value })} placeholder="Up to 50 active members" />
              </label>
              <label className="ds-check wide">
                <input type="checkbox" checked={planEdit.active} onChange={(e) => setPlanEdit({ ...planEdit, active: e.target.checked })} />
                Offer this plan to new signups
              </label>
            </div>
            <p className="ds-note">
              Changing the price creates a new Stripe price. Companies already on this plan keep the price they signed up at.
            </p>
            <div className="ds-form-actions">
              <button type="button" className="ds-btn ds-btn-ghost" onClick={() => setPlanEdit(null)}>Cancel</button>
              <button className="ds-btn ds-btn-primary" disabled={crmBusy === "plan"}>{crmBusy === "plan" ? "Saving…" : "Save plan"}</button>
            </div>
          </form>
        </div>
      )}

      {adding && (
        <div className="ds-modal-layer">
          <button className="ds-modal-backdrop" aria-label="Close" onClick={() => setAdding(false)} />
          <form className="ds-modal ds-modal-wide" role="dialog" aria-modal="true" aria-labelledby="new-company-title" onSubmit={create}>
            <div className="ds-modal-head">
              <h2 id="new-company-title">Add a company</h2>
              <button type="button" className="ds-btn ds-btn-ghost ds-btn-sm ds-icon-btn" aria-label="Close" onClick={() => setAdding(false)}>
                <Icon name="close" size={18} />
              </button>
            </div>
            <p>We create a separate workspace with their branding and email the owner an invite to the admin.</p>
            <div className="ds-form-grid">
              <label className="ds-field wide">
                Company name
                <input
                  required
                  value={form.name}
                  onChange={(e) => {
                    const name = e.target.value;
                    setForm((x) => ({
                      ...x,
                      name,
                      slug:
                        x.slug ||
                        name
                          .toLowerCase()
                          .replace(/[^a-z0-9]+/g, "-")
                          .replace(/^-|-$/g, ""),
                    }));
                  }}
                  placeholder="ClearView Pressure Washing"
                />
              </label>
              <label className="ds-field">
                Company URL
                <input
                  required
                  minLength={3}
                  value={form.slug}
                  onChange={(e) => set("slug", e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ""))}
                />
                <small className="ds-help">/portal/{form.slug || "company-name"}</small>
              </label>
              <label className="ds-field">
                Owner email
                <input
                  required
                  type="email"
                  value={form.owner_email}
                  onChange={(e) => set("owner_email", e.target.value)}
                  placeholder="owner@company.com"
                />
              </label>
              <label className="ds-field wide">
                Service plan name
                <input
                  required
                  value={form.program_name}
                  onChange={(e) => set("program_name", e.target.value)}
                  placeholder="Home Protection Plan"
                />
              </label>
              <label className="ds-field">
                Main color
                <span className="ds-color">
                  <input type="color" value={form.primary_color} onChange={(e) => set("primary_color", e.target.value)} />
                  <input value={form.primary_color} onChange={(e) => set("primary_color", e.target.value)} aria-label="Main color hex" />
                </span>
              </label>
              <label className="ds-field">
                Accent color
                <span className="ds-color">
                  <input type="color" value={form.accent_color} onChange={(e) => set("accent_color", e.target.value)} />
                  <input value={form.accent_color} onChange={(e) => set("accent_color", e.target.value)} aria-label="Accent color hex" />
                </span>
              </label>
            </div>
            <div className="ds-quote">
              <b>What happens next</b>
              The owner gets an email to set a password. Their workspace starts with your branding choices and a 21-day free trial. They pick a plan and add a card in Settings &gt; Billing; nothing is charged until the trial ends.
            </div>
            <div className="ds-form-actions">
              <button type="button" className="ds-btn ds-btn-ghost" onClick={() => setAdding(false)}>Cancel</button>
              <button className="ds-btn ds-btn-primary" disabled={saving}>
                {saving ? "Creating workspace…" : "Create and send invite"}
              </button>
            </div>
          </form>
        </div>
      )}

      {deleteTarget && (
        <div className="ds-modal-layer">
          <button className="ds-modal-backdrop" aria-label="Cancel company deletion" onClick={() => setDeleteTarget(null)} />
          <form className="ds-modal" role="dialog" aria-modal="true" aria-labelledby="delete-company-title" onSubmit={removeCompany}>
            <div className="ds-modal-head">
              <h2 id="delete-company-title">Delete {deleteTarget.name}?</h2>
              <button type="button" className="ds-btn ds-btn-ghost ds-btn-sm ds-icon-btn" aria-label="Cancel company deletion" onClick={() => setDeleteTarget(null)}>
                <Icon name="close" size={18} />
              </button>
            </div>
            <div className="ds-alert-bad ow-delete-warning">
              <b>This cannot be undone.</b> The workspace and all of its members, agreements, visits, messages, photos, and other records are removed for good.
            </div>
            <label className="ds-field">
              <span>Type <strong>{deleteTarget.name}</strong> to confirm</span>
              <input
                autoFocus
                required
                value={deleteName}
                onChange={(e) => setDeleteName(e.target.value)}
                autoComplete="off"
              />
            </label>
            <div className="ds-form-actions">
              <button type="button" className="ds-btn ds-btn-ghost" onClick={() => setDeleteTarget(null)}>Cancel</button>
              <button
                className="ds-btn ds-btn-danger"
                disabled={deleteName.trim() !== deleteTarget.name || deleting === deleteTarget.id}
              >
                {deleting === deleteTarget.id ? "Deleting company…" : "Delete company for good"}
              </button>
            </div>
          </form>
        </div>
      )}
      </div>
    </main>
  );
}
function Logo() {
  return <img className="ow-logo" src="/rewash-club-mark.png" alt="ReWash Club" />;
}
function Center({
  tag,
  title,
  copy,
  link,
  linkText,
  action,
  onAction,
}: {
  tag?: string;
  title?: string;
  copy?: string;
  link?: string;
  linkText?: string;
  action?: string;
  onAction?: () => void;
}) {
  return (
    <main className="ds-auth-state">
      <div className="ds-auth-card">
        <img className="ds-auth-logo" src="/rewash-club-mark.png" alt="ReWash Club" />
        {tag && <span className="ds-auth-tag ds-auth-tag-bad">{tag}</span>}
        {title && <h2>{title}</h2>}
        {copy && <p className="ds-auth-sub">{copy}</p>}
        {link && <a className="ds-auth-submit" href={link}>{linkText}</a>}
        {action && <button className="ds-auth-submit" onClick={onAction}>{action}</button>}
      </div>
    </main>
  );
}
function PilotState({ org }: { org: Org }) {
  const labels: Record<PilotStatus, [string, string]> = {
    invited: ["Invited", "warn"],
    signed_in: ["Signed in", "info"],
    setup_started: ["Setting up", "info"],
    ready: ["Ready", "ok"],
  };
  const status = org.pilot_status || "invited";
  const detail =
    status === "invited"
      ? "Hasn't signed in yet"
      : org.last_sign_in_at
        ? `Last sign-in ${new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: companyTimeZone() }).format(new Date(org.last_sign_in_at))}`
        : "Owner has access";
  return (
    <div className="ow-state">
      <span className={`ds-pill ds-pill-${labels[status][1]}`}>{labels[status][0]}</span>
      <small>{detail}</small>
    </div>
  );
}

function TextingState({ texting }: { texting?: Texting }) {
  if (!texting) return <span className="ds-pill ds-pill-idle">—</span>;
  const tone: Record<Texting["state"], string> = {
    subaccount: "ok",
    main: "info",
    none: "idle",
    paused: "warn",
    twilio_suspended: "bad",
    closed: "idle",
  };
  const detail =
    texting.state === "subaccount"
      ? `Twilio ${texting.account_sid?.slice(0, 6)}…${texting.account_sid?.slice(-4)}`
      : texting.state === "main"
        ? "Shares ReWash's main Twilio account"
        : texting.state === "twilio_suspended"
          ? "Twilio stopped this account. Only this company is affected."
          : texting.state === "paused"
            ? texting.paused_reason || "No texts go out until you resume"
            : texting.state === "none"
              ? "Gets its own Twilio account at setup"
              : "";
  return (
    <div className="ow-state">
      <span className={`ds-pill ds-pill-${tone[texting.state]}`}>{texting.label}</span>
      {detail && <small>{detail}</small>}
    </div>
  );
}

function BillingState({ company, plans }: { company?: CrmCompany; plans: CrmPlan[] }) {
  if (!company) return <span className="ds-pill ds-pill-idle">Not set up</span>;
  const { access, subscription: sub } = company;
  const plan = plans.find((p) => p.key === sub?.plan_key);
  const days = access.days_left ?? 0;
  const [label, tone, detail] =
    access.state === "exempt"
      ? ["Comped", "brand", "Never billed"]
      : access.state === "trial"
        ? ["Trial", "info", `${days} day${days === 1 ? "" : "s"} left · ${access.has_plan ? `${plan?.name || "Plan"} chosen, card on file` : "no card yet"}`]
        : access.state === "active"
          ? [sub?.cancel_at_period_end ? "Cancelling" : "Active", sub?.cancel_at_period_end ? "warn" : "ok", `${plan?.name || "Plan"} · $${Number(sub?.monthly_amount || plan?.monthly_price || 0)}/mo`]
          : access.state === "grace"
            ? ["Past due", "bad", `Locks in ${days} day${days === 1 ? "" : "s"}`]
            : [
                access.reason === "canceled" ? "Cancelled" : access.reason === "payment_failed" ? "Unpaid" : "Trial ended",
                "bad",
                "Admin locked to Billing",
              ];
  return (
    <div className="ow-state">
      <span className={`ds-pill ds-pill-${tone}`}>{label}</span>
      <small>{detail}</small>
    </div>
  );
}
