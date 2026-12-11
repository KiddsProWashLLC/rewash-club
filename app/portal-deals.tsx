"use client";
// Member portal > Settings: "Deals and offers" switches. A member turns
// marketing texts and emails on or off for themselves (public.care_member_set_marketing).
// Service texts (reminders, on my way) are separate and not changed here.
import { useEffect, useState } from "react";
import { supabase as db } from "./supabase";

export default function PortalDeals({ memberId, companyName, show }: { memberId: string; companyName: string; show: (m: string) => void }) {
  const [pref, setPref] = useState<{ marketing_sms_status?: string; marketing_email_status?: string; sms_consent_status?: string } | null>(null),
    [ready, setReady] = useState(false),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    void db
      .from("customer_communication_preferences")
      .select("sms_consent_status,marketing_sms_status,marketing_email_status")
      .eq("member_id", memberId)
      .maybeSingle()
      .then(({ data, error }) => {
        if (!live) return;
        // Before the campaigns SQL runs the columns don't exist: hide the card.
        if (error && /marketing_/.test(error.message)) return;
        setPref(data || {});
        setReady(true);
      });
    return () => {
      live = false;
    };
  }, [memberId]);
  if (!ready) return null;
  const set = async (channel: "sms" | "email", on: boolean) => {
    setBusy(true);
    const { data, error } = await db.rpc("care_member_set_marketing", {
      p_sms: channel === "sms" ? on : null,
      p_email: channel === "email" ? on : null,
      p_member_id: memberId,
    });
    setBusy(false);
    if (error) return show(error.message.replace(/^.*?: /, "") || "Couldn't save that.");
    setPref((current) => ({ ...current, ...(data as object) }));
    show(on ? "You're signed up for deals." : "Done. No more deals from us there.");
  };
  const textOn = pref?.marketing_sms_status === "opted_in",
    emailOn = pref?.marketing_email_status !== "unsubscribed";
  return (
    <section className="ds-card">
      <div className="ds-card-head"><h2>Deals and offers</h2></div>
      <div className="ds-card-body">
        <label className="ds-check">
          <input type="checkbox" disabled={busy} checked={textOn} onChange={(e) => void set("sms", e.target.checked)} />
          <span>
            Text me occasional deals and seasonal reminders from {companyName}. Up to 4 msgs/mo. Msg &amp; data rates may apply. Reply STOP to opt out.
          </span>
        </label>
        <label className="ds-check" style={{ marginTop: 12 }}>
          <input type="checkbox" disabled={busy} checked={emailOn} onChange={(e) => void set("email", e.target.checked)} />
          <span>Email me occasional deals and news. Unsubscribe any time.</span>
        </label>
        <p className="ds-note" style={{ marginTop: 12 }}>Visit reminders and job updates aren&apos;t affected.</p>
      </div>
    </section>
  );
}
