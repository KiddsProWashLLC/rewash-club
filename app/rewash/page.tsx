"use client";
import { useEffect, useState } from "react";
import { supabase as db } from "../supabase";
import { useAuthSession } from "../use-auth-session";
import "./rewash-owner.css";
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
  if (loading) return <Center copy="Opening your company console…" />;
  if (!session)
    return (
      <Center
        title="Sign in through Kidd’s ProWash Admin first."
        link="/admin"
        linkText="Open admin sign in"
      />
    );
  if (!authorized)
    return (
      <Center
        title="Company switching is unavailable."
        copy="Only the Kidd’s ProWash platform owner can manage pilot companies."
        action="Sign out"
        onAction={async () => {
          await db.auth.signOut();
          window.location.assign("/admin");
        }}
      />
    );
  return (
    <main className="rw-owner">
      <header>
        <Logo />
        <div>
          <span className="rw-live">PILOT CONSOLE</span>
          <button onClick={() => db.auth.signOut()}>Sign out</button>
        </div>
      </header>
      <section className="rw-hero">
        <div>
          <p>REWASH CLUB OWNER</p>
          <h1>
            Every service-plan business,
            <br />
            in one place.
          </h1>
          <span>
            Create an isolated, branded workspace and invite the company owner
            in minutes.
          </span>
        </div>
        <button onClick={() => setAdding(true)}>+ Add pilot company</button>
      </section>
      {notice && <div className="rw-notice">✓ {notice}</div>}
      {error && <div className="rw-error">{error}</div>}
      <section className="rw-metrics">
        <Metric
          label="COMPANIES"
          value={String(orgs.length)}
          copy="Active workspaces"
        />
        <Metric
          label="SIGNED IN"
          value={String(
            orgs.filter((org) =>
              ["signed_in", "setup_started", "ready"].includes(
                org.pilot_status || "",
              ),
            ).length,
          )}
          copy="Owners who opened their invite"
        />
        <Metric
          label="READY"
          value={String(
            orgs.filter((org) => org.pilot_status === "ready").length,
          )}
          copy="Completed setup"
        />
      </section>
      <section className="rw-companies">
        <div>
          <p>COMPANY WORKSPACES</p>
          <h2>Your ReWash Club companies</h2>
          <span>
            Pilot status updates after the owner signs in and completes setup.
          </span>
        </div>
        {orgs.map((org) => (
          <article key={org.id}>
            <div className="rw-company-mark">
              {org.name.slice(0, 2).toUpperCase()}
            </div>
            <span>
              <b>{org.name}</b>
              <small>
                {org.program_name} · {org.support_email}
              </small>
            </span>
            <PilotState org={org} />
            <em>
              {org.subscription_status === "founding"
                ? "FOUNDING"
                : "FREE PILOT"}
            </em>
            <div className="rw-company-actions">
              <button
                disabled={resending === org.id || Boolean(switching)}
                onClick={() => resend(org)}
              >
                {resending === org.id ? "Sending…" : "Send password setup"}
              </button>
              <button
                className="rw-open-workspace"
                disabled={Boolean(switching)}
                onClick={() => openWorkspace(org)}
              >
                {switching === org.id ? "Opening…" : "Open workspace →"}
              </button>
              {org.slug !== "kidds-prowash" &&
                org.name !== "Kidd's ProWash" && (
                <button
                  className="rw-delete-company"
                  onClick={() => {
                    setDeleteTarget(org);
                    setDeleteName("");
                  }}
                >
                  Delete
                </button>
              )}
            </div>
          </article>
        ))}
      </section>
      {adding && (
        <div
          className="rw-modal"
          role="dialog"
          aria-modal="true"
          aria-labelledby="new-company-title"
        >
          <button
            className="rw-backdrop"
            aria-label="Close"
            onClick={() => setAdding(false)}
          />
          <form onSubmit={create}>
            <div>
              <p>NEW PILOT WORKSPACE</p>
              <h2 id="new-company-title">Invite another company</h2>
              <button
                type="button"
                aria-label="Close"
                onClick={() => setAdding(false)}
              >
                ×
              </button>
            </div>
            <label>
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
            <label>
              Company URL
              <input
                required
                minLength={3}
                value={form.slug}
                onChange={(e) =>
                  set(
                    "slug",
                    e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ""),
                  )
                }
              />
              <small>/portal/{form.slug || "company-name"}</small>
            </label>
            <label>
              Owner email
              <input
                required
                type="email"
                value={form.owner_email}
                onChange={(e) => set("owner_email", e.target.value)}
                placeholder="owner@company.com"
              />
            </label>
            <label>
              Service-plan name
              <input
                required
                value={form.program_name}
                onChange={(e) => set("program_name", e.target.value)}
                placeholder="Home Protection Plan"
              />
            </label>
            <div className="rw-colors">
              <label>
                Primary color
                <input
                  type="color"
                  value={form.primary_color}
                  onChange={(e) => set("primary_color", e.target.value)}
                />
              </label>
              <label>
                Accent color
                <input
                  type="color"
                  value={form.accent_color}
                  onChange={(e) => set("accent_color", e.target.value)}
                />
              </label>
            </div>
            <aside>
              <b>What happens next?</b>
              <span>
                We create an isolated workspace, apply the branding, and email
                the owner a secure admin invitation. Billing remains off.
              </span>
            </aside>
            <button disabled={saving}>
              {saving
                ? "Creating workspace…"
                : "Create workspace & send invite"}
            </button>
          </form>
        </div>
      )}
      {deleteTarget && (
        <div
          className="rw-modal rw-delete-modal"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-company-title"
        >
          <button
            className="rw-backdrop"
            aria-label="Cancel company deletion"
            onClick={() => setDeleteTarget(null)}
          />
          <form onSubmit={removeCompany}>
            <div>
              <p>PERMANENT DELETION</p>
              <h2 id="delete-company-title">Delete {deleteTarget.name}?</h2>
              <button
                type="button"
                aria-label="Cancel company deletion"
                onClick={() => setDeleteTarget(null)}
              >
                ×
              </button>
            </div>
            <aside>
              <b>This cannot be undone.</b>
              <span>
                The company workspace, members, agreements, visits, messages,
                photos, and other company records will be permanently removed.
              </span>
            </aside>
            <label>
              Type <strong>{deleteTarget.name}</strong> to confirm
              <input
                autoFocus
                required
                value={deleteName}
                onChange={(e) => setDeleteName(e.target.value)}
                autoComplete="off"
              />
            </label>
            <div className="rw-delete-actions">
              <button type="button" onClick={() => setDeleteTarget(null)}>
                Cancel
              </button>
              <button
                className="rw-confirm-delete"
                disabled={
                  deleteName.trim() !== deleteTarget.name ||
                  deleting === deleteTarget.id
                }
              >
                {deleting === deleteTarget.id
                  ? "Deleting company…"
                  : "Permanently delete company"}
              </button>
            </div>
          </form>
        </div>
      )}
    </main>
  );
}
function Logo() {
  return (
    <div className="rw-logo">
      <b>ReWash</b>
      <span>CLUB</span>
    </div>
  );
}
function Center({
  title,
  copy,
  link,
  linkText,
  action,
  onAction,
}: {
  title?: string;
  copy?: string;
  link?: string;
  linkText?: string;
  action?: string;
  onAction?: () => void;
}) {
  return (
    <main className="rw-center">
      <Logo />
      {title && <h1>{title}</h1>}
      {copy && <p>{copy}</p>}
      {link && <a href={link}>{linkText}</a>}
      {action && <button onClick={onAction}>{action}</button>}
    </main>
  );
}
function Metric({
  label,
  value,
  copy,
}: {
  label: string;
  value: string;
  copy: string;
}) {
  return (
    <article>
      <small>{label}</small>
      <b>{value}</b>
      <span>{copy}</span>
    </article>
  );
}
function PilotState({ org }: { org: Org }) {
  const labels: Record<PilotStatus, string> = {
    invited: "Invited",
    signed_in: "Signed in",
    setup_started: "Setup started",
    ready: "Ready",
  };
  const status = org.pilot_status || "invited";
  const detail =
    status === "invited"
      ? "Waiting for first sign-in"
      : org.last_sign_in_at
        ? `Last sign-in ${new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "America/New_York" }).format(new Date(org.last_sign_in_at))}`
        : "Owner access confirmed";
  return (
    <div className={`rw-pilot-state ${status}`}>
      <b>
        <i /> {labels[status]}
      </b>
      <small>{detail}</small>
    </div>
  );
}
