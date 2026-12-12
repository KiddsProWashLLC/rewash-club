"use client";
import { textingLockButton, textingLockText, textingLockTitle, type TextingLock } from "./texting-lock";
import { companyTimeZone } from "./company-time.mjs";
/* eslint-disable @typescript-eslint/no-explicit-any -- function results and Supabase rows are untyped across this app */
// Campaigns add-on: text blasts and email campaigns to the company's own
// customers who said yes to deals. All sending and consent rules run in the
// marketing-campaigns edge function; this screen writes, previews and asks.
import { fetchAll } from "./fetch-all";
import "./campaigns.css";
import { useEffect, useMemo, useRef, useState } from "react";
import { supabase as db } from "./supabase";
import { callFunction } from "./payments";
import { Icon } from "./theme/icons";
import { Empty, PageHead, Stat, StatusPill, initialsOf } from "./theme/ui";
import { compliantSms, findShortener, personalize, skipLabel, smsSegments } from "../supabase/functions/_shared/marketing.mjs";
import { useIsNativeApp } from "./native-app";
import DrawerBack from "./drawer-back";

const call = <T = any,>(body: Record<string, unknown>) => callFunction<T>("marketing-campaigns", body);
const billing = <T = any,>(body: Record<string, unknown>) => callFunction<T>("crm-billing", body);
const count = (n: number | null | undefined) => Number(n || 0).toLocaleString("en-US");
const when = (iso?: string | null) =>
  iso ? new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "";
const personName = (m: any) => `${m?.first_name || ""} ${m?.last_name || ""}`.trim() || "Customer";
const AUDIENCES = [
  ["everyone", "All customers who can get it"],
  ["members", "Plan members only"],
  ["customers", "Customers without a plan"],
] as const;
const ZONES = [
  ["America/New_York", "Eastern"],
  ["America/Chicago", "Central"],
  ["America/Denver", "Mountain"],
  ["America/Phoenix", "Arizona"],
  ["America/Los_Angeles", "Pacific"],
  ["America/Anchorage", "Alaska"],
  ["Pacific/Honolulu", "Hawaii"],
] as const;
const IDEAS = [
  "Spring is here! Book your house wash this month and save 15%. Reply to grab a spot.",
  "Hi {first_name}, pollen season is rough on driveways. Want us to stop by? Reply YES and we'll text you times.",
  "Holiday lights season! Reply to book a pre-holiday wash before the calendar fills up.",
];

type Overview = {
  settings: any;
  address: string;
  company: string;
  route: { route: string; reason: string; label: string };
  texting_live: boolean;
  text_addon?: TextAddon;
  registration: any;
  counts: Record<string, number>;
};

type TextAddon = {
  sql_needed: boolean;
  exempt: boolean;
  status: string;
  unlocked: boolean;
  reason: string;
  label: string;
  cancel_at_period_end: boolean;
  current_period_end: string | null;
  price: { monthly: number; texts: number; pack_price: number; pack_texts: number };
  unlimited: boolean;
  allowance: number;
  used: number;
  sent: number;
  included_left: number;
  credits: number;
  left: number | null;
};

/** Finish a Stripe Checkout return (?text_session=...) for the add-on or a text pack. */
async function finishTextCheckout(organizationId: string) {
  const params = new URLSearchParams(window.location.search);
  const session = params.get("text_session");
  if (!session) return null;
  params.delete("text_session");
  const query = params.toString();
  window.history.replaceState(null, "", `${window.location.pathname}${query ? `?${query}` : ""}${window.location.hash}`);
  const { data } = await billing<{ kind: string | null; paid: boolean }>({ action: "text_sync", session_id: session, organization_id: organizationId });
  return data || null;
}

export default function CampaignsAdmin({
  organizationId,
  companyName,
  showToast,
  navigate,
  textingLock = null,
}: {
  organizationId: string;
  companyName: string;
  showToast: (m: string) => void;
  navigate: (section: string) => void;
  textingLock?: TextingLock;
}) {
  const [overview, setOverview] = useState<Overview | null>(null),
    [campaigns, setCampaigns] = useState<any[]>([]),
    [error, setError] = useState(""),
    [tab, setTab] = useState<"campaigns" | "audience" | "settings">("campaigns"),
    [editing, setEditing] = useState<any | null>(null),
    [viewing, setViewing] = useState<any | null>(null),
    [busy, setBusy] = useState(""),
    [marketingAsk, setMarketingAsk] = useState(false),
    [switchAsk, setSwitchAsk] = useState(false);
  const nativeApp = useIsNativeApp();

  const load = async () => {
    const [o, c] = await Promise.all([
      call<Overview>({ action: "overview" }),
      db.from("marketing_campaigns").select("*").eq("organization_id", organizationId).order("created_at", { ascending: false }).limit(100),
    ]);
    if (o.error) setError(o.error.includes("does not exist") || o.error.includes("relation") ? "Run the marketing campaigns SQL file in Supabase to turn this on." : o.error);
    else {
      setError("");
      setOverview(o.data || null);
    }
    setCampaigns(c.data || []);
  };
  useEffect(() => {
    void finishTextCheckout(organizationId).then((done) => {
      if (done?.kind === "rewash_text_pack") showToast("Texts added. Any paused blast picks up where it stopped.");
      else if (done?.kind === "rewash_text_addon") showToast("Text marketing is on. Text blasts are unlocked.");
      void load();
    });
    const t = setInterval(() => void load(), 20000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [organizationId]);

  const enable = async (on: boolean) => {
    setBusy("enable");
    const { error } = await call({ action: "save_settings", enabled: on });
    setBusy("");
    if (error) return showToast(error);
    showToast(on ? "Campaigns are on." : "Campaigns are off.");
    void load();
  };

  const addMarketing = async () => {
    setBusy("marketing");
    const { error } = await callFunction("messaging-admin", { action: "add_marketing_texts" });
    setBusy("");
    setMarketingAsk(false);
    if (error) return showToast(error);
    showToast("Sent to the carriers for review. We'll switch text blasts on when it's approved.");
    void load();
  };
  const switchNumber = async () => {
    setBusy("switch");
    const { error } = await callFunction("messaging-admin", { action: "switch_to_combined" });
    setBusy("");
    setSwitchAsk(false);
    if (error) return showToast(error);
    showToast("Your number is on the new registration. Text blasts are unlocked.");
    void load();
  };
  const buy = async (action: "text_addon_checkout" | "text_pack_checkout" | "portal", packs = 1) => {
    setBusy(action);
    const { data, error } = await billing<{ url: string }>({ action, packs, organization_id: organizationId, origin: window.location.origin });
    if (error || !data?.url) {
      setBusy("");
      return showToast(error || "Stripe could not be opened.");
    }
    window.location.assign(data.url);
  };
  const refreshMarketing = async () => {
    setBusy("refresh");
    const { error } = await callFunction("messaging-admin", { action: "refresh_registration" });
    setBusy("");
    if (error) return showToast(error);
    void load();
    showToast("Carrier status checked.");
  };

  if (!overview && !error)
    return (
      <section className="ds-page cm-page">
        <PageHead title="Campaigns" />
        <Empty>Loading campaigns…</Empty>
      </section>
    );
  if (error || !overview)
    return (
      <section className="ds-page cm-page">
        <PageHead title="Campaigns" />
        <p className="ds-callout cm-warn">{error}</p>
      </section>
    );

  const o = overview;
  if (!o.settings?.enabled)
    return (
      <section className="ds-page cm-page">
        <PageHead title="Campaigns" subtitle="Text blasts and email deals for your customers." />
        <section className="ds-card cm-intro">
          <div className="cm-intro-icon"><Icon name="megaphone" size={28} /></div>
          <h2>Bring customers back with deals and reminders</h2>
          <p>Send a spring special by text, a holiday email, or a yearly “time for your wash” reminder, to the customers already in {companyName}.</p>
          <ul>
            <li>Texts only go to customers who said yes to deals by text (a “Reply Y” or a ticked box). Anyone who replied STOP is never texted.</li>
            <li>Every text starts with your company name and ends with “Reply STOP to opt out”.</li>
            <li>Texts only go out 8 AM to 9 PM, a few a minute, so carriers don&apos;t flag you.</li>
            <li>Emails go to your customers with an email address until they unsubscribe. Each one has an unsubscribe link and your business address.</li>
            <li>You see how many people and the cost before anything sends.</li>
          </ul>
          <p className="cm-fine">
            Email campaigns are free. Text blasts need the Text marketing add-on: ${overview?.text_addon?.price.monthly ?? 29} a month with{" "}
            {count(overview?.text_addon?.price.texts ?? 1000)} texts included, and more in packs when you need them.
          </p>
          <p className="cm-fine">Your estimates, invoices, reminders and Inbox texts keep working exactly as they do now, from the same number.</p>
          <button className="ds-btn ds-btn-primary" disabled={busy === "enable"} onClick={() => enable(true)}>
            {busy === "enable" ? "Turning on…" : "Turn on Campaigns"}
          </button>
        </section>
      </section>
    );

  const addon = o.text_addon;
  const textState =
    o.route.route !== "none"
      ? { tone: "ok", label: "Text blasts approved" }
      : o.route.reason === "ready_to_switch"
        ? { tone: "warn", label: "Approved: switch your number" }
      : o.route.reason === "marketing_in_review" || o.route.reason === "waiting_for_approval"
        ? { tone: "warn", label: "Text blasts in review" }
        : o.route.reason === "texting_not_live"
          ? { tone: "idle", label: textingLock ? textingLockTitle(textingLock) : "Texting not set up" }
          : { tone: "bad", label: "Text blasts not set up" };
  const sorted = campaigns;

  return (
    <section className="ds-page cm-page">
      <PageHead
        title="Campaigns"
        subtitle="Text blasts and email deals for your customers."
        actions={
          <>
            <button className="ds-btn" onClick={() => setEditing({ channel: "email", audience: "everyone", repeat: "none" })}>
              <Icon name="plus" size={16} /> Email
            </button>
            <button className="ds-btn ds-btn-primary" onClick={() => setEditing({ channel: "sms", audience: "everyone", repeat: "none" })}>
              <Icon name="plus" size={16} /> Text blast
            </button>
          </>
        }
      />

      <section className={`ds-card cm-status cm-status-${textState.tone}`}>
        <div>
          <StatusPill label={textState.label} tone={textState.tone as any} />
          {o.route.route !== "none" ? (
            <p>Carriers approved deals by text for {o.company}. They go out from the same number as your service texts.</p>
          ) : (
            <p>{o.route.reason === "texting_not_live" && textingLock ? textingLockText(textingLock) : o.route.label}</p>
          )}
          {o.registration?.marketing_rejection_reason && o.route.reason === "marketing_rejected" && <p className="cm-bad">{o.registration.marketing_rejection_reason}</p>}
        </div>
        <div className="cm-status-actions">
          {o.route.reason === "texting_not_live" && (
            textingLock ? (
              <button className="ds-btn ds-btn-sm ds-btn-primary" onClick={() => navigate("Billing")}>{textingLockButton(textingLock)}</button>
            ) : (
              <button className="ds-btn ds-btn-sm" onClick={() => navigate("Communications")}>Set up texting</button>
            )
          )}
          {["marketing_not_registered", "marketing_rejected"].includes(o.route.reason) && (
            <button className="ds-btn ds-btn-sm ds-btn-primary" onClick={() => setMarketingAsk(true)}>
              Add deals to my registration
            </button>
          )}
          {o.route.reason === "ready_to_switch" && (
            <button className="ds-btn ds-btn-sm ds-btn-primary" onClick={() => setSwitchAsk(true)}>
              Switch my number
            </button>
          )}
          {["marketing_in_review", "waiting_for_approval"].includes(o.route.reason) && (
            <button className="ds-btn ds-btn-sm" disabled={busy === "refresh"} onClick={refreshMarketing}>
              {busy === "refresh" ? "Checking…" : "Check status"}
            </button>
          )}
          <StatusPill label={o.address ? "Email ready" : "Email needs your address"} tone={o.address ? "ok" : "warn"} />
        </div>
      </section>

      {addon && !addon.sql_needed && (
        <section className={`ds-card cm-addon ${addon.unlocked ? "" : "cm-addon-locked"}`}>
          <div className="cm-addon-body">
            <b>
              Text marketing{" "}
              <StatusPill
                label={
                  addon.exempt
                    ? "Included"
                    : addon.status === "comped"
                      ? "Free from ReWash Club"
                      : addon.status === "past_due"
                        ? "Payment failed"
                        : addon.unlocked
                          ? addon.cancel_at_period_end
                            ? "Ends soon"
                            : "Active"
                          : "Not added"
                }
                tone={addon.unlocked ? (addon.status === "past_due" ? "warn" : "ok") : "idle"}
              />
            </b>
            {addon.unlocked ? (
              addon.unlimited ? (
                <p>Unlimited texts for your company. {count(addon.sent)} sent this month.</p>
              ) : (
                <>
                  <p>
                    <strong>{count(addon.left)}</strong> texts left: {count(addon.included_left)} of this month&apos;s {count(addon.allowance)}
                    {addon.credits ? `, plus ${count(addon.credits)} from packs` : ""}. Monthly texts reset on the 1st; pack texts never expire.
                  </p>
                  <div className="cm-meter" aria-hidden="true">
                    <span style={{ width: `${Math.min(100, (addon.used / Math.max(1, addon.allowance)) * 100)}%` }} />
                  </div>
                </>
              )
            ) : (
              <p>
                {addon.label} Extra texts are ${addon.price.pack_price} per {count(addon.price.pack_texts)}. A long text (over 160 characters) counts as 2.
              </p>
            )}
          </div>
          {!addon.exempt && !nativeApp && (
            <div className="cm-status-actions">
              {!addon.unlocked && (
                <button className="ds-btn ds-btn-sm ds-btn-primary" disabled={Boolean(busy)} onClick={() => buy("text_addon_checkout")}>
                  {busy === "text_addon_checkout" ? "Opening…" : `Add for $${addon.price.monthly}/month`}
                </button>
              )}
              {addon.unlocked && !addon.unlimited && (
                <button className="ds-btn ds-btn-sm" disabled={Boolean(busy)} onClick={() => buy("text_pack_checkout")}>
                  {busy === "text_pack_checkout" ? "Opening…" : `Buy ${count(addon.price.pack_texts)} texts ($${addon.price.pack_price})`}
                </button>
              )}
              {addon.unlocked && addon.status !== "comped" && (
                <button className="ds-btn ds-btn-sm ds-btn-ghost" disabled={Boolean(busy)} onClick={() => buy("portal")}>
                  Manage billing
                </button>
              )}
            </div>
          )}
          {!addon.exempt && nativeApp && !addon.unlocked && <p className="cm-fine">Add Text marketing from ReWash Club in a web browser.</p>}
        </section>
      )}

      <div className="ds-stats">
        <Stat label="Text subscribers" value={o.counts.sms_opted_in} sub={o.counts.sms_pending ? `${o.counts.sms_pending} invited, waiting for Y` : "Said yes to deals by text"} onClick={() => setTab("audience")} />
        <Stat label="Get deal emails" value={o.counts.email_subscribed} sub="Customers with an email who haven't unsubscribed" onClick={() => setTab("audience")} />
        <Stat label="Can be invited" value={o.counts.sms_can_ask} sub="Get texts from you, never asked about deals" onClick={() => setTab("audience")} />
        <Stat label="Opted out" value={o.counts.sms_opted_out + o.counts.email_unsubscribed} sub="Never contacted for deals" />
      </div>

      <div className="ds-tabs" role="tablist" aria-label="Campaign sections">
        {(
          [
            ["campaigns", "Campaigns"],
            ["audience", "Who gets deals"],
            ["settings", "Settings"],
          ] as const
        ).map(([key, label]) => (
          <button key={key} role="tab" aria-selected={tab === key} className={tab === key ? "active" : ""} onClick={() => setTab(key)}>
            {label}
          </button>
        ))}
      </div>

      {tab === "campaigns" && (
        <section className="ds-card ds-card-flush">
          {sorted.length === 0 ? (
            <Empty>No campaigns yet. Start with a text blast or an email.</Empty>
          ) : (
            sorted.map((c) => (
              <button
                key={c.id}
                className="ds-item cm-row"
                onClick={() => (["draft", "scheduled"].includes(c.status) && c.kind === "blast" ? setEditing(c) : setViewing(c))}
              >
                <span className={`ds-avatar cm-avatar cm-${c.channel}`}>
                  <Icon name={c.channel === "sms" ? "inbox" : "agreement"} size={18} />
                </span>
                <span className="ds-item-body">
                  <b>
                    {c.name} <CampaignPill c={c} />
                  </b>
                  <small>
                    {c.channel === "sms" ? "Text" : "Email"} · {AUDIENCES.find(([k]) => k === c.audience)?.[1] || "Everyone"}
                    {c.status === "scheduled" ? ` · sends ${when(c.scheduled_at)}` : ""}
                    {["sending", "sent"].includes(c.status) ? ` · ${c.sent_count} of ${c.recipient_count} sent` : ""}
                    {c.repeat && c.repeat !== "none" ? ` · repeats ${c.repeat}` : ""}
                  </small>
                  {c.last_error && c.status !== "sent" && <small className="cm-bad">{c.last_error}</small>}
                </span>
                <Icon name="chevron" size={16} />
              </button>
            ))
          )}
        </section>
      )}

      {tab === "audience" && <Audience organizationId={organizationId} overview={o} showToast={showToast} reload={load} />}

      {tab === "settings" && <CampaignSettings overview={o} showToast={showToast} reload={load} onTurnOff={() => enable(false)} />}

      {editing && (
        <Editor
          initial={editing}
          overview={o}
          onClose={() => setEditing(null)}
          onDone={(message) => {
            setEditing(null);
            showToast(message);
            void load();
          }}
          showToast={showToast}
        />
      )}
      {viewing && <Results campaign={viewing} onClose={() => setViewing(null)} onChanged={() => { setViewing(null); void load(); }} showToast={showToast} />}

      {switchAsk && (
        <div className="ds-modal-layer">
          <button className="ds-modal-backdrop" aria-label="Close" onClick={() => setSwitchAsk(false)} />
          <section className="ds-modal" role="dialog" aria-modal="true" aria-labelledby="cm-sw-title">
            <h2 id="cm-sw-title">Switch your number</h2>
            <p>
              Carriers approved your combined registration. This moves your texting number onto it, so service texts and deals come from the same number.
            </p>
            <ul>
              <li>Your number, Inbox history and every customer&apos;s STOP or yes stay the same.</li>
              <li>For a short time after the switch (usually minutes, rarely a few hours) some texts may be delayed or fail while carriers update. Failed ones show in the Inbox so you can resend.</li>
              <li>Best done in the evening or on a quiet day.</li>
            </ul>
            <div className="ds-form-actions">
              <button className="ds-btn ds-btn-ghost" onClick={() => setSwitchAsk(false)}>Not now</button>
              <button className="ds-btn ds-btn-primary" disabled={busy === "switch"} onClick={switchNumber}>
                {busy === "switch" ? "Switching…" : "Switch now"}
              </button>
            </div>
          </section>
        </div>
      )}

      {marketingAsk && (
        <div className="ds-modal-layer">
          <button className="ds-modal-backdrop" aria-label="Close" onClick={() => setMarketingAsk(false)} />
          <section className="ds-modal" role="dialog" aria-modal="true" aria-labelledby="cm-mk-title">
            <h2 id="cm-mk-title">Add deals to your registration</h2>
            <p>
              Your texting registration was approved for service texts only, and carriers don&apos;t let an approved registration change. This files a new,
              combined registration (service texts plus deals) for the same business. Your customers keep hearing from one number.
            </p>
            <ul>
              <li>Nothing changes while carriers review it (a few days to 2 weeks). Your number, estimates, invoices, reminders and Inbox keep working.</li>
              <li>When it&apos;s approved, you press Switch my number, ideally in the evening. Your same number moves to the new registration; texts can be delayed for a short time while carriers catch up.</li>
              <li>The old registration is removed a few days after the switch.</li>
            </ul>
            <div className="ds-form-actions">
              <button className="ds-btn ds-btn-ghost" onClick={() => setMarketingAsk(false)}>Not now</button>
              <button className="ds-btn ds-btn-primary" disabled={busy === "marketing"} onClick={addMarketing}>
                {busy === "marketing" ? "Submitting…" : "Submit for review"}
              </button>
            </div>
          </section>
        </div>
      )}
    </section>
  );
}

function CampaignPill({ c }: { c: any }) {
  if (c.status === "sending" && c.last_error) return <StatusPill label="Waiting" tone="warn" />;
  if (c.status === "sending") return <StatusPill label="Sending" tone="info" />;
  if (c.status === "sent") return <StatusPill label="Sent" tone="ok" />;
  return <StatusPill status={c.status} />;
}

function Editor({
  initial,
  overview,
  onClose,
  onDone,
  showToast,
}: {
  initial: any;
  overview: Overview;
  onClose: () => void;
  onDone: (message: string) => void;
  showToast: (m: string) => void;
}) {
  const [form, setForm] = useState<any>({
      name: "",
      sms_body: "",
      email_subject: "",
      email_body: "",
      ...initial,
      sendMode: initial.status === "scheduled" ? "later" : "now",
      scheduled_local: initial.scheduled_at ? toLocalInput(initial.scheduled_at) : "",
    }),
    [preview, setPreview] = useState<any>(null),
    [busy, setBusy] = useState(""),
    [confirming, setConfirming] = useState(false);
  const isText = form.channel === "sms";
  const set = (k: string, v: any) => setForm((f: any) => ({ ...f, [k]: v }));
  const timer = useRef<any>(null);
  useEffect(() => {
    clearTimeout(timer.current);
    timer.current = setTimeout(async () => {
      const { data } = await call({ action: "preview", channel: form.channel, audience: form.audience, sms_body: form.sms_body });
      setPreview(data || null);
    }, 400);
    return () => clearTimeout(timer.current);
  }, [form.channel, form.audience, form.sms_body]);

  const finalText = isText ? compliantSms(personalize(form.sms_body || "", { first_name: "Alexandra", company: overview.company }), overview.company) : "";
  const segments = smsSegments(finalText);
  const shortener = isText ? findShortener(form.sms_body) : "";
  const blocked = isText && overview.text_addon && !overview.text_addon.unlocked
    ? overview.text_addon.label
    : isText && overview.route.route === "none"
      ? overview.route.label
      : isText && preview?.out_of_texts && form.sendMode === "now"
        ? preview.out_of_texts
        : !isText && !overview.address ? "Add your business mailing address in Settings first. The law requires it in marketing emails." : "";
  const ready = isText ? Boolean(String(form.sms_body).trim()) && !shortener : Boolean(String(form.email_subject).trim() && String(form.email_body).trim());

  const payload = () => ({
    id: form.id,
    name: form.name,
    channel: form.channel,
    audience: form.audience,
    sms_body: form.sms_body,
    email_subject: form.email_subject,
    email_body: form.email_body,
    repeat: form.repeat,
    scheduled_at: form.sendMode === "later" && form.scheduled_local ? new Date(form.scheduled_local).toISOString() : null,
  });
  const saveDraft = async () => {
    setBusy("save");
    const { error } = await call({ action: "save_campaign", ...payload() });
    setBusy("");
    if (error) return showToast(error);
    onDone("Draft saved.");
  };
  const send = async () => {
    setBusy("send");
    const { data, error } = await call({ action: "send", ...payload() });
    setBusy("");
    setConfirming(false);
    if (error) return showToast(error);
    const c = data?.campaign;
    onDone(
      form.sendMode === "later"
        ? `Scheduled for ${when(c?.scheduled_at)}.`
        : c?.last_error
          ? c.last_error
          : isText
            ? `Sending to ${c?.recipient_count ?? preview?.eligible ?? 0} people, a few a minute.`
            : `Sending to ${c?.recipient_count ?? preview?.eligible ?? 0} people.`,
    );
  };
  const cancel = async () => {
    if (!form.id) return onClose();
    setBusy("cancel");
    const { error } = await call({ action: form.status === "draft" ? "delete" : "cancel", id: form.id });
    if (!error && form.status !== "draft") await call({ action: "delete", id: form.id });
    setBusy("");
    if (error) return showToast(error);
    onDone(form.status === "draft" ? "Draft deleted." : "Campaign canceled.");
  };

  const skipped = Object.entries(preview?.skipped || {}).filter(([, n]) => Number(n) > 0) as [string, number][];
  return (
    <div className="ds-modal-layer">
      <button className="ds-modal-backdrop" aria-label="Close" onClick={() => !busy && onClose()} />
      <section className="ds-modal ds-modal-wide cm-editor cm-sheet" role="dialog" aria-modal="true" aria-labelledby="cm-editor-title">
        <div className="ds-modal-head">
          <h2 id="cm-editor-title">{form.id ? "Edit campaign" : isText ? "New text blast" : "New email campaign"}</h2>
          <button className="ds-btn ds-btn-ghost ds-btn-sm cm-sheet-close" onClick={onClose} aria-label="Close">
            <DrawerBack close={onClose} />
          </button>
        </div>
        <div className="cm-editor-grid">
          <div className="cm-editor-form">
            {!form.id && (
              <div className="ds-seg" role="group" aria-label="Send by">
                <button aria-pressed={isText} onClick={() => set("channel", "sms")}>Text</button>
                <button aria-pressed={!isText} onClick={() => set("channel", "email")}>Email</button>
              </div>
            )}
            <label className="ds-field">
              Name (only you see this)
              <input value={form.name} placeholder={isText ? "Spring special" : "Holiday email"} onChange={(e) => set("name", e.target.value)} />
            </label>
            <label className="ds-field">
              Send to
              <select value={form.audience} onChange={(e) => set("audience", e.target.value)}>
                {AUDIENCES.map(([k, label]) => (
                  <option key={k} value={k}>{label}</option>
                ))}
              </select>
            </label>
            {isText ? (
              <>
                <label className="ds-field">
                  Message
                  <textarea rows={5} maxLength={640} value={form.sms_body} placeholder="Spring is here! Book your house wash this month and save 15%." onChange={(e) => set("sms_body", e.target.value)} />
                </label>
                <div className="cm-hint">
                  <span>Use {"{first_name}"} for their first name. We add your company name and “Reply STOP to opt out”.</span>
                  <span className={segments > 1 ? "cm-warn-text" : ""}>{segments} text{segments === 1 ? "" : "s"} each</span>
                </div>
                {shortener && <p className="cm-bad">Carriers block link shorteners like {shortener}. Paste the full link to your own website.</p>}
                {!form.sms_body && (
                  <div className="cm-ideas">
                    {IDEAS.map((idea) => (
                      <button key={idea} className="ds-chip" onClick={() => set("sms_body", idea)}>{idea}</button>
                    ))}
                  </div>
                )}
              </>
            ) : (
              <>
                <label className="ds-field">
                  Subject
                  <input value={form.email_subject} placeholder="15% off spring house washes" onChange={(e) => set("email_subject", e.target.value)} />
                </label>
                <label className="ds-field">
                  Email
                  <textarea rows={8} value={form.email_body} placeholder={"Hi {first_name},\n\nSpring is here..."} onChange={(e) => set("email_body", e.target.value)} />
                </label>
                <div className="cm-hint">
                  <span>Use {"{first_name}"} for their first name. Leave a blank line between paragraphs. Links must start with https://.</span>
                </div>
              </>
            )}
            <div className="cm-when">
              <div className="ds-seg" role="group" aria-label="When">
                <button aria-pressed={form.sendMode === "now"} onClick={() => set("sendMode", "now")}>Send now</button>
                <button aria-pressed={form.sendMode === "later"} onClick={() => set("sendMode", "later")}>Schedule</button>
              </div>
              {form.sendMode === "later" && (
                <input type="datetime-local" className="cm-datetime" value={form.scheduled_local} onChange={(e) => set("scheduled_local", e.target.value)} />
              )}
              <label className="ds-field cm-repeat">
                Repeat
                <select value={form.repeat} onChange={(e) => set("repeat", e.target.value)}>
                  <option value="none">Just once</option>
                  <option value="monthly">Every month</option>
                  <option value="yearly">Every year (seasonal reminder)</option>
                </select>
              </label>
            </div>
          </div>
          <aside className="cm-preview">
            {isText ? (
              <div className="cm-phone">
                <small>Preview</small>
                <div className="cm-bubble">{finalText || "Your message shows here."}</div>
              </div>
            ) : (
              <div className="cm-email-preview">
                <small>Preview</small>
                <b>{form.email_subject || "Subject"}</b>
                <p>{personalize(form.email_body || "Your email shows here.", { first_name: "Alexandra", company: overview.company })}</p>
                <footer>
                  {overview.company}
                  {overview.address ? ` · ${overview.address}` : ""} · Unsubscribe · Terms
                </footer>
              </div>
            )}
            <div className="cm-reach">
              <b>{preview ? preview.eligible : "…"}</b>
              <span>{isText ? "people will get this text" : "people will get this email"}</span>
              {isText && preview && (
                <span>
                  Uses {count(preview.texts_needed)} text{preview.texts_needed === 1 ? "" : "s"} ({preview.segments} each)
                  {preview.texts_unlimited ? "" : preview.texts_left != null ? `. You have ${count(preview.texts_left)} left.` : ""}
                </span>
              )}
              {skipped.length > 0 && (
                <div className="cm-skipped">
                  <small>Left out: {skipped.reduce((s, [, n]) => s + n, 0)}</small>
                  <ul>
                    {skipped.map(([reason, n]) => (
                      <li key={reason}>
                        {skipLabel(reason)}: {n}
                      </li>
                    ))}
                  </ul>
                  {isText && skipped.some(([r]) => ["not_opted_in", "waiting_for_reply"].includes(r)) && (
                    <small>Texts need a separate yes to deals. Invite customers from Who gets deals.</small>
                  )}
                </div>
              )}
              {isText && <span className="cm-fine">Sends 8 AM to 9 PM only, a few a minute.</span>}
            </div>
          </aside>
        </div>
        {blocked && <p className="ds-callout cm-warn">{blocked}</p>}
        <div className="ds-form-actions">
          {form.id && (
            <button className="ds-btn ds-btn-ghost ds-btn-danger" disabled={Boolean(busy)} onClick={cancel}>
              {form.status === "draft" ? "Delete" : "Cancel campaign"}
            </button>
          )}
          <button className="ds-btn ds-btn-ghost" disabled={Boolean(busy)} onClick={saveDraft}>
            {busy === "save" ? "Saving…" : "Save draft"}
          </button>
          <button
            className="ds-btn ds-btn-primary"
            disabled={Boolean(busy) || !ready || Boolean(blocked) || !preview?.eligible || (form.sendMode === "later" && !form.scheduled_local)}
            onClick={() => setConfirming(true)}
          >
            {form.sendMode === "later" ? "Schedule" : "Review and send"}
          </button>
        </div>
        {confirming && (
          <div className="cm-confirm">
            <p>
              <b>
                {form.sendMode === "later" ? `Schedule for ${when(new Date(form.scheduled_local).toISOString())}` : "Send now"} to {preview?.eligible}{" "}
                {preview?.eligible === 1 ? "person" : "people"}
                {isText ? `, using ${count(preview?.texts_needed)} of your texts` : ""}?
              </b>{" "}
              {form.sendMode === "later" ? "We'll count who has opted in again at send time." : "This can't be unsent."}
            </p>
            <div className="ds-form-actions">
              <button className="ds-btn ds-btn-ghost" onClick={() => setConfirming(false)}>Back</button>
              <button className="ds-btn ds-btn-primary" disabled={busy === "send"} onClick={send}>
                {busy === "send" ? "Starting…" : form.sendMode === "later" ? "Yes, schedule it" : "Yes, send it"}
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}

function toLocalInput(iso: string) {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function Results({ campaign, onClose, onChanged, showToast }: { campaign: any; onClose: () => void; onChanged: () => void; showToast: (m: string) => void }) {
  const [rows, setRows] = useState<any[] | null>(null),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    void db
      .from("marketing_campaign_recipients")
      .select("id,status,skip_reason,error,sent_at,destination,members(first_name,last_name)")
      .eq("campaign_id", campaign.id)
      .order("sent_at", { ascending: false, nullsFirst: false })
      .limit(500)
      .then(({ data }) => setRows(data || []));
  }, [campaign.id]);
  const by = (s: string) => (rows || []).filter((r) => r.status === s);
  const reasons = useMemo(() => {
    const out: Record<string, number> = {};
    for (const r of rows || []) if (r.status === "skipped") out[r.skip_reason || "other"] = (out[r.skip_reason || "other"] || 0) + 1;
    return Object.entries(out);
  }, [rows]);
  const cancel = async () => {
    setBusy(true);
    const { error } = await call({ action: "cancel", id: campaign.id });
    setBusy(false);
    if (error) return showToast(error);
    showToast("Stopped. Nobody else will get it.");
    onChanged();
  };
  return (
    <div className="ds-modal-layer">
      <button className="ds-modal-backdrop" aria-label="Close" onClick={onClose} />
      <section className="ds-modal ds-modal-wide cm-sheet" role="dialog" aria-modal="true" aria-labelledby="cm-results-title">
        <div className="ds-modal-head">
          <h2 id="cm-results-title">
            {campaign.name} <CampaignPill c={campaign} />
          </h2>
          <button className="ds-btn ds-btn-ghost ds-btn-sm cm-sheet-close" onClick={onClose} aria-label="Close">
            <DrawerBack close={onClose} />
          </button>
        </div>
        {campaign.channel === "sms" ? (
          <div className="cm-bubble cm-bubble-static">{campaign.sms_body}</div>
        ) : (
          <p>
            <b>{campaign.email_subject}</b>
          </p>
        )}
        <div className="ds-stats cm-result-stats">
          <Stat label="Sent" value={campaign.sent_count} />
          <Stat label="Waiting" value={by("queued").length + by("sending").length} />
          <Stat label="Failed" value={campaign.failed_count} tone={campaign.failed_count ? "bad" : undefined} />
          <Stat label="Skipped" value={campaign.skipped_count} />
        </div>
        {campaign.last_error && <p className="ds-callout cm-warn">{campaign.last_error}</p>}
        {reasons.length > 0 && (
          <p className="cm-fine">Skipped: {reasons.map(([r, n]) => `${skipLabel(r)} (${n})`).join(", ")}</p>
        )}
        <div className="cm-result-list">
          {rows === null ? (
            <Empty>Loading…</Empty>
          ) : (
            rows
              .filter((r) => r.status !== "skipped")
              .slice(0, 200)
              .map((r) => (
                <div className="ds-item" key={r.id}>
                  <span className="ds-avatar cm-avatar">{initialsOf(r.members?.first_name, r.members?.last_name)}</span>
                  <span className="ds-item-body">
                    <b>{personName(r.members)}</b>
                    <small>{r.error || r.destination}</small>
                  </span>
                  <StatusPill status={r.status === "queued" || r.status === "sending" ? "pending" : r.status} label={r.status === "queued" || r.status === "sending" ? "Waiting" : undefined} />
                </div>
              ))
          )}
        </div>
        {["sending", "scheduled"].includes(campaign.status) && (
          <div className="ds-form-actions">
            <button className="ds-btn ds-btn-danger" disabled={busy} onClick={cancel}>
              {busy ? "Stopping…" : "Stop sending"}
            </button>
          </div>
        )}
      </section>
    </div>
  );
}

function Audience({ organizationId, overview, showToast, reload }: { organizationId: string; overview: Overview; showToast: (m: string) => void; reload: () => void }) {
  const [rows, setRows] = useState<any[] | null>(null),
    [search, setSearch] = useState(""),
    [filter, setFilter] = useState("all"),
    [attest, setAttest] = useState<null | { channel: "sms" | "email"; ids: string[]; label: string }>(null),
    [attestChecked, setAttestChecked] = useState(false),
    [attestHow, setAttestHow] = useState(""),
    [inviteAsk, setInviteAsk] = useState(false),
    [busy, setBusy] = useState("");
  const load = async () => {
    const [{ data: members }, { data: prefs }] = await Promise.all([
      fetchAll(() => db.from("members").select("id,first_name,last_name,phone,email").eq("organization_id", organizationId).order("first_name").order("id")),
      fetchAll(() =>
        db
          .from("customer_communication_preferences")
          .select("member_id,sms_consent_status,marketing_sms_status,marketing_sms_source,marketing_email_status")
          .eq("organization_id", organizationId)
          .order("member_id"),
      ),
    ]);
    const byId = new Map((prefs || []).map((p: any) => [p.member_id, p]));
    setRows((members || []).map((m: any) => ({ ...m, pref: byId.get(m.id) || null })));
  };
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [organizationId]);

  const textStatus = (r: any) =>
    r.pref?.sms_consent_status === "opted_out"
      ? ["Replied STOP", "bad"]
      : r.pref?.marketing_sms_status === "opted_in"
        ? ["Yes", "ok"]
        : r.pref?.marketing_sms_status === "pending"
          ? ["Invited", "warn"]
          : r.pref?.marketing_sms_status === "opted_out"
            ? ["No", "idle"]
            : ["Not asked", "idle"];
  const hasEmail = (r: any) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(r.email || "").trim());
  const emailStatus = (r: any) =>
    !hasEmail(r) ? ["No email", "idle"] : r.pref?.marketing_email_status === "unsubscribed" ? ["Unsubscribed", "idle"] : ["Yes", "ok"];

  const shown = (rows || []).filter((r) => {
    const q = search.trim().toLowerCase();
    if (q && !`${personName(r)} ${r.phone || ""} ${r.email || ""}`.toLowerCase().includes(q)) return false;
    if (filter === "text") return r.pref?.marketing_sms_status === "opted_in" && r.pref?.sms_consent_status !== "opted_out";
    if (filter === "email") return emailStatus(r)[0] === "Yes";
    if (filter === "none") return textStatus(r)[0] !== "Yes" && emailStatus(r)[0] !== "Yes";
    return true;
  });

  const setConsent = async (channel: "sms" | "email", ids: string[], value: "in" | "out", attestation = "") => {
    setBusy(`${channel}:${ids.length === 1 ? ids[0] : "bulk"}`);
    const { data, error } = await call<{ changed: number; refused: number }>({ action: "set_consent", channel, member_ids: ids, value, attestation });
    setBusy("");
    if (error) return showToast(error);
    showToast(
      value === "out"
        ? "Turned off."
        : `${data?.changed || 0} marked yes${data?.refused ? `. ${data.refused} skipped (replied STOP, unsubscribed themselves, or no ${channel === "sms" ? "mobile" : "email"}).` : "."}`,
    );
    await load();
    reload();
  };

  const invite = async () => {
    setBusy("invite");
    const { data, error } = await call({ action: "ask_opt_in" });
    setBusy("");
    setInviteAsk(false);
    if (error) return showToast(error);
    showToast(data?.campaign?.last_error || `Inviting ${data?.campaign?.recipient_count ?? overview.counts.sms_can_ask} customers. Their Y replies show up here.`);
    reload();
    void load();
  };

  return (
    <>
      <section className="ds-card cm-invite">
        <div>
          <h2>Ask your customers</h2>
          <p>
            Send one text to the {overview.counts.sms_can_ask} customers who already get texts from you but were never asked about deals:
            <em> “{overview.company}: Want occasional deals and seasonal reminders by text? Reply Y to join…”</em> Each person is only asked once.
          </p>
        </div>
        <button className="ds-btn ds-btn-primary" disabled={!overview.counts.sms_can_ask || !overview.texting_live || busy === "invite"} onClick={() => setInviteAsk(true)}>
          Invite {overview.counts.sms_can_ask}
        </button>
      </section>

      <section className="ds-card ds-card-flush">
        <div className="ds-toolbar cm-toolbar">
          <input className="ds-search" placeholder="Search customers" value={search} onChange={(e) => setSearch(e.target.value)} />
          <div className="ds-seg" role="group" aria-label="Filter">
            {(
              [
                ["all", "All"],
                ["text", "Text yes"],
                ["email", "Email yes"],
                ["none", "Not yet"],
              ] as const
            ).map(([k, label]) => (
              <button key={k} aria-pressed={filter === k} onClick={() => setFilter(k)}>
                {label}
              </button>
            ))}
          </div>
          <div className="cm-bulk">
            <button
              className="ds-btn ds-btn-sm"
              disabled={!shown.length}
              onClick={() => setAttest({ channel: "sms", ids: shown.map((r) => r.id), label: `${shown.length} shown customers` })}
            >
              Confirm text consent…
            </button>
          </div>
        </div>
        {rows === null ? (
          <Empty>Loading customers…</Empty>
        ) : shown.length === 0 ? (
          <Empty>No customers match.</Empty>
        ) : (
          <div className="cm-table">
            <div className="cm-th">
              <span>Customer</span>
              <span>Deals by text</span>
              <span>Deals by email</span>
            </div>
            {shown.slice(0, 300).map((r) => {
              const [tLabel, tTone] = textStatus(r),
                [eLabel, eTone] = emailStatus(r);
              const textOn = tLabel === "Yes",
                emailOn = eLabel === "Yes";
              return (
                <div className="cm-tr" key={r.id}>
                  <span className="cm-who">
                    <b>{personName(r)}</b>
                    <small>{[r.phone, r.email].filter(Boolean).join(" · ") || "No contact info"}</small>
                  </span>
                  <span className="cm-cell">
                    <StatusPill label={tLabel} tone={tTone as any} />
                    {tLabel !== "Replied STOP" && r.phone && (
                      <button
                        className="ds-link"
                        disabled={Boolean(busy)}
                        onClick={() => (textOn ? setConsent("sms", [r.id], "out") : setAttest({ channel: "sms", ids: [r.id], label: personName(r) }))}
                      >
                        {textOn ? "Turn off" : "Mark yes"}
                      </button>
                    )}
                  </span>
                  <span className="cm-cell">
                    <StatusPill label={eLabel} tone={eTone as any} />
                    {r.email && eLabel !== "Unsubscribed" && (
                      <button
                        className="ds-link"
                        disabled={Boolean(busy)}
                        onClick={() => (emailOn ? setConsent("email", [r.id], "out") : setAttest({ channel: "email", ids: [r.id], label: personName(r) }))}
                      >
                        {emailOn ? "Turn off" : "Mark yes"}
                      </button>
                    )}
                  </span>
                </div>
              );
            })}
            {shown.length > 300 && <p className="cm-fine cm-more">Showing 300 of {shown.length}. Search to find someone.</p>}
          </div>
        )}
      </section>

      {inviteAsk && (
        <div className="ds-modal-layer">
          <button className="ds-modal-backdrop" aria-label="Close" onClick={() => setInviteAsk(false)} />
          <section className="ds-modal" role="dialog" aria-modal="true" aria-labelledby="cm-invite-title">
            <h2 id="cm-invite-title">Invite {overview.counts.sms_can_ask} customers?</h2>
            <p>They&apos;ll get one text between 8 AM and 9 PM, a few a minute. Anyone who replies Y gets deals; everyone else is never texted deals.</p>
            <p>
              Uses {count(overview.counts.sms_can_ask)} of your texts, one each
              {overview.text_addon && !overview.text_addon.unlimited && overview.text_addon.left != null ? `. You have ${count(overview.text_addon.left)} left.` : "."}
            </p>
            <div className="ds-form-actions">
              <button className="ds-btn ds-btn-ghost" onClick={() => setInviteAsk(false)}>Not now</button>
              <button className="ds-btn ds-btn-primary" disabled={busy === "invite"} onClick={invite}>
                {busy === "invite" ? "Starting…" : "Send invitations"}
              </button>
            </div>
          </section>
        </div>
      )}

      {attest && (
        <div className="ds-modal-layer">
          <button className="ds-modal-backdrop" aria-label="Close" onClick={() => setAttest(null)} />
          <section className="ds-modal" role="dialog" aria-modal="true" aria-labelledby="cm-attest-title">
            <h2 id="cm-attest-title">{attest.channel === "sms" ? "Confirm text consent" : "Add to email list"}</h2>
            <p>
              For {attest.label}. Only mark people who told you they want deals
              {attest.channel === "sms" ? " by text, in writing (a signed form, a text, an email)" : " by email"}. Anyone who replied STOP or unsubscribed
              themselves stays off; this can&apos;t override them.
            </p>
            <label className="ds-field">
              How did they agree?
              <input value={attestHow} placeholder="Signed our paper sign-up form at the home show" onChange={(e) => setAttestHow(e.target.value)} />
            </label>
            <label className="ds-check">
              <input type="checkbox" checked={attestChecked} onChange={(e) => setAttestChecked(e.target.checked)} />
              <span>
                I confirm {attest.ids.length === 1 ? "this customer" : "these customers"} gave {attest.channel === "sms" ? "written consent to receive marketing texts" : "permission to receive marketing emails"} from {overview.company}, and we keep a record of it.
              </span>
            </label>
            <div className="ds-form-actions">
              <button className="ds-btn ds-btn-ghost" onClick={() => setAttest(null)}>Cancel</button>
              <button
                className="ds-btn ds-btn-primary"
                disabled={!attestChecked || attestHow.trim().length < 3 || Boolean(busy)}
                onClick={async () => {
                  const a = attest;
                  setAttest(null);
                  setAttestChecked(false);
                  await setConsent(a.channel, a.ids, "in", `Staff confirmed consent on file: ${attestHow.trim()}`);
                  setAttestHow("");
                }}
              >
                Mark yes
              </button>
            </div>
          </section>
        </div>
      )}
    </>
  );
}

function CampaignSettings({ overview, showToast, reload, onTurnOff }: { overview: Overview; showToast: (m: string) => void; reload: () => void; onTurnOff: () => void }) {
  const [address, setAddress] = useState(overview.settings?.business_address || overview.address || ""),
    [zone, setZone] = useState(overview.settings?.time_zone || companyTimeZone()),
    [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    const { error } = await call({ action: "save_settings", business_address: address, time_zone: zone });
    setBusy(false);
    if (error) return showToast(error);
    showToast("Campaign settings saved.");
    reload();
  };
  return (
    <section className="ds-card">
      <div className="ds-card-body ds-form-grid">
        <label className="ds-field wide">
          Business mailing address (shown at the bottom of every marketing email)
          <input value={address} placeholder="123 Main St, Atlanta, GA 30301" onChange={(e) => setAddress(e.target.value)} />
        </label>
        <label className="ds-field">
          Time zone for sending hours
          <select value={zone} onChange={(e) => setZone(e.target.value)}>
            {ZONES.map(([z, label]) => (
              <option key={z} value={z}>{label}</option>
            ))}
          </select>
        </label>
        <div className="ds-field">
          Sending hours
          <p className="cm-fine">Texts go out 8 AM to 9 PM only, about 20 a minute. Anything left waits for the next morning.</p>
        </div>
      </div>
      <div className="ds-form-actions cm-settings-actions">
        <button className="ds-btn ds-btn-ghost" onClick={onTurnOff}>Turn off Campaigns</button>
        <button className="ds-btn ds-btn-primary" disabled={busy} onClick={save}>
          {busy ? "Saving…" : "Save"}
        </button>
      </div>
    </section>
  );
}
