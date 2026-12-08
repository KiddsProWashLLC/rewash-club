// Shared layout pieces for the redesigned admin and member portal.
// Styling lives in theme/design-system.css; colors come from theme/tokens.css.
import type { ReactNode } from "react";

type Tone = "ok" | "warn" | "bad" | "info" | "idle" | "brand";

const STATUS: Record<string, [string, Tone]> = {
  active: ["Active", "ok"],
  accepted: ["Signed", "ok"],
  signed: ["Signed", "ok"],
  completed: ["Done", "ok"],
  complete: ["Done", "ok"],
  confirmed: ["Confirmed", "ok"],
  resolved: ["Resolved", "ok"],
  approved: ["Approved", "ok"],
  paid: ["Paid", "ok"],
  on_the_way: ["On the way", "info"],
  in_progress: ["In progress", "info"],
  scheduled: ["Scheduled", "idle"],
  viewed: ["Viewed", "info"],
  sent: ["Sent", "warn"],
  invited: ["Invited", "warn"],
  pending: ["Pending", "warn"],
  received: ["New", "warn"],
  open: ["Open", "warn"],
  requested: ["Requested", "warn"],
  draft: ["Draft", "idle"],
  unscheduled: ["Unscheduled", "warn"],
  paused: ["Paused", "idle"],
  cancelled: ["Cancelled", "idle"],
  canceled: ["Cancelled", "idle"],
  declined: ["Declined", "bad"],
  missed: ["Missed", "bad"],
  overdue: ["Overdue", "bad"],
  expired: ["Expired", "bad"],
  card_needed: ["Card needed", "warn"],
  activating: ["Setting up", "info"],
  past_due: ["Past due", "bad"],
  failed: ["Failed", "bad"],
  refunded: ["Refunded", "idle"],
  void: ["Voided", "idle"],
};

export const humanize = (value: string) =>
  value.replaceAll("_", " ").replace(/^./, (c) => c.toUpperCase());

export function StatusPill({ status, label, tone }: { status?: string | null; label?: string; tone?: Tone }) {
  if (!status && !label) return null;
  const known = status ? STATUS[status.toLowerCase()] : undefined;
  return (
    <span className={`ds-pill ds-pill-${tone || known?.[1] || "idle"}`}>
      {label || known?.[0] || humanize(String(status))}
    </span>
  );
}

export function PageHead({ title, subtitle, actions }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="ds-page-head">
      <div>
        <h1>{title}</h1>
        {subtitle && <p>{subtitle}</p>}
      </div>
      {actions && <div className="ds-page-actions">{actions}</div>}
    </header>
  );
}

export function Stat({ label, value, sub, onClick, tone }: { label: string; value: ReactNode; sub?: ReactNode; onClick?: () => void; tone?: Tone }) {
  const body = (
    <>
      <span className="ds-stat-label">{label}</span>
      <b>{value}</b>
      {sub && <small className={tone ? `ds-tone-${tone}` : undefined}>{sub}</small>}
    </>
  );
  return onClick ? (
    <button type="button" className="ds-stat ds-stat-link" onClick={onClick}>
      {body}
    </button>
  ) : (
    <div className="ds-stat">{body}</div>
  );
}

export function Card({ title, meta, actions, children, className = "", flush }: { title?: ReactNode; meta?: ReactNode; actions?: ReactNode; children?: ReactNode; className?: string; flush?: boolean }) {
  return (
    <section className={`ds-card ${flush ? "ds-card-flush" : ""} ${className}`}>
      {(title || actions || meta) && (
        <div className="ds-card-head">
          {title && <h2>{title}</h2>}
          {meta && <span className="ds-card-meta">{meta}</span>}
          {actions && <div className="ds-card-actions">{actions}</div>}
        </div>
      )}
      {children}
    </section>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="ds-empty-state">{children}</div>;
}

export const initialsOf = (first?: string | null, last?: string | null) =>
  `${first?.[0] || ""}${last?.[0] || ""}`.toUpperCase() || "?";
