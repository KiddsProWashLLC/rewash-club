"use client";
import { zoneLabel } from "./company-time.mjs";
import "./admin-notifications.css";
import { useEffect, useState } from "react";
import { supabase as db } from "./supabase";
import {
  CUSTOMER_EVENTS,
  REMINDER_DAY_OPTIONS,
  customerSettings,
  hourLabel,
  reminderDayLabel,
  type CustomerSettings,
} from "../supabase/functions/_shared/customer-notifications.mjs";

const HOURS = Array.from({ length: 16 }, (_, i) => i + 5); // 5 AM to 8 PM

// Settings > Customer alerts: which texts and emails a company sends its
// customers when staff change their service, and when visit reminders go out.
export default function CustomerNotificationSettings({
  organizationId,
  showToast,
}: {
  organizationId: string;
  showToast: (message: string) => void;
}) {
  const [settings, setSettings] = useState<CustomerSettings>(customerSettings(null)),
    [loading, setLoading] = useState(true),
    [dirty, setDirty] = useState(false),
    [saving, setSaving] = useState(false),
    [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    db.from("organization_customer_notification_settings")
      .select("*")
      .eq("organization_id", organizationId)
      .maybeSingle()
      .then(({ data, error: loadError }) => {
        if (!active) return;
        setError(
          loadError
            ? "Customer alert settings aren't set up yet. Run the customer alerts SQL in Supabase, then reload. Until then every alert and reminder is sent by text and email."
            : "",
        );
        setSettings(customerSettings(data));
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [organizationId]);

  const update = (next: Partial<CustomerSettings>) => {
    setSettings((current) => ({ ...current, ...next }));
    setDirty(true);
  };
  const setChannel = (key: string, channel: "sms" | "email", value: boolean) =>
    update({ channels: { ...settings.channels, [key]: { ...settings.channels[key], [channel]: value } } });
  const toggleDay = (day: number) =>
    update({
      reminderDays: settings.reminderDays.includes(day)
        ? settings.reminderDays.filter((d) => d !== day)
        : [...settings.reminderDays, day].sort((a, b) => b - a),
    });

  const save = async () => {
    setSaving(true);
    const { error: saveError } = await db
      .from("organization_customer_notification_settings")
      .upsert(
        {
          organization_id: organizationId,
          event_channels: settings.channels,
          reminder_days: settings.reminderDays,
          reminder_sms: settings.reminderSms,
          reminder_email: settings.reminderEmail,
          reminder_hour: settings.reminderHour,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "organization_id" },
      );
    setSaving(false);
    if (saveError) return showToast(`Customer alerts could not be saved: ${saveError.message}`);
    setDirty(false);
    showToast("Customer alerts saved.");
  };

  if (loading)
    return <section className="ds-card"><div className="ds-empty-state">Loading customer alerts…</div></section>;

  return (
    <div className="ds-stack notification-settings">
      <p className="ds-note">
        Choose what your customers get by text and by email. They always see every update in their portal.
        Texts only go to customers who agreed to texts, and only once texting is active (Settings → Messaging).
        A customer can still turn off email for themselves.
      </p>
      {error && <div className="ds-alert-bad">{error}</div>}

      <section className="ds-card">
        <div className="ds-card-head">
          <h2>Updates about their service</h2>
          <div className="ds-card-actions">
            <button className="ds-btn ds-btn-primary" disabled={saving || !dirty || Boolean(error)} onClick={() => void save()}>
              {saving ? "Saving…" : dirty ? "Save changes" : "Saved"}
            </button>
          </div>
        </div>
        <div className="ds-table-wrap">
          <table className="ds-table notification-table">
            <thead>
              <tr>
                <th>When</th>
                <th className="ds-center">Text</th>
                <th className="ds-center">Email</th>
              </tr>
            </thead>
            <tbody>
              {CUSTOMER_EVENTS.map((event) => (
                <tr key={event.key}>
                  <td>
                    <b>{event.label}</b>
                    <span className="ds-cell-sub">{event.hint}</span>
                  </td>
                  {(["sms", "email"] as const).map((channel) => (
                    <td className="ds-center" key={channel}>
                      <input
                        type="checkbox"
                        className="notification-check"
                        aria-label={`${event.label} by ${channel === "sms" ? "text" : "email"}`}
                        checked={settings.channels[event.key][channel]}
                        onChange={(e) => setChannel(event.key, channel, e.target.checked)}
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="ds-card">
        <div className="ds-card-head">
          <h2>Visit reminders</h2>
          <div className="ds-card-actions">
            <button className="ds-btn ds-btn-primary" disabled={saving || !dirty || Boolean(error)} onClick={() => void save()}>
              {saving ? "Saving…" : dirty ? "Save changes" : "Saved"}
            </button>
          </div>
        </div>
        <div className="ds-card-body ds-stack">
          <div>
            <b>Send a reminder</b>
            <div className="reminder-days">
              {REMINDER_DAY_OPTIONS.map((day) => (
                <label className="ds-check" key={day}>
                  <input type="checkbox" checked={settings.reminderDays.includes(day)} onChange={() => toggleDay(day)} />
                  {reminderDayLabel(day)}
                </label>
              ))}
            </div>
            {!settings.reminderDays.length && <small className="ds-help">No reminders will be sent.</small>}
          </div>
          <div className="ds-form-grid">
            <label className="ds-field">
              Send at
              <select value={settings.reminderHour} onChange={(e) => update({ reminderHour: Number(e.target.value) })}>
                {HOURS.map((hour) => (
                  <option key={hour} value={hour}>{hourLabel(hour, zoneLabel())}</option>
                ))}
              </select>
            </label>
            <div className="ds-field">
              Send by
              <label className="ds-check">
                <input type="checkbox" checked={settings.reminderSms} onChange={(e) => update({ reminderSms: e.target.checked })} />
                Text
              </label>
              <label className="ds-check">
                <input type="checkbox" checked={settings.reminderEmail} onChange={(e) => update({ reminderEmail: e.target.checked })} />
                Email
              </label>
            </div>
          </div>
          <small className="ds-help">
            A visit booked after the send time still gets that day&apos;s reminder, up to 9 PM {zoneLabel()}.
          </small>
        </div>
      </section>
    </div>
  );
}
