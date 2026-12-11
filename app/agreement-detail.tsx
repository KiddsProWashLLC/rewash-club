"use client";
// Agreement detail drawer: everything about one agreement and every action on it.
import "./agreement-detail.css";
import DrawerBack from "./drawer-back";
import { useEffect, useState } from "react";
import { supabase as db } from "./supabase";
import { Icon } from "./theme/icons";
import { StatusPill } from "./theme/ui";
import { agreementLink, emailAgreement } from "./agreement-actions";
import AgreementBilling from "./agreement-billing";
import {
  agreementTimeline,
  billingSummary,
  cycleMonths,
  EDITABLE_AGREEMENT,
  planQuarter,
  RESENDABLE_AGREEMENT,
  servicesByVisit,
  termsParagraphs,
  usedQuarters,
  type TimelineEntry,
} from "./plan-helpers";

const money = (n: number) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(n || 0);
const day = (value?: string | null) =>
  value ? new Date(value.length === 10 ? `${value}T12:00:00` : value).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : "";
const when = (value: string) =>
  new Date(value).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const PER_YEAR: Record<string, number> = { monthly: 12, quarterly: 4, semiannual: 2, annual: 1 };

type Props = {
  agreement: any;
  shownStatus: string;
  programName: string;
  visitLabels: string[];
  showToast: (message: string) => void;
  onChanged: () => Promise<void> | void;
  onDelete: (agreement: any) => void;
  onClose: () => void;
  /** A link just made in New plan, shown with its Copy button. */
  initialLink?: string;
};

export default function AgreementDetail({ agreement: a, shownStatus, programName, visitLabels, showToast, onChanged, onDelete, onClose, initialLink = "" }: Props) {
  const [events, setEvents] = useState<any[]>([]),
    [busy, setBusy] = useState(""),
    [link, setLink] = useState(initialLink),
    [editing, setEditing] = useState(false),
    [form, setForm] = useState<any>(null),
    [member, setMember] = useState<any>(null);
  const loadEvents = async () => {
    const { data } = await db
      .from("service_agreement_events")
      .select("event_type,note,created_at")
      .eq("agreement_id", a.id)
      .order("created_at", { ascending: false });
    setEvents(data || []);
  };
  // The parent keys this drawer by agreement id, so state starts fresh for each agreement.
  // Internal notes live in a staff-only table (members can't read them).
  // Older agreements may still carry them on the agreement row.
  const [notes, setNotes] = useState<string>(a.internal_notes || "");
  useEffect(() => {
    let live = true;
    setNotes(a.internal_notes || "");
    void db
      .from("service_agreement_notes")
      .select("internal_notes")
      .eq("agreement_id", a.id)
      .maybeSingle()
      .then(({ data }) => {
        if (live && data) setNotes(data.internal_notes || "");
      });
    return () => {
      live = false;
    };
  }, [a.id, a.internal_notes]);
  useEffect(() => {
    let alive = true;
    Promise.all([
      db.from("service_agreement_events").select("event_type,note,created_at").eq("agreement_id", a.id).order("created_at", { ascending: false }),
      db.from("members").select("first_name,last_name,email,phone").eq("id", a.member_id).maybeSingle(),
    ]).then(([history, person]) => {
      if (!alive) return;
      setEvents(history.data || []);
      setMember(person.data);
    });
    return () => {
      alive = false;
    };
  }, [a.id, a.member_id]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const billing = billingSummary(a),
    visits = servicesByVisit(a.service_schedule),
    timeline: TimelineEntry[] = agreementTimeline(a, events),
    editable = EDITABLE_AGREEMENT.includes(a.status),
    canResend = RESENDABLE_AGREEMENT.includes(a.status),
    name = `${a.members?.first_name || member?.first_name || ""} ${a.members?.last_name || member?.last_name || ""}`.trim() || "Customer";

  const run = async (key: string, action: () => Promise<{ ok: boolean; message: string; url?: string }>) => {
    if (busy) return;
    setBusy(key);
    const result = await action();
    setBusy("");
    if (result.url) setLink(result.url);
    showToast(result.message);
    await Promise.all([onChanged(), loadEvents()]);
  };
  const startEdit = () => {
    setForm({
      title: a.title || "",
      starts_on: a.starts_on || "",
      billing_frequency: a.billing_frequency || "monthly",
      recurring_amount: String(a.recurring_amount ?? ""),
      setup_amount: String(a.setup_amount ?? ""),
      billing_starts_on: a.billing_starts_on || "",
      terms: termsParagraphs(a.terms).join("\n\n"),
      internal_notes: notes,
    });
    setEditing(true);
  };
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const recurring = Number(form.recurring_amount),
      setup = Number(form.setup_amount || 0);
    if (!form.title.trim()) return showToast("Give the agreement a title.");
    if (!Number.isFinite(recurring) || recurring <= 0) return showToast("Enter the recurring price.");
    if (!Number.isFinite(setup) || setup < 0) return showToast("The setup charge can't be negative.");
    setBusy("save");
    const { error } = await db
      .from("service_agreements")
      .update({
        title: form.title.trim(),
        starts_on: form.starts_on || null,
        visit_months: cycleMonths(form.starts_on),
        billing_frequency: form.billing_frequency,
        recurring_amount: recurring,
        setup_amount: setup,
        billing_starts_on: form.billing_starts_on || null,
        annual_recurring_value: recurring * (PER_YEAR[form.billing_frequency] || 12),
        terms: form.terms,
        // "" (not null) so clearing the notes also clears the saved copy.
        internal_notes: form.internal_notes || "",
        updated_at: new Date().toISOString(),
      })
      .eq("id", a.id)
      .in("status", EDITABLE_AGREEMENT);
    if (!error)
      await db.from("service_agreement_events").insert({
        agreement_id: a.id,
        event_type: "edited",
        actor_type: "admin",
      });
    setBusy("");
    if (error) return showToast(`Changes could not be saved: ${error.message}`);
    setEditing(false);
    showToast(a.status === "draft" ? "Draft saved." : "Saved. The customer's link already shows these changes.");
    await Promise.all([onChanged(), loadEvents()]);
  };

  return (
    <div className="ds-drawer-layer">
      <button className="ds-modal-backdrop" aria-label="Close agreement" onClick={onClose} />
      <aside className="ds-drawer ad-drawer" role="dialog" aria-modal="true" aria-labelledby="agreement-title">
        <button className="ds-btn ds-btn-ghost ds-btn-sm ds-icon-btn ds-drawer-close" aria-label="Close agreement" onClick={onClose}>
          <DrawerBack close={onClose} />
        </button>
        <div className="ds-drawer-body">
          <div className="ds-drawer-head">
            <StatusPill status={shownStatus} label={shownStatus === "accepted" ? "Signed" : undefined} />
            <h2 id="agreement-title">{name}</h2>
            <p>
              {a.title} · {a.properties?.address_line1 || "Property"}
            </p>
          </div>

          <div className="ad-actions">
            {a.status === "draft" && (
              <button className="ds-btn ds-btn-primary" disabled={Boolean(busy)} onClick={() => run("email", () => emailAgreement(a, programName))}>
                {busy === "email" ? "Sending…" : "Email to customer"}
              </button>
            )}
            {canResend && (
              <button className="ds-btn ds-btn-primary" disabled={Boolean(busy)} onClick={() => run("email", () => emailAgreement(a, programName))}>
                {busy === "email" ? "Sending…" : shownStatus === "expired" ? "Send a new link" : "Resend email"}
              </button>
            )}
            {(a.status === "draft" || canResend) && (
              <button className="ds-btn" disabled={Boolean(busy)} onClick={() => run("link", () => agreementLink(a))}>
                {busy === "link" ? "Creating…" : "Copy link"}
              </button>
            )}
            {editable && !editing && (
              <button className="ds-btn" disabled={Boolean(busy)} onClick={startEdit}>
                Edit
              </button>
            )}
          </div>
          {link && (
            <div className="ad-link">
              <input readOnly aria-label="Secure agreement link" value={link} onFocus={(e) => e.currentTarget.select()} />
              <button className="ds-btn ds-btn-sm" onClick={() => navigator.clipboard?.writeText(link).then(() => showToast("Link copied."), () => showToast("Select the link and copy it."))}>
                Copy
              </button>
              <small>Paste this into a text or email from your own phone. It works for 30 days. Earlier links no longer work.</small>
            </div>
          )}

          {editing && form ? (
            <form className="ad-section" onSubmit={save}>
              <h3 className="ds-section-title">Edit agreement</h3>
              <div className="ds-form-grid">
                <label className="ds-field ds-wide">
                  Title
                  <input required value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
                </label>
                <label className="ds-field">
                  Start date
                  <input type="date" value={form.starts_on} onChange={(e) => setForm({ ...form, starts_on: e.target.value })} />
                </label>
                <label className="ds-field">
                  Billing
                  <select value={form.billing_frequency} onChange={(e) => setForm({ ...form, billing_frequency: e.target.value })}>
                    <option value="monthly">Monthly</option>
                    <option value="quarterly">Quarterly</option>
                    <option value="semiannual">Twice a year</option>
                    <option value="annual">Annual</option>
                  </select>
                </label>
                <label className="ds-field">
                  Recurring price ($)
                  <input type="number" min="0" step=".01" required value={form.recurring_amount} onChange={(e) => setForm({ ...form, recurring_amount: e.target.value })} />
                </label>
                <label className="ds-field">
                  Setup charge ($)
                  <input type="number" min="0" step=".01" value={form.setup_amount} onChange={(e) => setForm({ ...form, setup_amount: e.target.value })} />
                </label>
                <label className="ds-field">
                  First recurring charge
                  <input type="date" value={form.billing_starts_on} onChange={(e) => setForm({ ...form, billing_starts_on: e.target.value })} />
                  <small className="ds-help">
                    {form.billing_starts_on
                      ? "Card charges for the plan price start on this date."
                      : "Optional. Blank: one billing period after the start date if there's a setup charge, otherwise on the start date."}
                  </small>
                </label>
                <label className="ds-field ds-wide">
                  <span>
                    Customer terms <small>(leave a blank line between clauses)</small>
                  </span>
                  <textarea rows={8} value={form.terms} onChange={(e) => setForm({ ...form, terms: e.target.value })} />
                </label>
                <label className="ds-field ds-wide">
                  <span>
                    Internal notes <small>(only your team sees these)</small>
                  </span>
                  <textarea rows={2} value={form.internal_notes} onChange={(e) => setForm({ ...form, internal_notes: e.target.value })} />
                </label>
              </div>
              {a.status !== "draft" && (
                <p className="ds-note">The customer has this agreement already. Their link shows your changes as soon as you save.</p>
              )}
              <div className="ds-form-actions">
                <button type="button" className="ds-btn" onClick={() => setEditing(false)}>
                  Cancel
                </button>
                <button className="ds-btn ds-btn-primary" disabled={busy === "save"}>
                  {busy === "save" ? "Saving…" : "Save changes"}
                </button>
              </div>
            </form>
          ) : (
            <>
              <section className="ad-section">
                <h3 className="ds-section-title">Price</h3>
                <dl className="ds-kv">
                  <div>
                    <dt>{billing.cadence}</dt>
                    <dd>{money(billing.recurring)}</dd>
                  </div>
                  <div>
                    <dt>Setup</dt>
                    <dd>{billing.setup ? money(billing.setup) : "None"}</dd>
                  </div>
                  <div>
                    <dt>Yearly value</dt>
                    <dd>{money(billing.annual)}</dd>
                  </div>
                  <div>
                    <dt>Starts</dt>
                    <dd>{day(a.starts_on) || "When signed"}</dd>
                  </div>
                </dl>
              </section>
              <AgreementBilling key={a.id} agreementId={a.id} agreementStatus={a.status} mode="admin" show={showToast} onChanged={() => void onChanged()} />
              <section className="ad-section">
                <h3 className="ds-section-title">Customer</h3>
                <dl className="ds-kv">
                  <div>
                    <dt>Email</dt>
                    <dd>{a.members?.email || member?.email || "None"}</dd>
                  </div>
                  <div>
                    <dt>Mobile</dt>
                    <dd>{member?.phone || "None"}</dd>
                  </div>
                  {a.public_token_expires_at && ["sent", "viewed"].includes(a.status) && (
                    <div>
                      <dt>Link {shownStatus === "expired" ? "expired" : "expires"}</dt>
                      <dd>{day(a.public_token_expires_at)}</dd>
                    </div>
                  )}
                  {a.accepted_by_name && (
                    <div>
                      <dt>Signed by</dt>
                      <dd>{a.accepted_by_name}</dd>
                    </div>
                  )}
                </dl>
              </section>
              <section className="ad-section">
                <h3 className="ds-section-title">Visits</h3>
                <ol className="ad-visits">
                  {[1, 2, 3, 4]
                    .map((visitNumber) => planQuarter(a.starts_on || "", visitNumber))
                    .filter((q) => usedQuarters(a.service_schedule).includes(q))
                    .map((q, index) => {
                    const visitNumber = index + 1;
                    return (
                      <li key={visitNumber}>
                        <b>
                          Visit {visitNumber} · {visitLabels[q - 1] || `Q${q}`}
                          <small>{a.starts_on ? cycleMonths(a.starts_on)[String(q)] : (a.visit_months || {})[String(q)] || cycleMonths("")[String(q)]}</small>
                        </b>
                        <span>{visits[q].length ? visits[q].join(", ") : "No services"}</span>
                      </li>
                    );
                  })}
                </ol>
              </section>
              {notes && (
                <section className="ad-section">
                  <h3 className="ds-section-title">Internal notes</h3>
                  <p className="ds-note ad-pre">{notes}</p>
                </section>
              )}
              <details className="ad-section ad-terms">
                <summary>Terms ({termsParagraphs(a.terms).length} {termsParagraphs(a.terms).length === 1 ? "clause" : "clauses"})</summary>
                {termsParagraphs(a.terms).map((term, i) => (
                  <p key={i}>{term}</p>
                ))}
              </details>
            </>
          )}

          <section className="ad-section">
            <h3 className="ds-section-title">History</h3>
            {timeline.length ? (
              <ol className="ad-timeline">
                {timeline.map((entry, i) => (
                  <li key={`${entry.at}-${i}`} className={`ad-tone-${entry.tone}`}>
                    <span className="ad-dot" aria-hidden="true" />
                    <div>
                      <b>{entry.label}</b>
                      {entry.detail && <small>{entry.detail}</small>}
                    </div>
                    <time dateTime={entry.at}>{when(entry.at)}</time>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="ds-note">No activity yet.</p>
            )}
          </section>

          <div className="ad-danger">
            <button className="ds-btn ds-btn-sm ds-btn-ghost ds-danger-text" onClick={() => onDelete(a)}>
              Delete agreement
            </button>
          </div>
        </div>
      </aside>
    </div>
  );
}
