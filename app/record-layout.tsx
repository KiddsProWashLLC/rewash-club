"use client";
// The layout for one record (a member today; customers and other detail
// screens next): a compact header with quick actions and a ⋯ menu, then
// sections. On a computer the sections are one tab row that never wraps, with
// the less-used ones under "More". On a phone or the Duo the Overview lists
// the sections as rows you tap into, with Back to return.
import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { Icon } from "./theme/icons";
import { useSubpage } from "./nav-stack";

export type RecordSection = {
  key: string;
  label: string;
  icon: string;
  /** Short status for the phone list and the count on the tab, e.g. "4 upcoming". */
  summary?: string;
  count?: number;
  /** Shown under More on a computer. */
  more?: boolean;
};
export type QuickAction = { label: string; icon: string; href?: string; onClick?: () => void; disabled?: boolean };
export type MenuAction = { label: string; onClick: () => void; danger?: boolean; disabled?: boolean };

const NARROW = "(max-width: 900px)";
/** True on phones and the Duo, where sections open as their own page. */
export function useNarrow() {
  return useSyncExternalStore(
    (fn) => {
      const mq = window.matchMedia(NARROW);
      mq.addEventListener("change", fn);
      return () => mq.removeEventListener("change", fn);
    },
    () => window.matchMedia(NARROW).matches,
    () => false,
  );
}

export const prettyPhone = (value?: string | null) => {
  const d = String(value || "").replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
  return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : String(value || "");
};

export function RecordHeader({
  initials,
  name,
  status,
  subtitle,
  actions,
  menu,
}: {
  initials: string;
  name: string;
  status?: ReactNode;
  subtitle?: ReactNode;
  actions: QuickAction[];
  menu: MenuAction[];
}) {
  const [open, setOpen] = useState(false);
  return (
    <header className="rl-head">
      <div className="rl-id">
        <div className="ds-avatar rl-avatar">{initials}</div>
        <div className="rl-title">
          <div className="rl-name-row">
            <h1 title={name}>{name}</h1>
            {status}
          </div>
          {subtitle && <p>{subtitle}</p>}
        </div>
        {menu.length > 0 && (
          <div className="rl-menu">
            <button type="button" className="ds-btn ds-btn-sm rl-menu-btn" aria-label="More actions" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
              <Icon name="more" size={18} />
            </button>
            {open && (
              <>
                <button type="button" className="rl-backdrop" aria-label="Close menu" onClick={() => setOpen(false)} />
                <div className="rl-pop" role="menu">
                  {menu.map((m) => (
                    <button
                      key={m.label}
                      type="button"
                      role="menuitem"
                      className={m.danger ? "is-danger" : ""}
                      disabled={m.disabled}
                      onClick={() => {
                        setOpen(false);
                        m.onClick();
                      }}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
        )}
      </div>
      <div className="rl-actions">
        {actions.map((a) => {
          const body = (
            <>
              <span className="rl-action-icon">
                <Icon name={a.icon} size={18} />
              </span>
              <span>{a.label}</span>
            </>
          );
          return a.href && !a.disabled ? (
            <a key={a.label} className="rl-action" href={a.href}>
              {body}
            </a>
          ) : (
            <button key={a.label} type="button" className="rl-action" disabled={a.disabled} onClick={a.onClick}>
              {body}
            </button>
          );
        })}
      </div>
    </header>
  );
}

/** Section tabs on a computer; on a phone, a "‹ Overview" history step while a section is open. */
export function RecordSections({
  sections,
  active,
  onChange,
}: {
  sections: RecordSection[];
  active: string;
  onChange: (key: string) => void;
}) {
  const narrow = useNarrow();
  const [moreOpen, setMoreOpen] = useState(false);
  const overview = sections[0]?.key;
  // Phone: an open section is a page on top of the Overview, so the top bar
  // says "‹ Overview" and back swipe returns to it.
  useSubpage(sections[0]?.label || "Overview", () => onChange(overview), { active: narrow && active !== overview });
  useEffect(() => {
    if (narrow) window.scrollTo({ top: 0 });
  }, [active, narrow]);
  if (narrow) return null;
  const main = sections.filter((s) => !s.more),
    more = sections.filter((s) => s.more),
    activeMore = more.find((s) => s.key === active);
  return (
    <nav className="rl-tabs" aria-label="Sections">
      {main.map((s) => (
        <button key={s.key} type="button" className={s.key === active ? "active" : ""} aria-current={s.key === active ? "page" : undefined} onClick={() => onChange(s.key)}>
          {s.label}
          {s.count ? <span className="rl-count">{s.count}</span> : null}
        </button>
      ))}
      {more.length > 0 && (
        <div className="rl-more">
          <button type="button" className={activeMore ? "active" : ""} aria-expanded={moreOpen} onClick={() => setMoreOpen((o) => !o)}>
            {activeMore ? activeMore.label : "More"}
            <Icon name="down" size={14} />
          </button>
          {moreOpen && (
            <>
              <button type="button" className="rl-backdrop" aria-label="Close" onClick={() => setMoreOpen(false)} />
              <div className="rl-pop rl-pop-left" role="menu">
                {more.map((s) => (
                  <button
                    key={s.key}
                    type="button"
                    role="menuitem"
                    className={s.key === active ? "is-active" : ""}
                    onClick={() => {
                      setMoreOpen(false);
                      onChange(s.key);
                    }}
                  >
                    <Icon name={s.icon} size={16} />
                    <span>{s.label}</span>
                    {s.summary && <small>{s.summary}</small>}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      )}
    </nav>
  );
}

/** Phone and Duo: the sections as rows at the top of the Overview. */
export function RecordSectionList({ sections, onOpen }: { sections: RecordSection[]; onOpen: (key: string) => void }) {
  const narrow = useNarrow();
  if (!narrow) return null;
  return (
    <section className="ds-card rl-list">
      {sections.slice(1).map((s) => (
        <button key={s.key} type="button" onClick={() => onOpen(s.key)}>
          <span className="rl-list-icon">
            <Icon name={s.icon} size={18} />
          </span>
          <b>{s.label}</b>
          {s.summary && <small>{s.summary}</small>}
          <Icon name="chevron" size={16} />
        </button>
      ))}
    </section>
  );
}

/** Phone: the open section's title, since there are no tabs to show it. */
export function RecordSectionTitle({ sections, active }: { sections: RecordSection[]; active: string }) {
  const narrow = useNarrow();
  const s = sections.find((x) => x.key === active);
  if (!narrow || !s || s.key === sections[0]?.key) return null;
  return (
    <h2 className="rl-section-title">
      <Icon name={s.icon} size={18} /> {s.label}
    </h2>
  );
}

export function ContactRows({ rows }: { rows: { icon: string; label: string; value: ReactNode; href?: string }[] }) {
  return (
    <div className="rl-rows ds-card-body">
      {rows.map((r) => (
        <div className="rl-row" key={r.label}>
          <span className="rl-row-icon">
            <Icon name={r.icon} size={16} />
          </span>
          <span className="rl-row-text">
            <small>{r.label}</small>
            {r.href ? <a href={r.href}>{r.value}</a> : <b>{r.value}</b>}
          </span>
        </div>
      ))}
    </div>
  );
}
