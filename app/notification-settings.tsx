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
  prefs: Record<string, { email: boolean; sms: boolean }>;
  dirty?: boolean;
};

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
            ? { email: row.email_enabled, sms: row.sms_enabled }
            : { email: on, sms: on };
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

  const setAll = (id: string, channel: "email" | "sms", value: boolean) =>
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
      db.from("admin_notification_preferences").upsert(
        ADMIN_EVENTS.map((event) => ({
          organization_id: organizationId,
          auth_user_id: person.auth_user_id,
          event_type: event.key,
          email_enabled: person.prefs[event.key].email,
          sms_enabled: person.prefs[event.key].sms,
          updated_at: now,
        })),
        { onConflict: "organization_id,auth_user_id,event_type" },
      ),
    ]);
    setSaving("");
    if (contact.error || prefs.error) return showToast("Notification settings could not be saved.");
    setPeople((list) =>
      list.map((p) => (p.auth_user_id === person.auth_user_id ? { ...p, dirty: false } : p)),
    );
    showToast("Notification settings saved.");
  };

  if (loading) return <section className="admin-page"><p>Loading notification settings…</p></section>;

  return (
    <section className="admin-page notification-settings">
      <div className="page-title-row">
        <div>
          <p className="eyebrow">ALERTS</p>
          <h1>Notifications</h1>
          <p>
            Choose who gets an email or a text when something needs attention.
            Everything also shows in the bell at the top of the admin.
          </p>
        </div>
      </div>
      {error && <div className="auth-error">{error}</div>}
      <p className="notification-note">
        Owners and admins get every alert by email and text until they change
        it. Texts need a mobile number below and active texting (Settings →
        Communications).
      </p>
      {people.map((person) => (
        <article className="ds-panel notification-person" key={person.auth_user_id}>
          <header>
            <div>
              <b>{person.login_email}{person.auth_user_id === userId ? " (you)" : ""}</b>
              <small>{person.role}</small>
            </div>
            <button
              className="ds-btn ds-btn-primary"
              disabled={saving === person.auth_user_id || !person.dirty}
              onClick={() => void save(person)}
            >
              {saving === person.auth_user_id ? "Saving…" : person.dirty ? "Save" : "Saved"}
            </button>
          </header>
          <div className="notification-contact">
            <label>
              Alert email
              <input
                type="email"
                placeholder={person.login_email}
                value={person.email}
                onChange={(e) => change(person.auth_user_id, (p) => ({ ...p, email: e.target.value }))}
              />
            </label>
            <label>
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
          <table className="notification-table">
            <thead>
              <tr>
                <th>Alert</th>
                <th>
                  Email
                  <span>
                    <button onClick={() => setAll(person.auth_user_id, "email", true)}>All</button>
                    <button onClick={() => setAll(person.auth_user_id, "email", false)}>None</button>
                  </span>
                </th>
                <th>
                  Text
                  <span>
                    <button onClick={() => setAll(person.auth_user_id, "sms", true)}>All</button>
                    <button onClick={() => setAll(person.auth_user_id, "sms", false)}>None</button>
                  </span>
                </th>
              </tr>
            </thead>
            <tbody>
              {ADMIN_EVENTS.map((event) => (
                <tr key={event.key}>
                  <td>
                    <b>{event.label}</b>
                    <small>{event.hint}</small>
                  </td>
                  {(["email", "sms"] as const).map((channel) => (
                    <td key={channel}>
                      <input
                        type="checkbox"
                        aria-label={`${event.label} by ${channel === "sms" ? "text" : "email"}`}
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
        </article>
      ))}
      {!error && people.length === 0 && (
        <p className="ds-empty">
          No team members found for this company yet. Alerts go to the
          company support email until someone is added.
        </p>
      )}
    </section>
  );
}
