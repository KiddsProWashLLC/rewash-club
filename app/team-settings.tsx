"use client";
// Settings > Team: add technicians and invite them to sign in. A technician
// only sees the jobs assigned to them, with no prices, billing, agreements,
// settings, inbox or other customers (enforced in the database by
// supabase/migrations/20261214100000_technician_logins.sql).
import "./technician-app.css";
import { useEffect, useState } from "react";
import { supabase as db } from "./supabase";
import { StatusPill } from "./theme/ui";
import { announceTeamChange, loadTechnicians, type Technician } from "./technicians";

const phoneOk = (value: string) => {
  const digits = value.replace(/\D/g, "");
  return !value.trim() || digits.length === 10 || (digits.length === 11 && digits.startsWith("1"));
};
const emailOk = (value: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
const MISSING_SQL =
  "Technician logins need their database update. Run supabase/migrations/20261214100000_technician_logins.sql in Supabase, then reload.";

const stateOf = (t: Technician): { label: string; tone?: "ok" | "warn" | "bad" } =>
  !t.active
    ? { label: "Turned off", tone: "bad" }
    : t.last_sign_in_at
      ? { label: "Signed in", tone: "ok" }
      : t.invited_at
        ? { label: "Invited", tone: "warn" }
        : { label: "Not invited yet" };

export default function TeamSettings({
  organizationId,
  showToast,
}: {
  organizationId: string;
  showToast: (message: string) => void;
}) {
  const [techs, setTechs] = useState<Technician[]>([]),
    [loading, setLoading] = useState(true),
    [missing, setMissing] = useState(false),
    [form, setForm] = useState({ full_name: "", email: "", phone: "" }),
    [editing, setEditing] = useState<Technician | null>(null),
    [busy, setBusy] = useState(""),
    [error, setErrorText] = useState(""),
    [errorAt, setErrorAt] = useState<"list" | "add">("list");
  const setError = (message: string, where: "list" | "add" = "list") => {
    setErrorText(message);
    setErrorAt(where);
  };

  const load = async () => {
    const { error: probe } = await db.from("technicians").select("id").limit(1);
    if (probe) {
      setMissing(true);
      setLoading(false);
      return;
    }
    setTechs(await loadTechnicians(organizationId, true));
    setLoading(false);
  };
  useEffect(() => {
    void load();
  }, [organizationId]);
  const changed = async () => {
    announceTeamChange(organizationId);
    await load();
  };

  const invite = async (tech: Technician, quiet = false) => {
    setBusy(tech.id);
    const { data, error: callError } = await db.functions.invoke("invite-technician", {
      body: { technician_id: tech.id },
    });
    setBusy("");
    let message = data?.error || "";
    if (!message && callError) {
      // supabase-js hides the function's JSON error; read it from the response.
      const body = await (callError as any).context?.json?.().catch(() => null);
      message = body?.error || callError.message;
    }
    if (message) {
      setError(message);
      await load();
      return false;
    }
    const how = [data?.email === "sent" && "email", data?.sms === "sent" && "text"].filter(Boolean).join(" and ");
    if (!quiet) showToast(`Invite sent to ${tech.full_name} by ${how || "email"}.`);
    await changed();
    return how;
  };

  const add = async (event: React.FormEvent) => {
    event.preventDefault();
    setError("");
    const full_name = form.full_name.trim(),
      email = form.email.trim().toLowerCase(),
      phone = form.phone.trim();
    if (!full_name) return setError("Enter the technician's name.", "add");
    if (!emailOk(email)) return setError("Enter the email they'll sign in with.", "add");
    if (!phoneOk(phone)) return setError("Enter a 10-digit mobile number, or leave it blank.", "add");
    setBusy("add");
    const { data, error: insertError } = await db
      .from("technicians")
      .insert({ organization_id: organizationId, full_name, email, phone: phone || null })
      .select()
      .single();
    setBusy("");
    if (insertError)
      return setError(
        insertError.code === "23505"
          ? "Someone on the team already has that name or email."
          : insertError.message,
        "add",
      );
    setForm({ full_name: "", email: "", phone: "" });
    const how = await invite(data as Technician, true);
    if (how) showToast(`${full_name} added. Their invite went out by ${how}.`);
    else showToast(`${full_name} added. The invite didn't send; see the message above.`);
  };

  const saveEdit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!editing) return;
    setError("");
    const before = techs.find((t) => t.id === editing.id)!,
      full_name = editing.full_name.trim(),
      email = String(editing.email || "").trim().toLowerCase(),
      phone = String(editing.phone || "").trim();
    if (!full_name) return setError("Enter the technician's name.");
    if (!emailOk(email)) return setError("Enter the email they'll sign in with.");
    if (!phoneOk(phone)) return setError("Enter a 10-digit mobile number, or leave it blank.");
    setBusy(editing.id);
    if (full_name !== before.full_name) {
      // Also moves their upcoming jobs to the new name so they keep seeing them.
      const { error: renameError } = await db.rpc("care_rename_technician", {
        p_technician_id: editing.id,
        p_full_name: full_name,
      });
      if (renameError) {
        setBusy("");
        return setError(renameError.message);
      }
    }
    const { error: updateError } = await db
      .from("technicians")
      .update({ email, phone: phone || null, updated_at: new Date().toISOString() })
      .eq("id", editing.id);
    setBusy("");
    if (updateError)
      return setError(updateError.code === "23505" ? "Someone on the team already has that email." : updateError.message);
    setEditing(null);
    const emailChanged = email !== String(before.email || "").toLowerCase() && before.auth_user_id;
    showToast(emailChanged ? "Saved. Send a new invite so they can sign in with the new email." : "Saved.");
    await changed();
  };

  const setActive = async (tech: Technician, active: boolean) => {
    setBusy(tech.id);
    const { error: updateError } = await db
      .from("technicians")
      .update({ active, updated_at: new Date().toISOString() })
      .eq("id", tech.id);
    setBusy("");
    if (updateError) return setError(updateError.message);
    showToast(
      active
        ? `${tech.full_name} can sign in again.`
        : `${tech.full_name} is turned off. They can't see any jobs now.`,
    );
    await changed();
  };

  if (loading) return <section className="ds-card"><div className="ds-empty-state">Loading your team…</div></section>;
  if (missing) return <section className="ds-card"><div className="ds-empty-state">{MISSING_SQL}</div></section>;
  const activeCount = techs.filter((t) => t.active).length;
  return (
    <div className="ds-stack team-settings">
      <section className="ds-card">
        <div className="ds-card-head">
          <h2>Technicians</h2>
          <span className="ds-card-meta">
            {activeCount} active
          </span>
        </div>
        <div className="ds-card-body">
          <p className="ds-note">
            Technicians sign in at app.rewashclub.com and see only the jobs assigned to them: the address,
            checklist, notes and member&apos;s phone. They can mark On my way, Start and Complete, add photos
            and flag a problem. They never see prices, billing, agreements, settings, the inbox or other
            customers. If they can&apos;t make a job, they suggest another day and you approve it in Schedule.
          </p>
          {error && errorAt === "list" && <div className="ds-alert-bad" style={{ margin: "12px 0" }}>{error}</div>}
          {techs.length ? (
            <div className="ds-bordered team-list">
              {techs.map((tech) => {
                const state = stateOf(tech);
                return editing?.id === tech.id ? (
                  <form className="team-row team-edit" key={tech.id} onSubmit={saveEdit}>
                    <div className="ds-form-grid">
                      <label className="ds-field">
                        Name
                        <input value={editing.full_name} onChange={(e) => setEditing({ ...editing, full_name: e.target.value })} />
                      </label>
                      <label className="ds-field">
                        Email (they sign in with it)
                        <input type="email" value={editing.email || ""} onChange={(e) => setEditing({ ...editing, email: e.target.value })} />
                      </label>
                      <label className="ds-field">
                        Mobile
                        <input type="tel" value={editing.phone || ""} onChange={(e) => setEditing({ ...editing, phone: e.target.value })} />
                      </label>
                    </div>
                    <div className="ds-form-actions">
                      <button type="button" className="ds-btn" onClick={() => setEditing(null)}>
                        Cancel
                      </button>
                      <button className="ds-btn ds-btn-primary" disabled={busy === tech.id}>
                        {busy === tech.id ? "Saving…" : "Save"}
                      </button>
                    </div>
                  </form>
                ) : (
                  <div className="team-row" key={tech.id}>
                    <span className="ds-item-body">
                      <b>{tech.full_name}</b>
                      <small>{[tech.email, tech.phone].filter(Boolean).join(" · ") || "No contact yet"}</small>
                    </span>
                    <StatusPill status={state.label} label={state.label} tone={state.tone} />
                    <span className="team-actions">
                      {tech.active && (
                        <button className="ds-btn ds-btn-sm" disabled={busy === tech.id} onClick={() => void invite(tech)}>
                          {busy === tech.id ? "Sending…" : tech.invited_at ? "Resend invite" : "Send invite"}
                        </button>
                      )}
                      <button className="ds-btn ds-btn-sm ds-btn-ghost" onClick={() => { setError(""); setEditing({ ...tech }); }}>
                        Edit
                      </button>
                      <button className="ds-btn ds-btn-sm ds-btn-ghost" disabled={busy === tech.id} onClick={() => void setActive(tech, !tech.active)}>
                        {tech.active ? "Turn off" : "Turn on"}
                      </button>
                    </span>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="ds-empty-state">No technicians yet. Add your first one below.</div>
          )}
        </div>
      </section>
      <form className="ds-card" onSubmit={add}>
        <div className="ds-card-head">
          <h2>Add technician</h2>
          <span className="ds-card-meta">They get a link to create their password</span>
        </div>
        <div className="ds-card-body">
          <div className="ds-form-grid">
            <label className="ds-field">
              Name
              <input value={form.full_name} onChange={(e) => setForm({ ...form, full_name: e.target.value })} placeholder="Jordan Lee" required />
            </label>
            <label className="ds-field">
              Email
              <input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder="jordan@example.com" required />
              <small className="ds-help">They sign in with this email.</small>
            </label>
            <label className="ds-field">
              Mobile (optional)
              <input type="tel" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="(555) 555-0123" />
              <small className="ds-help">We also text the invite here.</small>
            </label>
          </div>
          {error && errorAt === "add" && <div className="ds-alert-bad" style={{ marginTop: 12 }}>{error}</div>}
          <div className="ds-form-actions">
            <button className="ds-btn ds-btn-primary" disabled={busy === "add"}>
              {busy === "add" ? "Adding…" : "Add and send invite"}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
