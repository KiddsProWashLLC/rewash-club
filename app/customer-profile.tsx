"use client";
/* eslint-disable @typescript-eslint/no-explicit-any -- Supabase rows are untyped across this app */
// Richer customer profiles, shared by Members and Customers (they are the
// same records). Like Housecall Pro's new-customer form:
//   * more than one service address, one primary (properties)
//   * company name, lead source (the company's own list in Settings), tags,
//     preferred way to reach them, extra contacts, billing address
//     (customer_profiles)
//   * private notes, pinned ones first (customer_notes)
// All of it is staff-only. Needs supabase/migrations/20261231100000_customer_profiles.sql;
// before that the cards say so and nothing else breaks.
import { useEffect, useMemo, useState } from "react";
import AddressInput from "./address-input";
import { HouseMeasureCard } from "./property-measure";
import { supabase as db } from "./supabase";
import { Icon } from "./theme/icons";
import "./customer-profile.css";
import { primaryFirst } from "./primary-home";

export { primaryFirst };

export const PROFILE_SQL = "supabase/migrations/20261231100000_customer_profiles.sql";
const NEEDS_SQL = `This needs a database update. Run ${PROFILE_SQL} in Supabase, then refresh.`;
const missingTable = (msg = "") =>
  /customer_profiles|customer_notes|lead_sources|care_admin_(add|remove|set_primary)_property|gate_code|column "?label|\.label|schema cache/i.test(msg);

export const DEFAULT_LEAD_SOURCES = [
  "Google",
  "Facebook",
  "Instagram",
  "Nextdoor",
  "Referral",
  "Repeat customer",
  "Yard sign",
  "Door hanger",
  "Truck wrap",
  "Website",
  "Other",
];

export const CONTACT_METHODS: [string, string][] = [
  ["", "No preference"],
  ["text", "Text"],
  ["call", "Phone call"],
  ["email", "Email"],
];

export type Contact = { name: string; role: string; phone: string; email: string; notes?: string };
export type ProfileExtras = {
  company_name: string;
  lead_source: string;
  preferred_contact: string;
  tags: string[];
  contacts: Contact[];
  billing_same: boolean;
  billing_address_line1: string;
  billing_city: string;
  billing_state: string;
  billing_postal_code: string;
};
export type NewAddress = { label: string; address: string; city: string; state: string; zip: string; gate_code: string; access_notes: string };
export type NewCustomerExtras = ProfileExtras & { note: string; addresses: NewAddress[]; gate_code: string; access_notes: string };

export const emptyExtras = (): ProfileExtras => ({
  company_name: "",
  lead_source: "",
  preferred_contact: "",
  tags: [],
  contacts: [],
  billing_same: true,
  billing_address_line1: "",
  billing_city: "",
  billing_state: "",
  billing_postal_code: "",
});
export const emptyNewExtras = (): NewCustomerExtras => ({ ...emptyExtras(), note: "", addresses: [], gate_code: "", access_notes: "" });
const emptyAddress = (): NewAddress => ({ label: "", address: "", city: "", state: "", zip: "", gate_code: "", access_notes: "" });

const extrasFrom = (row: any): ProfileExtras => ({
  company_name: row?.company_name || "",
  lead_source: row?.lead_source || "",
  preferred_contact: row?.preferred_contact || "",
  tags: Array.isArray(row?.tags) ? row.tags : [],
  contacts: Array.isArray(row?.contacts) ? row.contacts : [],
  billing_same: row?.billing_same !== false,
  billing_address_line1: row?.billing_address_line1 || "",
  billing_city: row?.billing_city || "",
  billing_state: row?.billing_state || "",
  billing_postal_code: row?.billing_postal_code || "",
});

const cleanTag = (t: string) => t.trim().replace(/\s+/g, " ").slice(0, 40);
const hasExtras = (x: ProfileExtras) =>
  Boolean(x.company_name.trim() || x.lead_source || x.preferred_contact || x.tags.length || x.contacts.some((c) => c.name.trim() || c.phone.trim()) || !x.billing_same);

export const homeLabel = (p: any) => p?.label || (p?.is_primary ? "Main address" : "Other address");
export const oneLine = (p: any) => [p?.address_line1, p?.city, [p?.state, p?.postal_code].filter(Boolean).join(" ")].filter(Boolean).join(", ");

/* ------------------------------------------------------------------ */
/* Lead sources (Settings)                                             */
/* ------------------------------------------------------------------ */

export function useLeadSources(organizationId: string) {
  const [sources, setSources] = useState<string[]>(DEFAULT_LEAD_SOURCES),
    [ready, setReady] = useState(false),
    [missing, setMissing] = useState(false);
  useEffect(() => {
    if (!organizationId) return;
    let live = true;
    db.from("organization_sales_settings")
      .select("*")
      .eq("organization_id", organizationId)
      .maybeSingle()
      .then(({ data, error }) => {
        if (!live) return;
        setMissing(Boolean(error) || (data ? !("lead_sources" in data) : false));
        if (Array.isArray(data?.lead_sources) && data.lead_sources.length) setSources(data.lead_sources.map(String));
        setReady(true);
      });
    return () => {
      live = false;
    };
  }, [organizationId]);
  const save = async (next: string[]) => {
    const clean = [...new Set(next.map((s) => s.trim()).filter(Boolean))];
    const { error } = await db
      .from("organization_sales_settings")
      .upsert({ organization_id: organizationId, lead_sources: clean, updated_at: new Date().toISOString() }, { onConflict: "organization_id" });
    if (!error) setSources(clean);
    return error ? (missingTable(error.message) ? NEEDS_SQL : error.message) : "";
  };
  return { sources, ready, missing, save };
}

/** Settings > Customers: the lead source list and the tags in use. */
export function CustomerFieldSettings({ organizationId, showToast }: { organizationId: string; showToast: (s: string) => void }) {
  const { sources, ready, missing, save } = useLeadSources(organizationId);
  const [rows, setRows] = useState<string[] | null>(null),
    [adding, setAdding] = useState(""),
    [busy, setBusy] = useState(false),
    [tags, setTags] = useState<{ tag: string; count: number }[]>([]),
    [leadCounts, setLeadCounts] = useState<Map<string, number>>(new Map());
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (ready) setRows(sources);
  }, [ready, sources]);
  useEffect(() => {
    db.from("customer_profiles")
      .select("tags,lead_source")
      .eq("organization_id", organizationId)
      .then(({ data }) => {
        const t = new Map<string, number>(),
          l = new Map<string, number>();
        for (const r of data || []) {
          for (const x of r.tags || []) t.set(x, (t.get(x) || 0) + 1);
          if (r.lead_source) l.set(r.lead_source, (l.get(r.lead_source) || 0) + 1);
        }
        setTags([...t].map(([tag, count]) => ({ tag, count })).sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag)));
        setLeadCounts(l);
      });
  }, [organizationId]);
  if (!rows) return null;
  const commit = async (next: string[]) => {
    setBusy(true);
    const error = await save(next);
    setBusy(false);
    if (error) return showToast(`Not saved: ${error}`);
    setRows([...new Set(next.map((s) => s.trim()).filter(Boolean))]);
    showToast("Lead sources saved.");
  };
  const move = (i: number, d: number) => {
    const next = [...rows];
    const j = i + d;
    if (j < 0 || j >= next.length) return;
    [next[i], next[j]] = [next[j], next[i]];
    setRows(next);
  };
  return (
    <div className="cp-settings">
      <section className="ds-card">
        <div className="ds-card-head">
          <h2>Lead sources</h2>
        </div>
        <div className="ds-card-body">
          {missing && <p className="sales-warn">{NEEDS_SQL} Until then the built-in list is used.</p>}
          <p className="ds-note">Where your customers come from. Your team picks one when they add a customer, so you can see which marketing works.</p>
          <ul className="cp-source-list">
            {rows.map((s, i) => (
              <li key={`${s}-${i}`}>
                <input aria-label="Lead source" value={s} onChange={(e) => setRows(rows.map((x, j) => (j === i ? e.target.value : x)))} />
                <small className="ds-note cp-source-count">{leadCounts.get(s) ? `${leadCounts.get(s)} ${leadCounts.get(s) === 1 ? "customer" : "customers"}` : ""}</small>
                <button type="button" className="ds-btn ds-btn-sm ds-btn-ghost" aria-label="Move up" disabled={i === 0} onClick={() => move(i, -1)}>
                  ↑
                </button>
                <button type="button" className="ds-btn ds-btn-sm ds-btn-ghost" aria-label="Move down" disabled={i === rows.length - 1} onClick={() => move(i, 1)}>
                  ↓
                </button>
                <button type="button" className="ds-btn ds-btn-sm ds-btn-ghost ds-tone-bad" aria-label={`Remove ${s}`} onClick={() => setRows(rows.filter((_, j) => j !== i))}>
                  Remove
                </button>
              </li>
            ))}
          </ul>
          <form
            className="cp-inline-add"
            onSubmit={(e) => {
              e.preventDefault();
              if (!adding.trim()) return;
              setRows([...rows, adding.trim()]);
              setAdding("");
            }}
          >
            <input placeholder="Add a lead source, e.g. Home show" value={adding} onChange={(e) => setAdding(e.target.value)} />
            <button className="ds-btn ds-btn-sm">
              <Icon name="plus" size={14} /> Add
            </button>
          </form>
          <div className="ds-form-actions">
            <button type="button" className="ds-btn ds-btn-primary" disabled={busy} onClick={() => commit(rows)}>
              {busy ? "Saving…" : "Save lead sources"}
            </button>
            <button type="button" className="ds-btn ds-btn-ghost" disabled={busy} onClick={() => setRows(DEFAULT_LEAD_SOURCES)}>
              Use the built-in list
            </button>
          </div>
        </div>
      </section>
      <section className="ds-card">
        <div className="ds-card-head">
          <h2>Tags in use</h2>
        </div>
        <div className="ds-card-body">
          <p className="ds-note">Tags are added right on a customer (for example VIP, Dog in yard, Commercial). Type a new one any time; these are the ones your team has used.</p>
          {tags.length ? (
            <div className="cp-tags">
              {tags.map((t) => (
                <span className="cp-tag" key={t.tag}>
                  {t.tag} <small>{t.count}</small>
                </span>
              ))}
            </div>
          ) : (
            <p className="ds-note">No tags yet.</p>
          )}
        </div>
      </section>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Company-wide data for lists (tags, company names, lead sources)     */
/* ------------------------------------------------------------------ */

/** Every customer's profile extras, by member id (empty before the SQL is run). */
export function useProfilesMap(organizationId: string, refreshKey: unknown = 0) {
  const [map, setMap] = useState<Map<string, any>>(new Map());
  useEffect(() => {
    if (!organizationId) return;
    let live = true;
    db.from("customer_profiles")
      .select("member_id,company_name,lead_source,tags")
      .eq("organization_id", organizationId)
      .then(({ data }) => live && setMap(new Map((data || []).map((r: any) => [r.member_id, r]))));
    return () => {
      live = false;
    };
  }, [organizationId, refreshKey]);
  return map;
}

/** Text for searching a list row by company and tags too. */
export const profileSearchText = (p: any) => (p ? `${p.company_name || ""} ${(p.tags || []).join(" ")} ${p.lead_source || ""}` : "");

export function TagChips({ tags, max = 3 }: { tags?: string[] | null; max?: number }) {
  if (!tags?.length) return null;
  const shown = tags.slice(0, max);
  return (
    <span className="cp-tags cp-tags-inline">
      {shown.map((t) => (
        <span className="cp-tag" key={t}>
          {t}
        </span>
      ))}
      {tags.length > max && <span className="cp-tag cp-tag-more">+{tags.length - max}</span>}
    </span>
  );
}

function useTagSuggestions(organizationId: string) {
  const [all, setAll] = useState<string[]>([]);
  useEffect(() => {
    if (!organizationId) return;
    db.from("customer_profiles")
      .select("tags")
      .eq("organization_id", organizationId)
      .then(({ data }) => setAll([...new Set((data || []).flatMap((r: any) => r.tags || []))].sort() as string[]));
  }, [organizationId]);
  return all;
}

/* ------------------------------------------------------------------ */
/* Form pieces                                                         */
/* ------------------------------------------------------------------ */

function TagEditor({ tags, onChange, suggestions }: { tags: string[]; onChange: (t: string[]) => void; suggestions: string[] }) {
  const [text, setText] = useState("");
  const add = (raw: string) => {
    const t = cleanTag(raw);
    if (!t || tags.some((x) => x.toLowerCase() === t.toLowerCase())) return setText("");
    onChange([...tags, t]);
    setText("");
  };
  const offer = suggestions.filter((s) => !tags.includes(s) && (!text || s.toLowerCase().includes(text.toLowerCase()))).slice(0, 8);
  return (
    <div className="cp-tag-editor">
      <div className="cp-tags">
        {tags.map((t) => (
          <span className="cp-tag" key={t}>
            {t}
            <button type="button" aria-label={`Remove tag ${t}`} onClick={() => onChange(tags.filter((x) => x !== t))}>
              ×
            </button>
          </span>
        ))}
        <input
          className="cp-tag-input"
          placeholder={tags.length ? "Add tag" : "Add a tag, e.g. VIP"}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === ",") {
              e.preventDefault();
              add(text);
            } else if (e.key === "Backspace" && !text && tags.length) onChange(tags.slice(0, -1));
          }}
          onBlur={() => text.trim() && add(text)}
        />
      </div>
      {offer.length > 0 && (
        <div className="cp-tag-offers">
          {offer.map((s) => (
            <button type="button" key={s} className="cp-tag cp-tag-offer" onMouseDown={(e) => e.preventDefault()} onClick={() => add(s)}>
              + {s}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function LeadSourceSelect({ value, onChange, sources }: { value: string; onChange: (v: string) => void; sources: string[] }) {
  // Keep an old value that was later removed from the list.
  const list = value && !sources.includes(value) ? [...sources, value] : sources;
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">Not set</option>
      {list.map((s) => (
        <option key={s} value={s}>
          {s}
        </option>
      ))}
    </select>
  );
}

function ContactsEditor({ contacts, onChange }: { contacts: Contact[]; onChange: (c: Contact[]) => void }) {
  const setOne = (i: number, k: keyof Contact, v: string) => onChange(contacts.map((c, j) => (j === i ? { ...c, [k]: v } : c)));
  return (
    <div className="cp-contacts-edit">
      {contacts.map((c, i) => (
        <div className="cp-contact-row" key={i}>
          <label className="ds-field">
            Name
            <input value={c.name} onChange={(e) => setOne(i, "name", e.target.value)} />
          </label>
          <label className="ds-field">
            Who they are
            <input list="cp-roles" placeholder="Spouse, property manager…" value={c.role} onChange={(e) => setOne(i, "role", e.target.value)} />
          </label>
          <label className="ds-field">
            Phone
            <input type="tel" value={c.phone} onChange={(e) => setOne(i, "phone", e.target.value)} />
          </label>
          <label className="ds-field">
            Email
            <input type="email" value={c.email} onChange={(e) => setOne(i, "email", e.target.value)} />
          </label>
          <button type="button" className="ds-btn ds-btn-sm ds-btn-ghost ds-tone-bad" onClick={() => onChange(contacts.filter((_, j) => j !== i))}>
            Remove
          </button>
        </div>
      ))}
      <datalist id="cp-roles">
        {["Spouse", "Partner", "Property manager", "Landlord", "Tenant", "Office manager", "Other phone", "Other email"].map((r) => (
          <option key={r} value={r} />
        ))}
      </datalist>
      <button type="button" className="ds-btn ds-btn-sm" onClick={() => onChange([...contacts, { name: "", role: "", phone: "", email: "" }])}>
        <Icon name="plus" size={14} /> Add contact or number
      </button>
    </div>
  );
}

/** Company, lead source, how to reach them, tags, extra contacts and billing address. */
export function ProfileExtrasFields({
  value,
  onChange,
  organizationId,
  sources,
  part = "all",
}: {
  value: ProfileExtras;
  onChange: (v: ProfileExtras) => void;
  organizationId: string;
  sources: string[];
  /** basics = lead source + company; rest = everything else. */
  part?: "all" | "basics" | "rest";
}) {
  const suggestions = useTagSuggestions(organizationId);
  const set = (changes: Partial<ProfileExtras>) => onChange({ ...value, ...changes });
  return (
    <div className="ds-form-grid cp-extras">
      {part !== "rest" && (
        <>
      {/* eslint-disable-next-line jsx-a11y/label-has-associated-control -- the select is inside LeadSourceSelect */}
      <label className="ds-field">
        Lead source
        <LeadSourceSelect value={value.lead_source} onChange={(lead_source) => set({ lead_source })} sources={sources} />
        <small className="ds-note">How they found you. Edit the list in Settings &gt; Customers.</small>
      </label>
      <label className="ds-field">
        Company name <small>Optional</small>
        <input placeholder="For businesses or property managers" value={value.company_name} onChange={(e) => set({ company_name: e.target.value })} />
      </label>
        </>
      )}
      {part !== "basics" && (
        <>
          <label className="ds-field">
            Best way to reach them
            <select value={value.preferred_contact} onChange={(e) => set({ preferred_contact: e.target.value })}>
              {CONTACT_METHODS.map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
          </label>
          <div className="ds-field">
            Tags
            <TagEditor tags={value.tags} onChange={(tags) => set({ tags })} suggestions={suggestions} />
          </div>
          <div className="ds-field wide">
            Other contacts
            <small className="ds-note">A spouse, property manager, or a second phone number or email.</small>
            <ContactsEditor contacts={value.contacts} onChange={(contacts) => set({ contacts })} />
          </div>
          <div className="ds-field wide">
            <label className="cp-check">
              <input type="checkbox" checked={value.billing_same} onChange={(e) => set({ billing_same: e.target.checked })} />
              Billing address is the same as the service address
            </label>
          </div>
          {!value.billing_same && (
            <>
              <label className="ds-field wide">
                Billing address
                <AddressInput
                  value={value.billing_address_line1}
                  onChange={(t) => set({ billing_address_line1: t })}
                  onPick={(a) =>
                    set({ billing_address_line1: a.line1, billing_city: a.city || value.billing_city, billing_state: a.state || value.billing_state, billing_postal_code: a.zip || value.billing_postal_code })
                  }
                />
              </label>
              <label className="ds-field">
                City
                <input value={value.billing_city} onChange={(e) => set({ billing_city: e.target.value })} />
              </label>
              <div className="cp-two">
                <label className="ds-field">
                  State
                  <input value={value.billing_state} onChange={(e) => set({ billing_state: e.target.value })} />
                </label>
                <label className="ds-field">
                  ZIP
                  <input inputMode="numeric" value={value.billing_postal_code} onChange={(e) => set({ billing_postal_code: e.target.value })} />
                </label>
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}

function AddressFields({ value, onChange, onRemove, index }: { value: NewAddress; onChange: (a: NewAddress) => void; onRemove: () => void; index: number }) {
  const set = (changes: Partial<NewAddress>) => onChange({ ...value, ...changes });
  return (
    <div className="cp-new-address">
      <div className="cp-new-address-head">
        <b>Address {index + 2}</b>
        <button type="button" className="ds-btn ds-btn-sm ds-btn-ghost ds-tone-bad" onClick={onRemove}>
          Remove
        </button>
      </div>
      <div className="ds-form-grid">
        <label className="ds-field">
          Name for this address <small>Optional</small>
          <input list="cp-labels" placeholder="Rental, Lake house, Office…" value={value.label} onChange={(e) => set({ label: e.target.value })} />
        </label>
        <label className="ds-field wide">
          Street address
          <AddressInput value={value.address} onChange={(t) => set({ address: t })} onPick={(a) => set({ address: a.line1, city: a.city || value.city, state: a.state || value.state, zip: a.zip || value.zip })} />
        </label>
        <label className="ds-field">
          City
          <input value={value.city} onChange={(e) => set({ city: e.target.value })} />
        </label>
        <div className="cp-two">
          <label className="ds-field">
            State
            <input value={value.state} onChange={(e) => set({ state: e.target.value })} />
          </label>
          <label className="ds-field">
            ZIP
            <input inputMode="numeric" value={value.zip} onChange={(e) => set({ zip: e.target.value })} />
          </label>
        </div>
        <label className="ds-field">
          Gate code <small>Optional</small>
          <input value={value.gate_code} onChange={(e) => set({ gate_code: e.target.value })} />
        </label>
      </div>
    </div>
  );
}

const LabelList = () => (
  <datalist id="cp-labels">
    {["Home", "Rental", "Lake house", "Vacation home", "Office", "Storefront", "Parents' house"].map((r) => (
      <option key={r} value={r} />
    ))}
  </datalist>
);

/**
 * The extra parts of the new-customer / new-member form: lead source and
 * company up front, then "More details" (gate code, tags, contacts, billing,
 * more addresses, a first note).
 */
export function NewCustomerExtrasFields({ value, onChange, organizationId }: { value: NewCustomerExtras; onChange: (v: NewCustomerExtras) => void; organizationId: string }) {
  const { sources } = useLeadSources(organizationId);
  const [open, setOpen] = useState(() => Boolean(value.note || value.addresses.length || value.tags.length || value.contacts.length || value.gate_code || !value.billing_same));
  const set = (changes: Partial<NewCustomerExtras>) => onChange({ ...value, ...changes });
  return (
    <div className="cp-new-extras">
      <LabelList />
      <ProfileExtrasFields value={value} onChange={(v) => onChange({ ...value, ...v })} organizationId={organizationId} sources={sources} part="basics" />
      <div className="cp-new-address-actions">
        {value.addresses.map((a, i) => (
          <AddressFields
            key={i}
            index={i}
            value={a}
            onChange={(next) => set({ addresses: value.addresses.map((x, j) => (j === i ? next : x)) })}
            onRemove={() => set({ addresses: value.addresses.filter((_, j) => j !== i) })}
          />
        ))}
        <button type="button" className="ds-btn ds-btn-sm" onClick={() => set({ addresses: [...value.addresses, emptyAddress()] })}>
          <Icon name="plus" size={14} /> Add another service address
        </button>
      </div>
      <button type="button" className="ds-btn ds-btn-ghost ds-btn-sm cp-more-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? "Hide more details" : "More details: gate code, tags, other contacts, billing address, notes"}
      </button>
      {open && (
        <>
          <div className="ds-form-grid">
            <label className="ds-field">
              Gate code <small>Optional</small>
              <input value={value.gate_code} onChange={(e) => set({ gate_code: e.target.value })} />
            </label>
            <label className="ds-field wide">
              Access notes for the crew <small>Optional</small>
              <textarea rows={2} placeholder="Dog in the back yard, park on the street, spigot by the garage…" value={value.access_notes} onChange={(e) => set({ access_notes: e.target.value })} />
            </label>
          </div>
          <ProfileExtrasFields value={value} onChange={(v) => onChange({ ...value, ...v })} organizationId={organizationId} sources={sources} part="rest" />
          <label className="ds-field wide cp-first-note">
            Note <small>Private, only your team sees it</small>
            <textarea rows={3} placeholder="Anything the team should know" value={value.note} onChange={(e) => set({ note: e.target.value })} />
          </label>
        </>
      )}
    </div>
  );
}

/** Full rows for customer_profiles from the form. */
const profileRow = (organizationId: string, memberId: string, x: ProfileExtras) => ({
  member_id: memberId,
  organization_id: organizationId,
  company_name: x.company_name.trim() || null,
  lead_source: x.lead_source || null,
  preferred_contact: x.preferred_contact || null,
  tags: x.tags,
  contacts: x.contacts.filter((c) => c.name.trim() || c.phone.trim() || c.email.trim()).map((c) => ({ ...c, name: c.name.trim(), phone: c.phone.trim(), email: c.email.trim().toLowerCase() })),
  billing_same: x.billing_same,
  billing_address_line1: x.billing_same ? null : x.billing_address_line1.trim() || null,
  billing_city: x.billing_same ? null : x.billing_city.trim() || null,
  billing_state: x.billing_same ? null : x.billing_state.trim() || null,
  billing_postal_code: x.billing_same ? null : x.billing_postal_code.trim() || null,
});

async function staffName() {
  const { data } = await db.auth.getUser();
  const u = data?.user;
  return String(u?.user_metadata?.full_name || u?.user_metadata?.name || u?.email || "").trim() || null;
}

/**
 * After a customer or member is created: save the extras, the other
 * addresses and the first note. Returns what didn't save (empty when all did).
 */
export async function saveNewCustomerExtras(organizationId: string, memberId: string, x: NewCustomerExtras): Promise<string> {
  const problems: string[] = [];
  if (hasExtras(x)) {
    const { error } = await db.from("customer_profiles").upsert(profileRow(organizationId, memberId, x), { onConflict: "member_id" });
    if (error) problems.push(missingTable(error.message) ? "lead source and details (database update needed)" : `details (${error.message})`);
  }
  if (x.gate_code.trim() || x.access_notes.trim()) {
    const { data: home } = await db.from("properties").select("id").eq("member_id", memberId).order("created_at").limit(1).maybeSingle();
    if (home?.id) {
      const changes: any = {};
      if (x.gate_code.trim()) changes.gate_code = x.gate_code.trim();
      if (x.access_notes.trim()) changes.access_notes = x.access_notes.trim();
      const { error } = await db.from("properties").update(changes).eq("id", home.id);
      if (error) problems.push(missingTable(error.message) ? "gate code (database update needed)" : `gate code (${error.message})`);
    }
  }
  for (const a of x.addresses.filter((a) => a.address.trim())) {
    const { error } = await db.rpc("care_admin_add_property", {
      p_member_id: memberId,
      p_label: a.label,
      p_address: a.address,
      p_city: a.city,
      p_state: a.state,
      p_postal_code: a.zip,
      p_square_feet: null,
      p_gate_code: a.gate_code,
      p_access_notes: a.access_notes,
      p_make_primary: false,
    });
    if (error) {
      problems.push(missingTable(error.message) ? "other addresses (database update needed)" : `address ${a.address} (${error.message})`);
      if (missingTable(error.message)) break;
    }
  }
  if (x.note.trim()) {
    const { error } = await db.from("customer_notes").insert({ organization_id: organizationId, member_id: memberId, body: x.note.trim(), created_by_name: await staffName() });
    if (error) problems.push(missingTable(error.message) ? "note (database update needed)" : `note (${error.message})`);
  }
  return problems.join(", ");
}

/* ------------------------------------------------------------------ */
/* Profile card (view + edit)                                          */
/* ------------------------------------------------------------------ */

const methodLabel = (v: string) => CONTACT_METHODS.find(([k]) => k === v)?.[1] || "No preference";

export function CustomerDetailsCard({ organizationId, memberId, showToast, onSaved }: { organizationId: string; memberId: string; showToast: (s: string) => void; onSaved?: () => void }) {
  const { sources } = useLeadSources(organizationId);
  const [row, setRow] = useState<any>(undefined),
    [missing, setMissing] = useState(false),
    [editing, setEditing] = useState(false),
    [draft, setDraft] = useState<ProfileExtras>(emptyExtras()),
    [busy, setBusy] = useState(false);
  const load = async () => {
    const { data, error } = await db.from("customer_profiles").select("*").eq("member_id", memberId).maybeSingle();
    setMissing(Boolean(error && missingTable(error.message)));
    setRow(data || null);
  };
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [memberId]);
  if (row === undefined) return null;
  const x = extrasFrom(row);
  const save = async () => {
    setBusy(true);
    const { error } = await db.from("customer_profiles").upsert(profileRow(organizationId, memberId, draft), { onConflict: "member_id" });
    setBusy(false);
    if (error) return showToast(missingTable(error.message) ? NEEDS_SQL : `Not saved: ${error.message}`);
    setEditing(false);
    await load();
    onSaved?.();
    showToast("Customer details saved.");
  };
  return (
    <section className="ds-card cp-card">
      <div className="ds-card-head">
        <h2>Customer details</h2>
        {!editing && !missing && (
          <button
            type="button"
            className="ds-btn ds-btn-sm"
            onClick={() => {
              setDraft(x);
              setEditing(true);
            }}
          >
            Edit
          </button>
        )}
      </div>
      <div className="ds-card-body">
        {missing ? (
          <p className="sales-warn">Lead source, tags, company, other contacts and billing address need a database update. Run {PROFILE_SQL} in Supabase, then refresh.</p>
        ) : editing ? (
          <>
            <LabelList />
            <ProfileExtrasFields value={draft} onChange={setDraft} organizationId={organizationId} sources={sources} />
            <div className="ds-form-actions">
              <button type="button" className="ds-btn" disabled={busy} onClick={() => setEditing(false)}>
                Cancel
              </button>
              <button type="button" className="ds-btn ds-btn-primary" disabled={busy} onClick={save}>
                {busy ? "Saving…" : "Save details"}
              </button>
            </div>
          </>
        ) : (
          <dl className="ds-kv cp-kv">
            <div>
              <dt>Lead source</dt>
              <dd>{x.lead_source || <span className="ds-note">Not set</span>}</dd>
            </div>
            <div>
              <dt>Best way to reach them</dt>
              <dd>{methodLabel(x.preferred_contact)}</dd>
            </div>
            {x.company_name && (
              <div>
                <dt>Company</dt>
                <dd>{x.company_name}</dd>
              </div>
            )}
            <div>
              <dt>Billing address</dt>
              <dd>{x.billing_same ? "Same as service address" : oneLine({ address_line1: x.billing_address_line1, city: x.billing_city, state: x.billing_state, postal_code: x.billing_postal_code })}</dd>
            </div>
            <div className="cp-wide">
              <dt>Tags</dt>
              <dd>{x.tags.length ? <TagChips tags={x.tags} max={20} /> : <span className="ds-note">None</span>}</dd>
            </div>
            <div className="cp-wide">
              <dt>Other contacts</dt>
              <dd>
                {x.contacts.length ? (
                  <ul className="cp-contacts">
                    {x.contacts.map((c, i) => (
                      <li key={i}>
                        <b>{c.name || c.role || "Contact"}</b>
                        {c.role && c.name ? <span className="ds-note"> · {c.role}</span> : null}
                        {c.phone && (
                          <a href={`tel:${c.phone}`} className="cp-contact-link">
                            {c.phone}
                          </a>
                        )}
                        {c.email && (
                          <a href={`mailto:${c.email}`} className="cp-contact-link">
                            {c.email}
                          </a>
                        )}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <span className="ds-note">None</span>
                )}
              </dd>
            </div>
          </dl>
        )}
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Notes                                                               */
/* ------------------------------------------------------------------ */

const when = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

export function CustomerNotesCard({ organizationId, memberId, showToast, onChanged }: { organizationId: string; memberId: string; showToast: (s: string) => void; onChanged?: () => void }) {
  const [notes, setNotes] = useState<any[] | null>(null),
    [missing, setMissing] = useState(false),
    [text, setText] = useState(""),
    [pin, setPin] = useState(false),
    [busy, setBusy] = useState(false),
    [editingId, setEditingId] = useState(""),
    [editText, setEditText] = useState("");
  const load = async () => {
    const { data, error } = await db
      .from("customer_notes")
      .select("*")
      .eq("member_id", memberId)
      .order("pinned", { ascending: false })
      .order("created_at", { ascending: false });
    setMissing(Boolean(error && missingTable(error.message)));
    setNotes(data || []);
  };
  const reload = async () => {
    await load();
    onChanged?.();
  };
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [memberId]);
  if (!notes) return null;
  const add = async () => {
    if (!text.trim()) return;
    setBusy(true);
    const { error } = await db.from("customer_notes").insert({ organization_id: organizationId, member_id: memberId, body: text.trim(), pinned: pin, created_by_name: await staffName() });
    setBusy(false);
    if (error) return showToast(missingTable(error.message) ? NEEDS_SQL : `Note not saved: ${error.message}`);
    setText("");
    setPin(false);
    await reload();
  };
  const update = async (id: string, changes: any) => {
    const { error } = await db.from("customer_notes").update(changes).eq("id", id);
    if (error) return showToast(`Note not saved: ${error.message}`);
    await reload();
  };
  const remove = async (id: string) => {
    if (!window.confirm("Delete this note?")) return;
    const { error } = await db.from("customer_notes").delete().eq("id", id);
    if (error) return showToast(`Note not deleted: ${error.message}`);
    await reload();
  };
  return (
    <section className="ds-card cp-card">
      <div className="ds-card-head">
        <h2>Notes</h2>
        <span className="ds-card-meta">Private. Only your team sees these.</span>
      </div>
      <div className="ds-card-body">
        {missing ? (
          <p className="sales-warn">Notes need a database update. Run {PROFILE_SQL} in Supabase, then refresh.</p>
        ) : (
          <>
            <div className="cp-note-add">
              <textarea rows={2} placeholder="Add a note: likes texts after 5pm, wants the back deck every visit…" value={text} onChange={(e) => setText(e.target.value)} />
              <div className="cp-note-add-row">
                <label className="cp-check">
                  <input type="checkbox" checked={pin} onChange={(e) => setPin(e.target.checked)} /> Pin to the top
                </label>
                <button type="button" className="ds-btn ds-btn-sm ds-btn-primary" disabled={busy || !text.trim()} onClick={add}>
                  {busy ? "Saving…" : "Add note"}
                </button>
              </div>
            </div>
            {notes.length ? (
              <ul className="cp-notes">
                {notes.map((n) => (
                  <li key={n.id} className={n.pinned ? "is-pinned" : ""}>
                    {editingId === n.id ? (
                      <>
                        <textarea rows={3} value={editText} onChange={(e) => setEditText(e.target.value)} />
                        <div className="cp-note-actions">
                          <button type="button" className="ds-btn ds-btn-sm" onClick={() => setEditingId("")}>
                            Cancel
                          </button>
                          <button
                            type="button"
                            className="ds-btn ds-btn-sm ds-btn-primary"
                            disabled={!editText.trim()}
                            onClick={async () => {
                              await update(n.id, { body: editText.trim() });
                              setEditingId("");
                            }}
                          >
                            Save
                          </button>
                        </div>
                      </>
                    ) : (
                      <>
                        {n.pinned && <span className="cp-pin-label">Pinned</span>}
                        <p>{n.body}</p>
                        <div className="cp-note-meta">
                          <small>
                            {when(n.created_at)}
                            {n.created_by_name ? ` · ${n.created_by_name}` : ""}
                          </small>
                          <span className="cp-note-actions">
                            <button type="button" className="ds-link" onClick={() => update(n.id, { pinned: !n.pinned })}>
                              {n.pinned ? "Unpin" : "Pin"}
                            </button>
                            <button
                              type="button"
                              className="ds-link"
                              onClick={() => {
                                setEditingId(n.id);
                                setEditText(n.body);
                              }}
                            >
                              Edit
                            </button>
                            <button type="button" className="ds-link ds-tone-bad" onClick={() => remove(n.id)}>
                              Delete
                            </button>
                          </span>
                        </div>
                      </>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="ds-note">No notes yet.</p>
            )}
          </>
        )}
      </div>
    </section>
  );
}

/** Pinned notes as a banner at the top of a profile. */
export function PinnedNotes({ memberId }: { memberId: string }) {
  const [notes, setNotes] = useState<any[]>([]);
  useEffect(() => {
    db.from("customer_notes")
      .select("id,body")
      .eq("member_id", memberId)
      .eq("pinned", true)
      .order("created_at", { ascending: false })
      .then(({ data }) => setNotes(data || []));
  }, [memberId]);
  if (!notes.length) return null;
  return (
    <div className="cp-pinned" role="note">
      {notes.map((n) => (
        <p key={n.id}>
          <b>Pinned note:</b> {n.body}
        </p>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Service addresses                                                   */
/* ------------------------------------------------------------------ */

type HomeForm = { label: string; address: string; city: string; state: string; zip: string; square_feet: string; gate_code: string; access_notes: string };
const homeForm = (p?: any): HomeForm => ({
  label: p?.label || "",
  address: p?.address_line1 || "",
  city: p?.city || "",
  state: p?.state || "",
  zip: p?.postal_code || "",
  square_feet: p?.square_feet ? Number(p.square_feet).toLocaleString("en-US") : "",
  gate_code: p?.gate_code || "",
  access_notes: p?.access_notes || "",
});
const wholeFeet = (s: string) => {
  const n = Number(String(s).replace(/[^\d.]/g, ""));
  return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
};

function HomeEditor({ value, onChange, onCancel, onSave, busy, isNew }: { value: HomeForm; onChange: (v: HomeForm) => void; onCancel: () => void; onSave: () => void; busy: boolean; isNew: boolean }) {
  const set = (changes: Partial<HomeForm>) => onChange({ ...value, ...changes });
  return (
    <div className="cp-home-edit">
      <div className="ds-form-grid">
        <label className="ds-field">
          Name for this address <small>Optional</small>
          <input list="cp-labels" placeholder="Home, Rental, Lake house…" value={value.label} onChange={(e) => set({ label: e.target.value })} />
        </label>
        <label className="ds-field wide">
          Street address
          <AddressInput value={value.address} onChange={(t) => set({ address: t })} onPick={(a) => set({ address: a.line1, city: a.city || value.city, state: a.state || value.state, zip: a.zip || value.zip })} />
        </label>
        <label className="ds-field">
          City
          <input value={value.city} onChange={(e) => set({ city: e.target.value })} />
        </label>
        <div className="cp-two">
          <label className="ds-field">
            State
            <input value={value.state} onChange={(e) => set({ state: e.target.value })} />
          </label>
          <label className="ds-field">
            ZIP
            <input inputMode="numeric" value={value.zip} onChange={(e) => set({ zip: e.target.value })} />
          </label>
        </div>
        <label className="ds-field">
          Home size (sq ft) <small>Optional</small>
          <input inputMode="numeric" placeholder="e.g. 2,350" value={value.square_feet} onChange={(e) => set({ square_feet: e.target.value })} />
        </label>
        <label className="ds-field">
          Gate code <small>Optional</small>
          <input value={value.gate_code} onChange={(e) => set({ gate_code: e.target.value })} />
        </label>
        <label className="ds-field wide">
          Access notes for the crew <small>Optional</small>
          <textarea rows={2} placeholder="Dog in the back yard, park on the street, spigot by the garage…" value={value.access_notes} onChange={(e) => set({ access_notes: e.target.value })} />
        </label>
      </div>
      <div className="ds-form-actions">
        <button type="button" className="ds-btn" disabled={busy} onClick={onCancel}>
          Cancel
        </button>
        <button type="button" className="ds-btn ds-btn-primary" disabled={busy} onClick={onSave}>
          {busy ? "Saving…" : isNew ? "Add address" : "Save address"}
        </button>
      </div>
    </div>
  );
}

/**
 * Every service address for a customer: add more, name them, set the
 * primary one, gate codes and access notes, and measure any of them.
 */
export function ServiceAddressesCard({ organizationId, memberId, showToast, onChanged }: { organizationId: string; memberId: string; showToast: (s: string) => void; onChanged?: () => void }) {
  const [homes, setHomes] = useState<any[] | null>(null),
    [editing, setEditing] = useState<string>(""), // property id, or "new"
    [form, setForm] = useState<HomeForm>(homeForm()),
    [busy, setBusy] = useState(false),
    [measuring, setMeasuring] = useState<string>("");
  const load = async () => {
    const { data, error } = await db.from("properties").select("*").eq("member_id", memberId).order("created_at");
    if (error) showToast(`Addresses could not be loaded: ${error.message}`);
    const rows = primaryFirst([{ properties: data || [] }])[0].properties || [];
    setHomes(rows);
    setMeasuring((m) => m || (rows.length === 1 ? rows[0].id : ""));
  };
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [memberId]);
  const sqlReady = useMemo(() => (homes || []).every((h) => "gate_code" in h), [homes]);
  if (!homes) return null;
  const done = async (message: string) => {
    setEditing("");
    await load();
    onChanged?.();
    showToast(message);
  };
  const save = async () => {
    if (!form.address.trim() || !form.city.trim()) return showToast("Enter the street address and city.");
    setBusy(true);
    if (editing === "new") {
      const { error } = await db.rpc("care_admin_add_property", {
        p_member_id: memberId,
        p_label: form.label,
        p_address: form.address,
        p_city: form.city,
        p_state: form.state,
        p_postal_code: form.zip,
        p_square_feet: wholeFeet(form.square_feet),
        p_gate_code: form.gate_code,
        p_access_notes: form.access_notes,
        p_make_primary: false,
      });
      setBusy(false);
      if (error) return showToast(missingTable(error.message) ? `Adding more addresses ${NEEDS_SQL.charAt(0).toLowerCase()}${NEEDS_SQL.slice(1)}` : `Address not added: ${error.message}`);
      return done("Address added.");
    }
    const changes: any = {
      address_line1: form.address.trim(),
      city: form.city.trim(),
      state: form.state.trim(),
      postal_code: form.zip.trim(),
      square_feet: wholeFeet(form.square_feet),
      access_notes: form.access_notes.trim() || null,
    };
    // These two columns only exist after the update; leave them out before it.
    if (sqlReady) {
      changes.label = form.label.trim() || null;
      changes.gate_code = form.gate_code.trim() || null;
    }
    const before = homes.find((h) => h.id === editing);
    // A new street means the saved house spot is wrong now.
    if (before && before.address_line1 !== changes.address_line1 && "latitude" in before) {
      changes.latitude = null;
      changes.longitude = null;
    }
    const { error } = await db.from("properties").update(changes).eq("id", editing);
    setBusy(false);
    if (error) return showToast(`Address not saved: ${error.message}`);
    done("Address saved.");
  };
  const makePrimary = async (id: string) => {
    const { error } = await db.rpc("care_admin_set_primary_property", { p_property_id: id });
    if (error) return showToast(missingTable(error.message) ? NEEDS_SQL : `Not changed: ${error.message}`);
    done("Primary address changed. New plans, estimates and jobs use it first.");
  };
  const remove = async (h: any) => {
    if (!window.confirm(`Remove ${oneLine(h)} from this customer?`)) return;
    const { error } = await db.rpc("care_admin_remove_property", { p_property_id: h.id });
    if (error) return showToast(missingTable(error.message) ? NEEDS_SQL : error.message);
    done("Address removed.");
  };
  return (
    <section className="ds-card cp-card">
      <LabelList />
      <div className="ds-card-head">
        <h2>Service addresses</h2>
        {editing === "" && (
          <button
            type="button"
            className="ds-btn ds-btn-sm"
            onClick={() => {
              setForm(homeForm());
              setEditing("new");
            }}
          >
            <Icon name="plus" size={14} /> Add address
          </button>
        )}
      </div>
      <div className="ds-card-body">
        {!sqlReady && homes.length > 0 && <p className="sales-warn">More than one address, address names and gate codes need a database update. Run {PROFILE_SQL} in Supabase, then refresh.</p>}
        {editing === "new" && <HomeEditor value={form} onChange={setForm} onCancel={() => setEditing("")} onSave={save} busy={busy} isNew />}
        {homes.length === 0 && editing !== "new" && <p className="ds-note">No address yet.</p>}
        <ul className="cp-homes">
          {homes.map((h) => (
            <li key={h.id} className={h.is_primary ? "is-primary" : ""}>
              {editing === h.id ? (
                <HomeEditor value={form} onChange={setForm} onCancel={() => setEditing("")} onSave={save} busy={busy} isNew={false} />
              ) : (
                <>
                  <div className="cp-home-head">
                    <span className="cp-home-icon" aria-hidden="true">
                      <Icon name="home" size={16} />
                    </span>
                    <div className="cp-home-main">
                      <b>
                        {homeLabel(h)}
                        {h.is_primary && homes.length > 1 && <span className="cp-primary">Primary</span>}
                      </b>
                      <span>{oneLine(h) || "No street saved"}</span>
                      <small className="ds-note">
                        {[h.square_feet ? `${Number(h.square_feet).toLocaleString("en-US")} sq ft` : "", h.gate_code ? `Gate code ${h.gate_code}` : ""].filter(Boolean).join(" · ")}
                      </small>
                      {h.access_notes && <small className="cp-access">{h.access_notes}</small>}
                    </div>
                  </div>
                  <div className="cp-home-actions">
                    <button
                      type="button"
                      className="ds-btn ds-btn-sm"
                      onClick={() => {
                        setForm(homeForm(h));
                        setEditing(h.id);
                      }}
                    >
                      Edit
                    </button>
                    <button type="button" className="ds-btn ds-btn-sm" aria-expanded={measuring === h.id} onClick={() => setMeasuring(measuring === h.id ? "" : h.id)}>
                      {measuring === h.id ? "Hide house" : "House and measurements"}
                    </button>
                    {!h.is_primary && (
                      <>
                        <button type="button" className="ds-btn ds-btn-sm ds-btn-ghost" onClick={() => makePrimary(h.id)}>
                          Make primary
                        </button>
                        <button type="button" className="ds-btn ds-btn-sm ds-btn-ghost ds-tone-bad" onClick={() => remove(h)}>
                          Remove
                        </button>
                      </>
                    )}
                  </div>
                  {measuring === h.id && (
                    <div className="cp-home-measure">
                      <HouseMeasureCard organizationId={organizationId} propertyId={h.id} showToast={showToast} />
                    </div>
                  )}
                </>
              )}
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
