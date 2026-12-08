"use client";
import "./admin-workspace.css";
import "./admin-complete.css";
import "./rewards-polish.css";
import { useEffect, useMemo, useState } from "react";
import { supabase as db } from "./supabase";
import LocalDateTimeInput from "./local-date-time-input";
import RewardsAdmin from "./rewards-admin";
import MemberPhotoAdmin from "./member-photo-admin";
import "./photo-sections.css";
import { pickPhotoVisit } from "./plan-helpers";
const SERVICES = [
  "House washing",
  "Inside gutter cleaning",
  "Gutter brightening",
  "Re-apply protective coating",
  "Exterior floor wash",
  "Guaranteed weed removal",
  "Garbage can cleaning",
  "Roof softwash",
  "Roof preservation",
  "Screened-in porch / decks",
  "Walls and/or fence cleaning",
  "Outdoor upholstery cleaning",
];
const QUARTERS = [
  "Initial Visit",
  "Second Visit",
  "Third Visit",
  "Fourth Visit",
];
type Props = {
  showToast: (s: string) => void;
  navigate?: (section: string) => void;
  organizationId: string;
  portalSlug?: string;
  programName?: string;
  companyName?: string;
};

export default function AdminWorkspace({
  showToast,
  navigate,
  organizationId,
  portalSlug,
  programName = "Service Plan",
  companyName = "Company",
}: Props) {
  const draftKey = `rewash:add-member:${portalSlug || "default"}`;
  const defaultForm = {
    first_name: "",
    last_name: "",
    email: "",
    phone: "",
    address: "",
    city: "Dacula",
    state: "Georgia",
    zip: "30019",
  };
  const savedDraft = () => {
    if (typeof window === "undefined") return null;
    try {
      return JSON.parse(sessionStorage.getItem(draftKey) || "null");
    } catch {
      return null;
    }
  };
  const initialDraft = savedDraft();
  const [members, setMembers] = useState<any[]>([]),
    [selected, setSelected] = useState<any>(null),
    [adding, setAdding] = useState(Boolean(initialDraft?.open)),
    [loading, setLoading] = useState(true),
    [search, setSearch] = useState(""),
    [filter, setFilter] = useState("all"),
    [templateRewards, setTemplateRewards] = useState<string[]>([]),
    [queue, setQueue] = useState({ touchups: 0, visits: 0, messages: 0 });
  const [form, setForm] = useState(initialDraft?.form || defaultForm);
  const load = async () => {
    setLoading(true);
    const [
      { data, error },
      { count: t },
      { count: v },
      { count: msg },
      template,
    ] = await Promise.all([
      db
        .from("members")
        .select("*,properties(*),memberships(*)")
        .eq("organization_id", organizationId)
        .order("created_at", { ascending: false }),
      db
        .from("touchup_requests")
        .select("id,members!inner(organization_id)", {
          count: "exact",
          head: true,
        })
        .eq("members.organization_id", organizationId)
        .neq("status", "completed"),
      db
        .from("visits")
        .select("id,members!inner(organization_id)", {
          count: "exact",
          head: true,
        })
        .eq("members.organization_id", organizationId)
        .in("status", ["scheduled", "confirmed"]),
      db
        .from("messages")
        .select("id,members!inner(organization_id)", {
          count: "exact",
          head: true,
        })
        .eq("members.organization_id", organizationId)
        .eq("sender_type", "member")
        .is("read_at", null),
      db
        .from("organization_templates")
        .select("rewards")
        .eq("organization_id", organizationId)
        .maybeSingle(),
    ]);
    if (error) {
      setMembers([]);
      showToast(`Members could not be loaded: ${error.message}`);
    } else setMembers(data || []);
    setQueue({ touchups: t || 0, visits: v || 0, messages: msg || 0 });
    setTemplateRewards(
      Array.isArray(template.data?.rewards) ? template.data.rewards : [],
    );
    setLoading(false);
    if (selected) {
      const fresh = (data || []).find((m: any) => m.id === selected.id);
      if (fresh) setSelected(fresh);
    }
  };
  useEffect(() => {
    void load();
  }, [organizationId]);
  useEffect(() => {
    if (adding)
      sessionStorage.setItem(draftKey, JSON.stringify({ open: true, form }));
    else sessionStorage.removeItem(draftKey);
  }, [adding, form, draftKey]);
  const visible = useMemo(
    () =>
      members.filter(
        (m) =>
          (filter === "all" || m.status === filter) &&
          `${m.first_name} ${m.last_name} ${m.email} ${m.properties?.[0]?.address_line1 || ""}`
            .toLowerCase()
            .includes(search.toLowerCase()),
      ),
    [members, search, filter],
  );
  const createMember = async (e: React.FormEvent) => {
    e.preventDefault();
    const email = form.email.trim().toLowerCase(),
      { data, error } = await db.rpc("care_admin_create_member", {
        p_email: email,
        p_first_name: form.first_name,
        p_last_name: form.last_name,
        p_phone: form.phone,
        p_address: form.address,
        p_city: form.city,
        p_state: form.state,
        p_postal_code: form.zip,
      });
    if (error || !data)
      return showToast(
        error?.message?.toLowerCase().includes("unique")
          ? `That email already has a ${programName} profile.`
          : `Member could not be created${error?.message ? `: ${error.message}` : "."}`,
      );
    sessionStorage.removeItem(draftKey);
    setAdding(false);
    setForm(defaultForm);
    await load();
    sessionStorage.setItem("rewash:new-agreement-member", String(data));
    showToast(
      "Member created. No email was sent. Create and send the agreement next.",
    );
    navigate?.("Agreements");
  };
  if (selected)
    return (
      <MemberWorkspace
        member={selected}
        navigate={navigate}
        back={() => setSelected(null)}
        showToast={showToast}
        reload={load}
        onMemberUpdated={(changes: any) => {
          setSelected((current: any) =>
            current ? { ...current, ...changes } : current,
          );
          setMembers((current) =>
            current.map((item) =>
              item.id === selected.id ? { ...item, ...changes } : item,
            ),
          );
        }}
        programName={programName}
        companyName={companyName}
        portalSlug={portalSlug}
        templateRewards={templateRewards}
      />
    );
  return (
    <section className="admin-page">
      <div className="page-title-row">
        <div>
          <p className="eyebrow">{companyName.toUpperCase()} OPERATIONS</p>
          <h1>{programName} Admin</h1>
          <p>Everything that needs attention, in one place.</p>
        </div>
        <button className="primary" onClick={() => setAdding(true)}>
          + Add member
        </button>
      </div>
      <div className="admin-stats">
        <article>
          <small>{programName.toUpperCase()} MEMBERS</small>
          <b>{members.length}</b>
          <span>
            {members.filter((m) => m.status === "active").length} active
          </span>
        </article>
        <article>
          <small>OPEN TOUCH-UPS</small>
          <b>{queue.touchups}</b>
          <span>Need attention</span>
        </article>
        <article>
          <small>UPCOMING VISITS</small>
          <b>{queue.visits}</b>
          <span>Scheduled or confirmed</span>
        </article>
        <article>
          <small>UNREAD MESSAGES</small>
          <b>{queue.messages}</b>
          <span>From members</span>
        </article>
      </div>
      {adding && (
        <form className="admin-member-form" onSubmit={createMember}>
          <p className="eyebrow">NEW {programName.toUpperCase()} MEMBER</p>
          <h2>Create member and property</h2>
          <div className="admin-form-grid">
            {(
              [
                ["first_name", "First name"],
                ["last_name", "Last name"],
                ["email", "Email address"],
                ["phone", "Phone"],
                ["address", "Property address"],
                ["city", "City"],
                ["state", "State"],
                ["zip", "ZIP"],
              ] as const
            ).map(([k, p]) => (
              <input
                key={k}
                required={k !== "phone"}
                className={k === "address" ? "wide" : ""}
                type={k === "email" ? "email" : "text"}
                placeholder={p}
                value={form[k]}
                onChange={(e) => setForm({ ...form, [k]: e.target.value })}
              />
            ))}
          </div>
          <div>
            <button
              type="button"
              onClick={() => {
                setAdding(false);
                setForm(defaultForm);
                sessionStorage.removeItem(draftKey);
              }}
            >
              Cancel
            </button>
            <button className="primary">Create member</button>
          </div>
        </form>
      )}
      <article className="admin-table admin-member-list">
        <div className="admin-section-head">
          <div>
            <p className="eyebrow">MEMBER DIRECTORY</p>
            <h2>{programName} households</h2>
          </div>
          <span>{visible.length} shown</span>
        </div>
        <div className="admin-directory-tools">
          <input
            placeholder="Search name, email, or address…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <select value={filter} onChange={(e) => setFilter(e.target.value)}>
            <option value="all">All statuses</option>
            {["active", "invited", "paused", "cancelled"].map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
        </div>
        {loading ? (
          <p>Loading members…</p>
        ) : visible.length ? (
          visible.map((m) => (
            <div className="admin-row" key={m.id}>
              <div className="avatar">
                {m.first_name[0]}
                {m.last_name[0]}
              </div>
              <span>
                <b>
                  {m.first_name} {m.last_name}
                </b>
                <small>
                  {m.email} ·{" "}
                  {m.properties?.[0]?.address_line1 || "Property pending"} · #
                  {m.member_number}
                </small>
              </span>
              <em>{m.status}</em>
              <button onClick={() => setSelected(m)}>Manage →</button>
            </div>
          ))
        ) : (
          <div className="admin-empty">No members match this search.</div>
        )}
      </article>
    </section>
  );
}

function MemberWorkspace({
  member,
  back,
  showToast,
  reload,
  onMemberUpdated,
  programName = "Service Plan",
  companyName = "Company",
  portalSlug,
  templateRewards = [],
  navigate = () => {},
}: any) {
  const [tab, setTab] = useState("Overview"),
    [visits, setVisits] = useState<any[]>([]),
    [touchups, setTouchups] = useState<any[]>([]),
    [messages, setMessages] = useState<any[]>([]),
    [referrals, setReferrals] = useState<any[]>([]),
    [memberAgreements, setMemberAgreements] = useState<any[]>([]),
    [photos, setPhotos] = useState<any[]>([]),
    [healthItems, setHealthItems] = useState<any[]>([]),
    [note, setNote] = useState(""),
    [uploading, setUploading] = useState(false),
    [editing, setEditing] = useState(false),
    [deleting, setDeleting] = useState(false),
    [sendingInvite, setSendingInvite] = useState(false),
    [recordingReferral, setRecordingReferral] = useState(false),
    [referralForm, setReferralForm] = useState({ name: "", email: "" });
  const property = member.properties?.[0],
    membership = member.memberships?.[0];
  const [profile, setProfile] = useState({
    first_name: member.first_name,
    last_name: member.last_name,
    email: member.email,
    phone: member.phone || "",
    birth_month: member.birth_month || "",
    status: member.status,
    address: property?.address_line1 || "",
    city: property?.city || "",
    state: property?.state || "",
    zip: property?.postal_code || "",
    square_feet: property?.square_feet ? String(property.square_feet) : "",
    health: property?.home_health || "",
    access: property?.access_notes || "",
  });
  useEffect(() => {
    setProfile((current: any) => ({
      ...current,
      email: member.email,
      first_name: member.first_name,
      last_name: member.last_name,
      phone: member.phone || "",
      birth_month: member.birth_month || "",
      status: member.status,
    }));
  }, [
    member.email,
    member.first_name,
    member.last_name,
    member.phone,
    member.birth_month,
    member.status,
  ]);
  const load = async () => {
    const [v, t, m, r, p, h, ag] = await Promise.all([
      db
        .from("visits")
        .select("*,visit_services!visit_services_visit_id_fkey(*)")
        .eq("member_id", member.id)
        .order("quarter"),
      db
        .from("touchup_requests")
        .select("*")
        .eq("member_id", member.id)
        .order("created_at", { ascending: false }),
      db
        .from("messages")
        .select("*")
        .eq("member_id", member.id)
        .order("created_at"),
      db
        .from("referrals")
        .select("*")
        .eq("member_id", member.id)
        .order("created_at", { ascending: false }),
      db
        .from("photos")
        .select("*")
        .eq("member_id", member.id)
        .order("created_at", { ascending: false }),
      db
        .from("home_health_items")
        .select("*")
        .eq("property_id", property?.id || "")
        .order("sort_order"),
      db
        .from("service_agreements")
        .select(
          "id,title,status,recurring_amount,billing_frequency,starts_on,sent_at,viewed_at,accepted_at,accepted_by_name,public_token_expires_at",
        )
        .eq("member_id", member.id)
        .order("created_at", { ascending: false }),
    ]);
    setMemberAgreements(ag.data || []);
    setVisits(v.data || []);
    setTouchups(t.data || []);
    setMessages(m.data || []);
    setReferrals(r.data || []);
    setPhotos(p.data || []);
    setHealthItems(h.data || []);
    if (
      (m.data || []).some((x: any) => x.sender_type === "member" && !x.read_at)
    )
      await db
        .from("messages")
        .update({ read_at: new Date().toISOString() })
        .eq("member_id", member.id)
        .eq("sender_type", "member")
        .is("read_at", null);
  };
  useEffect(() => {
    void load();
    const refresh = () => void load(),
      channel = db
        .channel(`admin-member-services-${member.id}`)
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "visit_services" },
          refresh,
        )
        .on(
          "postgres_changes",
          {
            event: "*",
            schema: "public",
            table: "visits",
            filter: `member_id=eq.${member.id}`,
          },
          refresh,
        )
        .subscribe();
    window.addEventListener("focus", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      void db.removeChannel(channel);
    };
  }, [member.id]);
  const saveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!property)
      return showToast(
        "This member needs a property before the profile can be updated.",
      );
    const email = profile.email.trim().toLowerCase(),
      emailChanged = email !== member.email.toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
      return showToast("Enter a valid member email address.");
    const squareFeet = profile.square_feet ? Number(profile.square_feet) : null;
    if (
      squareFeet !== null &&
      (!Number.isInteger(squareFeet) || squareFeet < 1)
    )
      return showToast(
        "Square footage must be a whole number greater than zero.",
      );
    if (emailChanged) {
      const { data, error } = await db.functions.invoke("update-member-email", {
        body: { member_id: member.id, email },
      });
      if (error || data?.error)
        return showToast(
          `Email could not be updated: ${data?.error || error?.message || "Please try again."}`,
        );
      setProfile((current: any) => ({ ...current, email }));
      onMemberUpdated?.({ email });
    }
    const results = await Promise.all([
      db
        .from("members")
        .update({
          first_name: profile.first_name,
          last_name: profile.last_name,
          phone: profile.phone || null,
          birth_month: profile.birth_month ? Number(profile.birth_month) : null,
          status: profile.status,
          updated_at: new Date().toISOString(),
        })
        .eq("id", member.id),
      db
        .from("properties")
        .update({
          address_line1: profile.address,
          city: profile.city,
          state: profile.state,
          postal_code: profile.zip,
          square_feet: squareFeet,
          access_notes: profile.access || null,
        })
        .eq("id", property.id),
      membership
        ? db
            .from("memberships")
            .update({
              status: ["active", "invited"].includes(profile.status)
                ? "active"
                : profile.status === "paused"
                  ? "paused"
                  : "cancelled",
            })
            .eq("id", membership.id)
        : Promise.resolve({ error: null }),
    ]);
    const error = results.find((x: any) => x?.error)?.error;
    if (error)
      return showToast(`Member profile could not be updated: ${error.message}`);
    await reload();
    setEditing(false);
    showToast(
      emailChanged
        ? "Member profile and sign-in email updated."
        : "Member profile updated.",
    );
  };
  const addVisit = async (q: number) => {
    if (!property) return;
    const { data: v } = await db
      .from("visits")
      .insert({
        member_id: member.id,
        property_id: property.id,
        quarter: q,
        title: QUARTERS[q - 1],
        status: "unscheduled",
      })
      .select()
      .single();
    if (v) {
      const selected =
        q === 1
          ? [0, 1, 2, 3, 4, 5, 6]
          : q === 2
            ? [4, 5, 6, 9, 10, 11]
            : q === 3
              ? [0, 1, 2, 3, 4, 5, 6]
              : [4, 5, 6, 7, 8];
      await db.from("visit_services").insert(
        selected.map((i, n) => ({
          visit_id: v.id,
          service_name: SERVICES[i],
          sort_order: n,
        })),
      );
    }
    showToast(`Q${q} visit created.`);
    void load();
  };
  const updateVisit = async (id: string, changes: any) => {
    const { error } = await db
      .from("visits")
      .update({
        ...changes,
        completed_at:
          changes.status === "completed" ? new Date().toISOString() : undefined,
      })
      .eq("id", id);
    if (error) return showToast(`Visit could not be updated: ${error.message}`);
    showToast("Visit updated.");
    void load();
  };
  const toggleService = async (id: string, value: boolean) => {
    await db.from("visit_services").update({ completed: !value }).eq("id", id);
    void load();
  };
  const setTouchup = async (id: string, status: string) => {
    const { error } = await db
      .from("touchup_requests")
      .update({
        status,
        completed_at: status === "completed" ? new Date().toISOString() : null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", id);
    if (error)
      return showToast(`Touch-up could not be updated: ${error.message}`);
    showToast("Touch-up updated.");
    void load();
  };
  const send = async () => {
    if (!note.trim()) return;
    const body = note.trim(),
      { error } = await db
        .from("messages")
        .insert({
          member_id: member.id,
          organization_id: member.organization_id,
          sender_type: "staff",
          body,
        });
    if (error) return showToast("Message could not be sent.");
    const { error: noticeError } = await db.from("notifications").insert({
      member_id: member.id,
      title: `New message from your ${programName} team`,
      body,
      kind: "message",
      target_type: "message",
    });
    setNote("");
    showToast(
      noticeError
        ? "Message sent, but its notification could not be created."
        : "Message and portal notification sent.",
    );
    void load();
  };
  const verifyReferral = async (referralId: string) => {
    const { data, error } = await db.rpc("care_verify_referral", {
      p_referral_id: referralId,
    });
    if (error) {
      showToast(`Referral could not be verified: ${error.message}`);
      return false;
    }
    showToast(
      data?.verified
        ? "Referral verified and one free month added."
        : "This referral was already verified.",
    );
    await load();
    await reload();
    return true;
  };
  const addReferral = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = referralForm.name.trim(),
      email = referralForm.email.trim().toLowerCase();
    if (!name) return;
    if (
      email &&
      referrals.some(
        (r: any) => String(r.referred_email || "").toLowerCase() === email,
      )
    )
      return showToast("This member already referred that email.");
    setRecordingReferral(true);
    const { data, error } = await db
      .from("referrals")
      .insert({
        member_id: member.id,
        referred_name: name,
        referred_email: email || null,
        status: "pending",
        reward_months: 1,
        source: "admin",
      })
      .select("id")
      .single();
    if (error || !data) {
      setRecordingReferral(false);
      showToast(
        `Referral could not be recorded: ${error?.message || "Unknown error"}`,
      );
      return;
    }
    const verified = await verifyReferral(data.id);
    setRecordingReferral(false);
    if (verified) setReferralForm({ name: "", email: "" });
  };
  const upload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !property) return;
    setUploading(true);
    const visit = pickPhotoVisit(visits),
      path = `${member.id}/${Date.now()}-${file.name.replace(/[^a-zA-Z0-9._-]/g, "-")}`;
    const { error } = await db.storage.from("care-photos").upload(path, file);
    if (!error)
      await db.from("photos").insert({
        member_id: member.id,
        property_id: property.id,
        visit_id: visit?.id || null,
        storage_path: path,
        caption: file.name,
        category: "service",
        stage: "other",
      });
    setUploading(false);
    showToast(
      error
        ? "Photo upload failed."
        : "Photo added to the member’s service record.",
    );
    void load();
  };
  const removePhoto = async (p: any) => {
    if (!window.confirm("Remove this photo from the member record?")) return;
    await db.storage.from("care-photos").remove([p.storage_path]);
    await db.from("photos").delete().eq("id", p.id);
    showToast("Photo removed.");
    void load();
  };
  const deleteMember = async () => {
    const fullName = `${member.first_name} ${member.last_name}`;
    if (
      !window.confirm(
        `Permanently delete ${fullName}?\n\nThis removes their property, visits, checklists, touch-ups, messages, rewards, notifications, Home Health records, and photo records. This cannot be undone.`,
      )
    )
      return;
    setDeleting(true);
    const paths = photos.map((p: any) => p.storage_path).filter(Boolean);
    // Delete the member record first. Photo files are only removed once the
    // delete has succeeded, so a failed delete never leaves a member without photos.
    const { data, error } = await db
      .from("members")
      .delete()
      .eq("id", member.id)
      .select("id");
    if (error || !data?.length) {
      setDeleting(false);
      showToast(
        error?.message ||
          "Member could not be deleted. Please sign in again and retry.",
      );
      return;
    }
    const { error: storageError } = paths.length
      ? await db.storage.from("care-photos").remove(paths)
      : { error: null };
    setDeleting(false);
    if (storageError)
      console.warn("Member deleted, but some photo files remain", storageError);
    await reload();
    back();
    showToast(`${fullName} and their records were deleted.`);
  };
  const resendInvite = async () => {
    setSendingInvite(true);
    const { data, error } = await db.functions.invoke("send-password-setup", {
      body: { member_id: member.id, origin: window.location.origin },
    });
    setSendingInvite(false);
    if (error || data?.error)
      return showToast(
        `Password setup email could not be sent: ${data?.error || error?.message || "Unknown error"}`,
      );
    showToast(`Password setup sent by email${data?.sms?.sent ? " and text" : ""} to ${member.email}.`);
  };
  return (
    <section className="admin-page member-workspace">
      <button className="back-link" onClick={back}>
        ← All members
      </button>
      <div className="member-admin-hero">
        <div className="avatar">
          {member.first_name[0]}
          {member.last_name[0]}
        </div>
        <div>
          <span>MEMBER #{member.member_number}</span>
          <h1>
            {member.first_name} {member.last_name}
          </h1>
          <p>
            {property?.address_line1}, {property?.city}, {property?.state}
          </p>
        </div>
        <em>{member.status}</em>
      </div>
      <div className="admin-tabs">
        {[
          "Overview",
          "Visits",
          "Touch-Ups",
          "Photos",
          "Agreements",
          "Health",
          "Messages",
          "Rewards",
        ].map((x) => (
          <button
            className={tab === x ? "active" : ""}
            key={x}
            onClick={() => setTab(x)}
          >
            {x}
          </button>
        ))}
      </div>
      {tab === "Overview" &&
        (editing ? (
          <form
            className="workspace-card admin-profile-edit"
            onSubmit={saveProfile}
          >
            <div className="workspace-heading">
              <div>
                <p className="eyebrow">EDIT MEMBER</p>
                <h2>Profile, property & access</h2>
              </div>
            </div>
            <div className="admin-form-grid">
              {(
                [
                  ["first_name", "First name"],
                  ["last_name", "Last name"],
                  ["email", "Email address"],
                  ["phone", "Phone"],
                  ["address", "Property address"],
                  ["city", "City"],
                  ["state", "State"],
                  ["zip", "ZIP"],
                  ["square_feet", "Square footage"],
                  ["health", "Home health (0–100)"],
                ] as const
              ).map(([k, p]) => (
                <label key={k}>
                  {p}
                  <input
                    type={
                      k === "square_feet"
                        ? "number"
                        : k === "email"
                          ? "email"
                          : "text"
                    }
                    min={k === "square_feet" ? 1 : undefined}
                    step={k === "square_feet" ? 1 : undefined}
                    value={profile[k]}
                    onChange={(e) =>
                      setProfile({ ...profile, [k]: e.target.value })
                    }
                  />
                </label>
              ))}
              <label>
                Status
                <select
                  value={profile.status}
                  onChange={(e) =>
                    setProfile({ ...profile, status: e.target.value })
                  }
                >
                  {["active", "invited", "paused", "cancelled"].map((x) => (
                    <option key={x}>{x}</option>
                  ))}
                </select>
              </label>
              <label className="wide">
                Property access notes
                <textarea
                  rows={3}
                  value={profile.access}
                  onChange={(e) =>
                    setProfile({ ...profile, access: e.target.value })
                  }
                />
              </label>
            </div>
            <div className="form-actions">
              <button type="button" onClick={() => setEditing(false)}>
                Cancel
              </button>
              <button className="primary">Save changes</button>
            </div>
          </form>
        ) : (
          <>
            <div className="workspace-grid">
              <article className="workspace-card">
                <p className="eyebrow">MEMBER PROFILE</p>
                <div className="workspace-heading">
                  <h2>Contact & plan</h2>
                  <div className="member-profile-actions">
                    <button
                      type="button"
                      disabled={sendingInvite || member.status !== "active"}
                      title={
                        member.status !== "active"
                          ? "Available after the agreement is accepted"
                          : undefined
                      }
                      onClick={resendInvite}
                    >
                      {sendingInvite ? "Sending…" : "Send password setup"}
                    </button>
                    <button type="button" onClick={() => setEditing(true)}>
                      Edit
                    </button>
                  </div>
                </div>
                <dl>
                  <div>
                    <dt>Email</dt>
                    <dd>{member.email}</dd>
                  </div>
                  <div>
                    <dt>Phone</dt>
                    <dd>{member.phone || "Not provided"}</dd>
                  </div>
                  <div>
                    <dt>Plan</dt>
                    <dd>{membership?.plan_name || "Service plan"}</dd>
                  </div>
                  <div>
                    <dt>Member since</dt>
                    <dd>{membership?.started_on || "—"}</dd>
                  </div>
                </dl>
              </article>
              <article className="workspace-card">
                <p className="eyebrow">PROPERTY</p>
                <h2>{property?.address_line1}</h2>
                <p>
                  {property?.city}, {property?.state} {property?.postal_code}
                </p>
                <p>
                  <b>Square footage:</b>{" "}
                  {property?.square_feet
                    ? `${Number(property.square_feet).toLocaleString()} sq. ft.`
                    : "Not recorded"}
                </p>
                <div className="admin-health">
                  <b>{property?.home_health || "—"}</b>
                  <span>HOME HEALTH</span>
                </div>
                <p>
                  <b>Access:</b> {property?.access_notes || "No access notes"}
                </p>
              </article>
            </div>
            <article className="workspace-card member-danger-zone">
              <div>
                <p className="eyebrow">MEMBER LIFECYCLE</p>
                <h2>Delete member</h2>
                <p>
                  Permanently remove this member and every Member record connected
                  to their property.
                </p>
              </div>
              <button type="button" disabled={deleting} onClick={deleteMember}>
                {deleting ? "Deleting…" : "Delete member"}
              </button>
            </article>
          </>
        ))}
      {tab === "Visits" && (
        <article className="workspace-card">
          <p className="eyebrow">QUARTERLY SERVICE PLAN</p>
          <h2>Visits, schedules & checklists</h2>
          {[1, 2, 3, 4].map((q) => {
            const v = visits.find((x) => x.quarter === q);
            return (
              <div className="admin-visit" key={q}>
                <div>
                  <b>Q{q}</b>
                  <span>{v?.title || QUARTERS[q - 1]}</span>
                </div>
                {!v ? (
                  <button onClick={() => addVisit(q)}>Create visit</button>
                ) : (
                  <>
                    <div className="visit-admin-fields">
                      <label>
                        Date & time
                        <LocalDateTimeInput
                          value={v.scheduled_start}
                          onChange={(value) =>
                            updateVisit(v.id, { scheduled_start: value })
                          }
                        />
                      </label>
                      <label>
                        Technician
                        <input
                          value={v.technician_name || ""}
                          onChange={(e) =>
                            setVisits((xs) =>
                              xs.map((x) =>
                                x.id === v.id
                                  ? { ...x, technician_name: e.target.value }
                                  : x,
                              ),
                            )
                          }
                          onBlur={(e) =>
                            updateVisit(v.id, {
                              technician_name: e.target.value || null,
                            })
                          }
                        />
                      </label>
                      <label>
                        Status
                        <select
                          value={v.status}
                          onChange={(e) =>
                            updateVisit(v.id, { status: e.target.value })
                          }
                        >
                          {[
                            "unscheduled",
                            "scheduled",
                            "confirmed",
                            "on_the_way",
                            "in_progress",
                            "completed",
                            "cancelled",
                          ].map((s) => (
                            <option key={s}>{s}</option>
                          ))}
                        </select>
                      </label>
                    </div>
                    <div className="admin-checklist">
                      {v.visit_services?.map((s: any) => (
                        <label key={s.id}>
                          <input
                            type="checkbox"
                            checked={s.completed}
                            onChange={() => toggleService(s.id, s.completed)}
                          />
                          {s.service_name}
                        </label>
                      ))}
                    </div>
                  </>
                )}
              </div>
            );
          })}
        </article>
      )}
      {tab === "Agreements" && (
        <article className="workspace-card">
          <p className="eyebrow">SERVICE AGREEMENTS</p>
          <h2>Agreements</h2>
          {memberAgreements.length ? (
            memberAgreements.map((a) => (
              <div className="workspace-row" key={a.id}>
                <span>
                  <b>{a.title}</b>
                  <small>
                    {a.recurring_amount != null
                      ? `$${Number(a.recurring_amount).toFixed(2)} ${a.billing_frequency || "monthly"}`
                      : "No price set"}
                    {a.starts_on ? ` · starts ${a.starts_on}` : ""}
                    {a.accepted_at
                      ? ` · accepted ${new Date(a.accepted_at).toLocaleDateString()}${a.accepted_by_name ? ` by ${a.accepted_by_name}` : ""}`
                      : a.viewed_at
                        ? ` · viewed ${new Date(a.viewed_at).toLocaleDateString()}`
                        : a.sent_at
                          ? ` · sent ${new Date(a.sent_at).toLocaleDateString()}`
                          : ""}
                  </small>
                </span>
                <em>
                  {["sent", "viewed"].includes(a.status) &&
                  a.public_token_expires_at &&
                  new Date(a.public_token_expires_at) < new Date()
                    ? "expired"
                    : a.status}
                </em>
              </div>
            ))
          ) : (
            <p>No agreements yet.</p>
          )}
          <button className="primary" onClick={() => navigate("Agreements")}>
            Open Agreements →
          </button>
        </article>
      )}
      {tab === "Health" && (
        <article className="workspace-card">
          <p className="eyebrow">HOME HEALTH</p>
          <h2>
            Overall score {property?.home_health ?? "not assessed"}
            {property?.home_health != null ? " / 100" : ""}
          </h2>
          {property?.health_summary && <p>{property.health_summary}</p>}
          {healthItems.length ? (
            healthItems.map((item: any) => (
              <div className="workspace-row" key={item.id || item.label}>
                <span>
                  <b>{item.label}</b>
                  <small>{item.note || "No note"}</small>
                </span>
                <em>{item.score}</em>
              </div>
            ))
          ) : (
            <p>No area scores recorded yet.</p>
          )}
          {property?.watch_title && (
            <div className="workspace-row">
              <span>
                <b>Watch: {property.watch_title}</b>
                <small>{property.watch_note}</small>
              </span>
            </div>
          )}
          <button className="primary" onClick={() => navigate("Home Health")}>
            Edit in Home Health →
          </button>
        </article>
      )}
      {tab === "Touch-Ups" && (
        <article className="workspace-card">
          <p className="eyebrow">PRIORITY REQUESTS</p>
          <h2>Touch-up queue</h2>
          {touchups.length ? (
            touchups.map((t) => (
              <div className="workspace-row" key={t.id}>
                <span>
                  <b>{t.issue_type}</b>
                  <small>
                    {t.description} · {t.preferred_day || "Any day"}{" "}
                    {t.preferred_time || ""}
                  </small>
                </span>
                <em>{t.status}</em>
                <select
                  value={t.status}
                  onChange={(e) => setTouchup(t.id, e.target.value)}
                >
                  {[
                    "received",
                    "reviewing",
                    "approved",
                    "scheduled",
                    "completed",
                    "declined",
                  ].map((s) => (
                    <option key={s}>{s}</option>
                  ))}
                </select>
              </div>
            ))
          ) : (
            <p>No touch-up requests.</p>
          )}
        </article>
      )}
      {tab === "Photos" && (
        <MemberPhotoAdmin
          member={member}
          property={property}
          visits={visits}
          touchups={touchups}
          photos={photos}
          reload={load}
          showToast={showToast}
        />
      )}
      {tab === "Messages" && (
        <div className="workspace-grid">
          <article className="workspace-card admin-thread">
            <p className="eyebrow">CONCIERGE</p>
            <h2>Conversation</h2>
            {messages.length ? (
              messages.map((m) => (
                <div
                  className={
                    m.sender_type === "staff"
                      ? "staff-bubble"
                      : "customer-bubble"
                  }
                  key={m.id}
                >
                  {m.body}
                  <small>{new Date(m.created_at).toLocaleString()}</small>
                </div>
              ))
            ) : (
              <p>No messages yet.</p>
            )}
          </article>
          <article className="workspace-card">
            <p className="eyebrow">NEW MESSAGE</p>
            <h2>Send an update</h2>
            <textarea
              rows={6}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Write a message to this member…"
            />
            <button className="primary" onClick={send}>
              Send message + notification
            </button>
          </article>
        </div>
      )}
      {tab === "Rewards" && (
        <RewardsAdmin
          member={member}
          membership={membership}
          referrals={referrals}
          referralForm={referralForm}
          setReferralForm={setReferralForm}
          recording={recordingReferral}
          submit={addReferral}
          verify={verifyReferral}
          templateRewards={templateRewards}
        />
      )}
    </section>
  );
}

function PhotoCard({ photo, remove }: any) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    db.storage
      .from("care-photos")
      .createSignedUrl(photo.storage_path, 3600)
      .then(({ data }) => setUrl(data?.signedUrl || ""));
  }, [photo.storage_path]);
  return (
    <figure className="admin-photo-card">
      {url ? (
        <img src={url} alt={photo.caption || "Service photo"} />
      ) : (
        <div />
      )}
      <figcaption>
        <span>
          <b>{photo.caption || "Service photo"}</b>
          <small>
            {photo.stage || "other"} ·{" "}
            {new Date(photo.created_at).toLocaleDateString()}
          </small>
        </span>
        <button onClick={remove}>Remove</button>
      </figcaption>
    </figure>
  );
}
