"use client";
import { useEffect, useState } from "react";
import { supabase as db } from "../supabase";
import { useAuthSession } from "../use-auth-session";
import "../theme/design-system.css";
import "../theme/auth.css";
import "./rewash-owner.css";
import { Icon } from "../theme/icons";
import { PageHead, Stat } from "../theme/ui";
const PLATFORM_OWNER_EMAIL = "kiddsprowash@gmail.com";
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
};
export default function ReWashOwner() {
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
    const { data, error } = await db.functions.invoke("create-pilot-company", {
      body: { action: "pilot_statuses" },
    });
    if (error || data?.error)
      return setError(
        data?.error || error?.message || "Pilot status could not be loaded.",
      );
    setOrgs(data?.companies || []);
  };
  const set = (key: string, value: string) =>
    setForm((x) => ({ ...x, [key]: value }));
  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError("");
    setNotice("");
    const { data, error } = await db.functions.invoke("create-pilot-company", {
      body: { ...form, origin: window.location.origin },
    });
    setSaving(false);
    if (error || data?.error)
      return setError(
        data?.error || error?.message || "Company could not be created.",
      );
    setAdding(false);
    setNotice(
      `Invitation sent to ${data.owner_email}. Their workspace is ready.`,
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
    const { data, error } = await db.functions.invoke("create-pilot-company", {
      body: {
        action: "resend",
        organization_id: org.id,
        origin: window.location.origin,
      },
    });
    setResending("");
    if (error || data?.error)
      return setError(
        data?.error || error?.message || "Invitation could not be resent.",
      );
    setNotice(`A fresh password setup link was sent to ${data.owner_email}.`);
  };
  const openWorkspace = async (org: Org) => {
    setSwitching(org.id);
    setError("");
    const { data, error } = await db.functions.invoke("create-pilot-company", {
      body: { action: "switch_context", organization_id: org.id },
    });
    if (error || data?.error) {
      setSwitching("");
      return setError(
        data?.error ||
          error?.message ||
          "Company workspace could not be opened.",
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
    const { data, error } = await db.functions.invoke("create-pilot-company", {
      body: {
        action: "delete_company",
        organization_id: deleteTarget.id,
        confirmation_name: deleteName.trim(),
      },
    });
    setDeleting("");
    if (error || data?.error)
      return setError(
        data?.error || error?.message || "Company could not be deleted.",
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
        </div>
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
                    <th className="ds-hide-sm">Plan</th>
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
                        <span className={`ds-pill ${org.subscription_status === "founding" ? "ds-pill-brand" : "ds-pill-idle"}`}>
                          {org.subscription_status === "founding" ? "Founding" : "Free pilot"}
                        </span>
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
              The owner gets an email to set a password. Their workspace starts with your branding choices, and billing stays off.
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
        ? `Last sign-in ${new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "America/New_York" }).format(new Date(org.last_sign_in_at))}`
        : "Owner has access";
  return (
    <div className="ow-state">
      <span className={`ds-pill ds-pill-${labels[status][1]}`}>{labels[status][0]}</span>
      <small>{detail}</small>
    </div>
  );
}
