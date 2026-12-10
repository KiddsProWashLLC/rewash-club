"use client";
import "./admin-notifications.css";
import { useEffect, useState } from "react";
import { supabase as db } from "./supabase";
import { ADMIN_EVENTS, defaultOn } from "./admin-notifications";

type Person = {
  auth_user_id: string;
  role: string;
  login_email: string;
  email: string;
  phone: string;
  prefs: Record<string, { email: boolean; sms: boolean; push: boolean }>;
  dirty?: boolean;
};

const CHANNELS = ["email", "sms", "push"] as const;
type Channel = (typeof CHANNELS)[number];
const CHANNEL_LABEL: Record<Channel, string> = { email: "Email", sms: "Text", push: "App" };

const phoneOk = (value: string) => {
  const digits = value.replace(/\D/g, "");
  return !value.trim() || digits.length === 10 || (digits.length === 11 && digits.startsWith("1"));
};

export default function NotificationSettings({
  organizationId,
  userId,
  showToast,
}: {
  organizationId: string;
  userId: string;
  showToast: (message: string) => void;
}) {
  const [people, setPeople] = useState<Person[]>([]),
    [loading, setLoading] = useState(true),
    [saving, setSaving] = useState(""),
    [error, setError] = useState("");

  const load = async () => {
    setLoading(true);
    const [team, contacts, prefs] = await Promise.all([
      db.rpc("care_admin_notification_team", { p_organization_id: organizationId }),
      db.from("admin_notification_contacts").select("*").eq("organization_id", organizationId),
      db.from("admin_notification_preferences").select("*").eq("organization_id", organizationId),
    ]);
    if (team.error) {
      setError(
        "Notification settings aren't set up yet. Run the admin notifications SQL in Supabase, then reload.",
      );
      setLoading(false);
      return;
    }
    setError("");
    setPeople(
      ((team.data as any[]) || []).map((m) => {
        const contact = (contacts.data || []).find((c: any) => c.auth_user_id === m.auth_user_id);
        const on = defaultOn(m.role);
        const map: Person["prefs"] = {};
        for (const event of ADMIN_EVENTS) {
          const row = (prefs.data || []).find(
            (p: any) => p.auth_user_id === m.auth_user_id && p.event_type === event.key,
          );
          map[event.key] = row
            ? { email: row.email_enabled, sms: row.sms_enabled, push: row.push_enabled ?? on }
            : { email: on, sms: on, push: on };
        }
        return {
          auth_user_id: m.auth_user_id,
          role: m.role,
          login_email: m.login_email,
          email: contact?.email || "",
          phone: contact?.phone || "",
          prefs: map,
        };
      }),
    );
    setLoading(false);
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [organizationId]);

  const change = (id: string, update: (p: Person) => Person) =>
    setPeople((list) => list.map((p) => (p.auth_user_id === id ? { ...update(p), dirty: true } : p)));

  const setAll = (id: string, channel: Channel, value: boolean) =>
    change(id, (p) => ({
      ...p,
      prefs: Object.fromEntries(
        Object.entries(p.prefs).map(([k, v]) => [k, { ...v, [channel]: value }]),
      ),
    }));

  const save = async (person: Person) => {
    if (!phoneOk(person.phone)) return showToast("Enter a 10-digit US mobile number.");
    setSaving(person.auth_user_id);
    const now = new Date().toISOString();
    const rows = (withPush: boolean) =>
      ADMIN_EVENTS.map((event) => ({
        organization_id: organizationId,
        auth_user_id: person.auth_user_id,
        event_type: event.key,
        email_enabled: person.prefs[event.key].email,
        sms_enabled: person.prefs[event.key].sms,
        ...(withPush ? { push_enabled: person.prefs[event.key].push } : {}),
        updated_at: now,
      }));
    const savePrefs = async () => {
      const first = await db
        .from("admin_notification_preferences")
        .upsert(rows(true), { onConflict: "organization_id,auth_user_id,event_type" });
      // Before the push SQL (20261219100000) runs there is no push_enabled column.
      if (first.error && /push_enabled/.test(first.error.message))
        return db
          .from("admin_notification_preferences")
          .upsert(rows(false), { onConflict: "organization_id,auth_user_id,event_type" });
      return first;
    };
    const [contact, prefs] = await Promise.all([
      db.from("admin_notification_contacts").upsert(
        {
          organization_id: organizationId,
          auth_user_id: person.auth_user_id,
          email: person.email.trim() || null,
          phone: person.phone.trim() || null,
          updated_at: now,
        },
        { onConflict: "organization_id,auth_user_id" },
      ),
      savePrefs(),
    ]);
    setSaving("");
    if (contact.error || prefs.error) return showToast("Notification settings could not be saved.");
    setPeople((list) =>
      list.map((p) => (p.auth_user_id === person.auth_user_id ? { ...p, dirty: false } : p)),
    );
    showToast("Notification settings saved.");
  };

  if (loading)
    return <section className="ds-card"><div className="ds-empty-state">Loading notification settings…</div></section>;

  return (
    <div className="ds-stack notification-settings">
      <p className="ds-note">
        Choose who gets an email, a text or an app notification when something needs attention. Every alert also shows in the bell at the top of the admin.
        Owners and admins get every alert all three ways until they change it. Texts need a mobile number and active texting (Settings → Messaging).
        App notifications go to anyone signed in to the ReWash Club iPhone app who allowed notifications.
      </p>
      {error && <div className="ds-alert-bad">{error}</div>}
      {people.map((person) => (
        <section className="ds-card notification-person" key={person.auth_user_id}>
          <div className="ds-card-head">
            <div className="ds-who">
              <div className="ds-avatar">{(person.login_email || "?").slice(0, 2).toUpperCase()}</div>
              <span>
                <b>{person.login_email}{person.auth_user_id === userId ? " (you)" : ""}</b>
                <small>{person.role ? person.role[0].toUpperCase() + person.role.slice(1) : "Team member"}</small>
              </span>
            </div>
            <div className="ds-card-actions">
              <button
                className="ds-btn ds-btn-primary"
                disabled={saving === person.auth_user_id || !person.dirty}
                onClick={() => void save(person)}
              >
                {saving === person.auth_user_id ? "Saving…" : person.dirty ? "Save changes" : "Saved"}
              </button>
            </div>
          </div>
          <div className="ds-card-body">
            <div className="ds-form-grid">
              <label className="ds-field">
                Alert email
                <input
                  type="email"
                  placeholder={person.login_email}
                  value={person.email}
                  onChange={(e) => change(person.auth_user_id, (p) => ({ ...p, email: e.target.value }))}
                />
              </label>
              <label className="ds-field">
                Mobile for texts
                <input
                  type="tel"
                  placeholder="(555) 555-1234"
                  value={person.phone}
                  aria-invalid={!phoneOk(person.phone)}
                  onChange={(e) => change(person.auth_user_id, (p) => ({ ...p, phone: e.target.value }))}
                />
              </label>
            </div>
          </div>
          <div className="ds-table-wrap">
            <table className="ds-table notification-table">
              <thead>
                <tr>
                  <th>Alert</th>
                  {CHANNELS.map((channel) => (
                    <th className="ds-center" key={channel}>
                      {CHANNEL_LABEL[channel]}
                      <span className="notification-all">
                        <button onClick={() => setAll(person.auth_user_id, channel, true)}>All</button>
                        <button onClick={() => setAll(person.auth_user_id, channel, false)}>None</button>
                      </span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {ADMIN_EVENTS.map((event) => (
                  <tr key={event.key}>
                    <td>
                      <b>{event.label}</b>
                      <span className="ds-cell-sub">{event.hint}</span>
                    </td>
                    {CHANNELS.map((channel) => (
                      <td className="ds-center" key={channel}>
                        <input
                          type="checkbox"
                          className="notification-check"
                          aria-label={`${event.label} by ${CHANNEL_LABEL[channel].toLowerCase()}`}
                          checked={person.prefs[event.key][channel]}
                          onChange={(e) =>
                            change(person.auth_user_id, (p) => ({
                              ...p,
                              prefs: {
                                ...p.prefs,
                                [event.key]: { ...p.prefs[event.key], [channel]: e.target.checked },
                              },
                            }))
                          }
                        />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ))}
      {!error && people.length === 0 && (
        <section className="ds-card">
          <div className="ds-empty-state">
            No team members found for this company yet. Alerts go to the company support email until someone is added.
          </div>
        </section>
      )}
    </div>
  );
}
