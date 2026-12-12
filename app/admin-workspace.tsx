"use client";
import { zoneLabel } from "./company-time.mjs";
import { fetchAll } from "./fetch-all";
import AddressInput from "./address-input";
import { TechnicianSelect } from "./technicians";
import "./rewards-polish.css";
import { useEffect, useMemo, useRef, useState } from "react";
import { supabase as db } from "./supabase";
import LocalDateTimeInput, { formatCareDateTime } from "./local-date-time-input";
import TouchupAdminCard from "./touchup-admin-card";
import NewTouchupForm from "./new-touchup-form";
import RewardsAdmin from "./rewards-admin";
import MemberPhotoAdmin from "./member-photo-admin";
import "./photo-sections.css";
import {
  CustomerDetailsCard,
  CustomerNotesCard,
  NewCustomerExtrasFields,
  PinnedNotes,
  ServiceAddressesCard,
  TagChips,
  emptyNewExtras,
  primaryFirst,
  profileSearchText,
  saveNewCustomerExtras,
  useProfilesMap,
} from "./customer-profile";
import { Icon } from "./theme/icons";
import { Card, Empty, PageHead, Stat, StatusPill, humanize, initialsOf } from "./theme/ui";
import { pickPhotoVisit, visitOrderQuarters } from "./plan-helpers";
import { alertMember, alertMemberWhenSettled } from "./member-alert";
import { planStatusCopy, visitAddedCopy, visitChangeCopy, type VisitSnapshot } from "./member-change-copy";
import { openReschedule, useScheduleChanged } from "./reschedule";
import { DontNotify, QUIET_DELIVERY } from "./dont-notify";
import { openRecord, useOpenTarget } from "./admin-links";
import { useSubpage } from "./nav-stack";
import { ContactRows, RecordHeader, RecordSectionList, RecordSections, RecordSectionTitle, prettyPhone, type RecordSection } from "./record-layout";
import "./theme/record-layout.css";
import { isOneTime, parseSquareFeet, saveSquareFeet } from "./sales-shared";
import { MemberPortalCard, PortalCell } from "./portal-usage-admin";
import PlanRequestsAdmin from "./plan-requests-admin";
import { AllCheck, ArchivedToggle, ExportButton, FilterSelect, RowCheck, SavedViews, SortSelect, SortTh, distinct, downloadCsv, isArchived, sortRows, useSelection, type SortState } from "./list-tools";
import { MergeDialog, PeopleBulkBar, peopleCsv } from "./people-tools";
import { archiveBlocker, archiveWithUndo, restore } from "./archive";
import { rememberRecent } from "./recent-records";
import { balanceCents } from "../supabase/functions/_shared/sales-math.mjs";
import { ActivityTimeline } from "./activity-timeline";
import { CustomerFilesCard } from "./customer-files";
import { TasksCard } from "./tasks";
import { loadPortalUsage, portalBucket, type PortalBucket, type PortalUsage } from "./portal-usage";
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
    city: "",
    state: "",
    zip: "",
    square_feet: "",
    extras: emptyNewExtras(),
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
    [queue, setQueue] = useState({ touchups: 0, visits: 0, messages: 0 }),
    [openTab, setOpenTab] = useState("Overview"),
    [startTouchup, setStartTouchup] = useState(false),
    [oneTimeIds, setOneTimeIds] = useState<Set<string>>(new Set()),
    [portalUse, setPortalUse] = useState<Map<string, PortalUsage> | null>(null),
    [portalFilter, setPortalFilter] = useState<"all" | PortalBucket>("all"),
    [everyone, setEveryone] = useState<any[]>([]),
    [tagFilter, setTagFilter] = useState(""),
    [sourceFilter, setSourceFilter] = useState(""),
    [cityFilter, setCityFilter] = useState(""),
    [showArchived, setShowArchived] = useState(false),
    [sort, setSort] = useState<SortState>(null),
    [service, setService] = useState<Map<string, { last?: string; next?: string; owed: number }>>(new Map()),
    [merging, setMerging] = useState<[any, any?] | null>(null);
  const [form, setForm] = useState(() => ({ ...defaultForm, ...(initialDraft?.form || {}), extras: { ...emptyNewExtras(), ...(initialDraft?.form?.extras || {}) } }));
  const [profilesKey, setProfilesKey] = useState(0);
  const profiles = useProfilesMap(organizationId, profilesKey);
  const load = async () => {
    setLoading(true);
    setProfilesKey((k) => k + 1);
    const [
      { data, error },
      { count: t },
      { count: v },
      { count: msg },
      template,
    ] = await Promise.all([
      fetchAll(() =>
        db
          .from("members")
          .select("*,properties(*),memberships(*)")
          .eq("organization_id", organizationId)
          .order("created_at", { ascending: false })
          .order("id"),
      ),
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
        .eq("channel", "portal")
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
    } else {
      // One-time customers live in Customers, not Members.
      primaryFirst(data || []);
      setEveryone(data || []);
      setOneTimeIds(new Set((data || []).filter(isOneTime).map((m: any) => m.id)));
      setMembers((data || []).filter((m: any) => !isOneTime(m)));
    }
    setQueue({ touchups: t || 0, visits: v || 0, messages: msg || 0 });
    setTemplateRewards(
      Array.isArray(template.data?.rewards) ? template.data.rewards : [],
    );
    setLoading(false);
    if (selected) {
      const fresh = (data || []).find((m: any) => m.id === selected.id);
      if (fresh) setSelected(fresh);
    }
    return data || [];
  };
  useEffect(() => {
    void load();
  }, [organizationId]);
  // Last service, next visit and money owed for each member (list columns).
  useEffect(() => {
    let live = true;
    void (async () => {
      const [v, inv] = await Promise.all([
        fetchAll(() =>
          db
            .from("visits")
            .select("member_id,status,scheduled_start,members!inner(organization_id)")
            .eq("members.organization_id", organizationId)
            .order("id"),
        ),
        fetchAll(() => db.from("invoices").select("member_id,status,total,amount_paid").eq("organization_id", organizationId).in("status", ["sent", "viewed"]).order("id")),
      ]);
      if (!live) return;
      const now = new Date().toISOString(),
        map = new Map<string, { last?: string; next?: string; owed: number }>();
      const at = (id: string) => map.get(id) || (map.set(id, { owed: 0 }), map.get(id)!);
      for (const x of v.data || []) {
        if (!x.scheduled_start) continue;
        const row = at(x.member_id);
        if (x.status === "completed") {
          if (!row.last || x.scheduled_start > row.last) row.last = x.scheduled_start;
        } else if (["scheduled", "confirmed"].includes(x.status) && x.scheduled_start >= now.slice(0, 10)) {
          if (!row.next || x.scheduled_start < row.next) row.next = x.scheduled_start;
        }
      }
      for (const i of inv.data || []) at(i.member_id).owed += balanceCents(i);
      setService(map);
    })();
    return () => {
      live = false;
    };
  }, [organizationId, members.length]);
  // How often each member opens their portal (null until the SQL is run).
  useEffect(() => {
    let live = true;
    void loadPortalUsage(organizationId).then((usage) => live && setPortalUse(usage));
    return () => {
      live = false;
    };
  }, [organizationId, selected?.id]);
  // A link from another screen (Fix, a bell alert, Open member) opens that
  // exact member, on the tab it asks for.
  useOpenTarget("Members", !loading, (target) => {
    if (target.create && !target.memberId) {
      // Quick-create (+) > Member: the add-member form, ready to type.
      setSelected(null);
      return setAdding(true);
    }
    if (target.memberId && oneTimeIds.has(target.memberId) && navigate)
      return openRecord(navigate, { section: "Customers", memberId: target.memberId });
    const member = members.find((m) => m.id === target.memberId);
    if (!member) {
      if (target.memberId) showToast("That member could not be found.");
      return;
    }
    setAdding(false);
    setOpenTab(target.tab || "Overview");
    // Quick-create (+) > Touch-up: the member's page with the new touch-up form open.
    setStartTouchup(Boolean(target.create && target.tab === "Touch-Ups"));
    setSelected(member);
  });
  useEffect(() => {
    if (adding)
      sessionStorage.setItem(draftKey, JSON.stringify({ open: true, form }));
    else sessionStorage.removeItem(draftKey);
  }, [adding, form, draftKey]);
  const archivedCount = members.filter(isArchived).length;
  const filtered = useMemo(
    () =>
      members.filter(
        (m) =>
          isArchived(m) === showArchived &&
          (filter === "all" || m.status === filter) &&
          (portalFilter === "all" || (portalUse && portalBucket(portalUse.get(m.id)) === portalFilter)) &&
          (!tagFilter || (profiles.get(m.id)?.tags || []).includes(tagFilter)) &&
          (!sourceFilter || profiles.get(m.id)?.lead_source === sourceFilter) &&
          (!cityFilter || (m.properties || []).some((p: any) => String(p.city || "").trim() === cityFilter)) &&
          `${m.first_name} ${m.last_name} ${m.email} ${m.phone || ""} ${String(m.phone || "").replace(/\D/g, "")} ${m.member_number || ""} ${(m.properties || []).map((p: any) => `${p.address_line1 || ""} ${p.city || ""}`).join(" ")} ${profileSearchText(profiles.get(m.id))}`
            .toLowerCase()
            .includes(search.trim().toLowerCase()),
      ),
    [members, search, filter, portalFilter, portalUse, profiles, tagFilter, sourceFilter, cityFilter, showArchived],
  );
  const visible = useMemo(
    () =>
      sortRows(filtered, sort, {
        name: (m) => `${m.last_name || ""} ${m.first_name || ""}`.trim().toLowerCase(),
        property: (m) => String(m.properties?.[0]?.address_line1 || "").toLowerCase() || null,
        last: (m) => service.get(m.id)?.last || null,
        next: (m) => service.get(m.id)?.next || null,
        owed: (m) => service.get(m.id)?.owed || 0,
        status: (m) => m.status,
        added: (m) => m.created_at,
      }),
    [filtered, sort, service],
  );
  const sel = useSelection(visible.map((m) => m.id));
  const tagOptions = useMemo(() => distinct(members.flatMap((m) => profiles.get(m.id)?.tags || [])), [members, profiles]);
  const sourceOptions = useMemo(() => distinct(members.map((m) => profiles.get(m.id)?.lead_source)), [members, profiles]);
  const cityOptions = useMemo(() => distinct(members.flatMap((m) => (m.properties || []).map((p: any) => p.city))), [members]);
  const viewState = { search, filter, portalFilter, tagFilter, sourceFilter, cityFilter, showArchived, sort };
  const applyView = (v: any) => {
    setSearch(String(v.search || ""));
    setFilter(String(v.filter || "all"));
    setPortalFilter((v.portalFilter || "all") as any);
    setTagFilter(String(v.tagFilter || ""));
    setSourceFilter(String(v.sourceFilter || ""));
    setCityFilter(String(v.cityFilter || ""));
    setShowArchived(Boolean(v.showArchived));
    setSort((v.sort as SortState) || null);
  };
  const dateCell = (iso?: string) => (iso ? new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: new Date(iso).getFullYear() === new Date().getFullYear() ? undefined : "numeric" }) : "");
  const csvColumns = peopleCsv(profiles, [
    ["Member #", (m) => m.member_number],
    ["Status", (m) => m.status],
    ["Plan", (m) => m.memberships?.[0]?.plan_name],
    ["Last service", (m) => (service.get(m.id)?.last || "").slice(0, 10)],
    ["Next visit", (m) => (service.get(m.id)?.next || "").slice(0, 10)],
    ["Owed", (m) => ((service.get(m.id)?.owed || 0) / 100).toFixed(2)],
  ]);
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
    const size = parseSquareFeet(form.square_feet);
    if (size) {
      const { data: home } = await db.from("properties").select("id").eq("member_id", String(data)).limit(1).maybeSingle();
      const sizeError = home?.id ? await saveSquareFeet(home.id, size) : "";
      if (sizeError) showToast(`The home size wasn't saved: ${sizeError}`);
    }
    const missed = await saveNewCustomerExtras(organizationId, String(data), form.extras);
    sessionStorage.removeItem(draftKey);
    setAdding(false);
    setForm(defaultForm);
    const list = await load();
    // Open the new member's page: it leads with Send agreement. Back goes to
    // the member list, not the form.
    const created = (list || []).find((m: any) => m.id === String(data));
    showToast(missed ? `Member added (no email sent yet), but these weren't saved: ${missed}.` : "Member added. No email was sent yet.");
    if (created) {
      setOpenTab("Overview");
      setSelected(created);
    } else {
      sessionStorage.setItem("rewash:new-agreement-member", String(data));
      navigate?.("Agreements");
    }
  };
  if (selected)
    return (
      <MemberWorkspace
        everyone={everyone}
        onArchived={() => {
          setSelected(null);
          void load();
        }}
        onMerged={async (keptId: string) => {
          const list = await load();
          const kept = (list || []).find((m: any) => m.id === keptId);
          if (kept && !isOneTime(kept)) setSelected(kept);
          else {
            setSelected(null);
            if (kept && navigate) openRecord(navigate, { section: "Customers", memberId: keptId });
          }
        }}
        key={`${selected.id}:${openTab}:${startTouchup}`}
        initialTab={openTab}
        startTouchup={startTouchup}
        organizationId={organizationId}
        member={selected}
        navigate={navigate}
        back={() => {
          setSelected(null);
          setStartTouchup(false);
          setOpenTab("Overview");
        }}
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
        portalUsage={portalUse ? portalUse.get(selected.id) || null : undefined}
      />
    );
  const active = members.filter((m) => m.status === "active").length;
  const portalCounts = { active: 0, quiet: 0, never: 0, "no-login": 0 } as Record<PortalBucket, number>;
  if (portalUse) for (const m of members) portalCounts[portalBucket(portalUse.get(m.id))] += 1;
  const withLogin = members.length - portalCounts["no-login"];
  return (
    <section className="admin-page ds-page">
      <PageHead
        title="Members"
        subtitle={`${members.length - archivedCount} ${members.length - archivedCount === 1 ? "household" : "households"} · ${active} active`}
        actions={
          <button className="ds-btn ds-btn-primary" onClick={() => setAdding(true)}>
            <Icon name="plus" size={16} /> Add member
          </button>
        }
      />
      <div className="ds-stats">
        <Stat label="Members" value={members.length - archivedCount} sub={`${active} active`} />
        <Stat label="Open touch-ups" value={queue.touchups} sub="Need attention" onClick={() => navigate?.("Operations")} />
        <Stat label="Upcoming visits" value={queue.visits} sub="Scheduled or confirmed" onClick={() => navigate?.("Schedule")} />
        <Stat label="Unread messages" value={queue.messages} sub="From members" onClick={() => navigate?.("Inbox")} />
        {portalUse && (
          <Stat
            label="Using the portal"
            value={`${portalCounts.active} of ${withLogin}`}
            sub={portalCounts.never ? `${portalCounts.never} never opened it` : "Opened it in the last 30 days"}
            tone={portalCounts.never ? "bad" : undefined}
            onClick={() => setPortalFilter(portalCounts.never ? "never" : "active")}
          />
        )}
      </div>
      {adding && (
        <form className="ds-card" onSubmit={createMember}>
          <div className="ds-card-head">
            <h2>New member and property</h2>
          </div>
          <div className="ds-card-body">
            <div className="ds-form-grid">
              {(
                [
                  ["first_name", "First name"],
                  ["last_name", "Last name"],
                  ["email", "Email address"],
                  ["phone", "Mobile phone"],
                  ["address", "Property address"],
                  ["city", "City"],
                  ["state", "State"],
                  ["zip", "ZIP"],
                  ["square_feet", "Home size (sq ft)"],
                ] as const
              ).map(([k, p]) => (
                <label key={k} className={`ds-field ${k === "address" ? "wide" : ""}`}>
                  {p}
                  {(k === "phone" || k === "square_feet") && <small>Optional</small>}
                  {k === "address" ? (
                    <AddressInput
                      required
                      value={form.address ?? ""}
                      onChange={(text) => setForm({ ...form, address: text })}
                      onPick={(a) => setForm({ ...form, address: a.line1, city: a.city || form.city, state: a.state || form.state, zip: a.zip || form.zip })}
                    />
                  ) : (
                  <input
                    required={k !== "phone" && k !== "square_feet"}
                    type={k === "email" ? "email" : k === "phone" ? "tel" : "text"}
                    inputMode={k === "square_feet" ? "numeric" : undefined}
                    placeholder={k === "square_feet" ? "e.g. 2,350" : undefined}
                    value={(form as any)[k] ?? ""}
                    onChange={(e) => setForm({ ...form, [k]: e.target.value })}
                  />
                  )}
                </label>
              ))}
            </div>
            <NewCustomerExtrasFields value={form.extras} onChange={(extras) => setForm((f: any) => ({ ...f, extras }))} organizationId={organizationId} />
            <div className="ds-form-actions" style={{ marginTop: 16 }}>
              <button
                type="button"
                className="ds-btn"
                onClick={() => {
                  setAdding(false);
                  setForm(defaultForm);
                  sessionStorage.removeItem(draftKey);
                }}
              >
                Cancel
              </button>
              <button className="ds-btn ds-btn-primary">Create member</button>
            </div>
          </div>
        </form>
      )}
      <section className="ds-card">
        <div className="ds-toolbar">
          <input
            className="ds-search"
            aria-label="Search members"
            placeholder="Search name, email, phone, address, company or tag"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <div className="ds-seg" role="group" aria-label="Filter by status">
            {["all", "active", "invited", "paused", "cancelled"].map((x) => (
              <button
                type="button"
                key={x}
                aria-pressed={filter === x}
                onClick={() => setFilter(x)}
              >
                {x === "all" ? "All" : humanize(x)}
              </button>
            ))}
          </div>
          <span className="ds-card-meta">{visible.length} shown</span>
        </div>
        <div className="ds-toolbar lt-toolbar-2">
          <FilterSelect label="Filter by tag" any="Any tag" value={tagFilter} onChange={setTagFilter} options={tagOptions} />
          <FilterSelect label="Filter by lead source" any="Any lead source" value={sourceFilter} onChange={setSourceFilter} options={sourceOptions} />
          <FilterSelect label="Filter by city" any="Any city" value={cityFilter} onChange={setCityFilter} options={cityOptions} />
          <SortSelect
            sort={sort}
            setSort={setSort}
            options={[
              ["name", "name A–Z", "asc"],
              ["next", "next visit", "asc"],
              ["last", "last service (oldest first)", "asc"],
              ["owed", "owed (most first)", "desc"],
            ]}
          />
          <span className="lt-spacer" />
          <ArchivedToggle on={showArchived} set={setShowArchived} count={archivedCount} />
          <SavedViews list="members" organizationId={organizationId} current={viewState} onApply={applyView} />
          <ExportButton
            onClick={() => {
              downloadCsv("members", csvColumns, visible);
              showToast(`Exported ${visible.length} ${visible.length === 1 ? "member" : "members"}.`);
            }}
          />
        </div>
        <PeopleBulkBar
          sel={sel}
          rows={visible}
          noun={["member", "members"]}
          organizationId={organizationId}
          profiles={profiles}
          showToast={showToast}
          reload={async () => {
            await load();
          }}
          csvName="members"
          csvColumns={csvColumns}
          showingArchived={showArchived}
          onMerge={(a, b) => setMerging([a, b])}
        />
        {portalUse && (
          <div className="ds-toolbar pu-toolbar">
            <span className="pu-toolbar-label">Portal use</span>
            <div className="ds-seg" role="group" aria-label="Filter by portal use">
              {(
                [
                  ["all", "Everyone"],
                  ["active", `Used in 30 days (${portalCounts.active})`],
                  ["quiet", `Not lately (${portalCounts.quiet})`],
                  ["never", `Never opened (${portalCounts.never})`],
                  ["no-login", `No login (${portalCounts["no-login"]})`],
                ] as const
              ).map(([key, label]) => (
                <button type="button" key={key} aria-pressed={portalFilter === key} onClick={() => setPortalFilter(key)}>
                  {label}
                </button>
              ))}
            </div>
          </div>
        )}
        {loading ? (
          <Empty>Loading members…</Empty>
        ) : visible.length ? (
          <div className="ds-table-wrap">
            <table className="ds-table">
              <thead>
                <tr>
                  <SortTh k="name" sort={sort} setSort={setSort} lead={<AllCheck sel={sel} />}>
                    Member
                  </SortTh>
                  <SortTh k="property" sort={sort} setSort={setSort} className="ds-hide-sm">
                    Property
                  </SortTh>
                  <SortTh k="last" sort={sort} setSort={setSort} className="ds-hide-sm" firstDir="desc">
                    Last service
                  </SortTh>
                  <SortTh k="next" sort={sort} setSort={setSort} className="ds-hide-sm">
                    Next visit
                  </SortTh>
                  <SortTh k="owed" sort={sort} setSort={setSort} className="ds-num ds-hide-sm" firstDir="desc">
                    Owed
                  </SortTh>
                  {portalUse && <th>Portal</th>}
                  <SortTh k="status" sort={sort} setSort={setSort}>
                    Status
                  </SortTh>
                  <th className="ds-hide-sm" aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {visible.map((m) => (
                  <tr className={`ds-clickable${sel.has(m.id) ? " is-picked" : ""}${isArchived(m) ? " is-archived" : ""}`} key={m.id} onClick={() => { setOpenTab("Overview"); setSelected(m); }}>
                    <td>
                      <div className="ds-who">
                        <RowCheck sel={sel} id={m.id} label={`${m.first_name} ${m.last_name}`} />
                        <div className="ds-avatar">{initialsOf(m.first_name, m.last_name)}</div>
                        <span>
                          <b>
                            {m.first_name} {m.last_name}
                          </b>
                          <TagChips tags={profiles.get(m.id)?.tags} max={2} />
                          <small>{[profiles.get(m.id)?.company_name, m.email, m.member_number ? `#${m.member_number}` : ""].filter(Boolean).join(" · ")}</small>
                        </span>
                      </div>
                    </td>
                    <td className="ds-hide-sm">
                      {m.properties?.[0]?.address_line1 || "Property pending"}
                      {m.properties?.[0]?.city ? `, ${m.properties[0].city}` : ""}
                      {(m.properties?.length || 0) > 1 && <small className="ds-cell-sub">+{m.properties.length - 1} more</small>}
                    </td>
                    <td className="ds-hide-sm">{dateCell(service.get(m.id)?.last) || <span className="ds-cell-sub">None yet</span>}</td>
                    <td className="ds-hide-sm">{dateCell(service.get(m.id)?.next) || <span className="ds-cell-sub">Not booked</span>}</td>
                    <td className="ds-num ds-hide-sm">{service.get(m.id)?.owed ? `$${((service.get(m.id)?.owed || 0) / 100).toFixed(2)}` : "—"}</td>
                    {portalUse && (
                      <td>
                        <PortalCell usage={portalUse.get(m.id)} />
                      </td>
                    )}
                    <td>
                      <StatusPill status={m.status} />
                      {isArchived(m) && <span className="lt-archived-pill">Archived</span>}
                    </td>
                    {/* The whole row opens the member, so phones drop the button to give the name room. */}
                    <td className="ds-num ds-hide-sm">
                      <button
                        className="ds-btn ds-btn-sm"
                        onClick={(event) => {
                          event.stopPropagation();
                          setOpenTab("Overview");
                          setSelected(m);
                        }}
                      >
                        Open
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty>{showArchived ? "No archived members." : "No members match this search."}</Empty>
        )}
      </section>
      {merging && (
        <MergeDialog
          first={merging[0]}
          second={merging[1]}
          everyone={everyone}
          showToast={showToast}
          onClose={() => setMerging(null)}
          onMerged={async () => {
            sel.clear();
            await load();
          }}
        />
      )}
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
  organizationId,
  initialTab = "Overview",
  portalUsage,
  startTouchup = false,
  everyone = [],
  onArchived = () => {},
  onMerged = () => {},
}: any) {
  const [tab, setTab] = useState(initialTab),
    [newTouchup, setNewTouchup] = useState(Boolean(startTouchup)),
    [visits, setVisits] = useState<any[]>([]),
    [touchups, setTouchups] = useState<any[]>([]),
    [messages, setMessages] = useState<any[]>([]),
    [referrals, setReferrals] = useState<any[]>([]),
    [memberAgreements, setMemberAgreements] = useState<any[]>([]),
    [photos, setPhotos] = useState<any[]>([]),
    [healthItems, setHealthItems] = useState<any[]>([]),
    [loaded, setLoaded] = useState(false),
    [note, setNote] = useState(""),
    [uploading, setUploading] = useState(false),
    [editing, setEditing] = useState(false),
    [deleting, setDeleting] = useState(false),
    [sendingInvite, setSendingInvite] = useState(false),
    [recordingReferral, setRecordingReferral] = useState(false),
    [referralForm, setReferralForm] = useState({ name: "", email: "" });
  const [pinKey, setPinKey] = useState(0);
  // "Don't notify" for the inline visit edits on the Visits tab.
  const [planPick, setPlanPick] = useState(""),
    [quietVisits, setQuietVisits] = useState(false),
    quietVisitsRef = useRef(false);
  useEffect(() => {
    quietVisitsRef.current = quietVisits;
  }, [quietVisits]);
  const property = member.properties?.[0],
    membership = member.memberships?.[0];
  // The phone's top bar shows "‹ Members", and back swipe returns to the list.
  useSubpage("Members", back);
  const [merging, setMerging] = useState(false),
    [archiving, setArchiving] = useState(false),
    [taskKey, setTaskKey] = useState(0),
    [addTask, setAddTask] = useState(false);
  useEffect(() => {
    rememberRecent({ kind: "member", id: member.id, title: `${member.first_name || ""} ${member.last_name || ""}`.trim(), sub: ["Member", member.email || member.phone].filter(Boolean).join(" · ") });
  }, [member.id, member.first_name, member.last_name, member.email, member.phone]);
  const archiveMember = async () => {
    const blocked = archiveBlocker("members", member);
    if (blocked) return showToast(blocked);
    setArchiving(true);
    const done = await archiveWithUndo({ table: "members", ids: [member.id], label: `${member.first_name} ${member.last_name}`, showToast, after: () => reload() });
    setArchiving(false);
    if (done) onArchived();
  };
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
          "id,title,status,recurring_amount,billing_frequency,starts_on,service_schedule,sent_at,viewed_at,accepted_at,accepted_by_name,public_token_expires_at,property_id",
        )
        .eq("member_id", member.id)
        .order("created_at", { ascending: false }),
    ]);
    setMemberAgreements(ag.data || []);
    setVisits(v.data || []);
    setLoaded(true);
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
  useScheduleChanged(() => void load());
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
    const email = profile.email.trim().toLowerCase(),
      emailChanged = email !== member.email.toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
      return showToast("Enter a valid member email address.");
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
    const planChange =
      profile.status !== member.status &&
      (["paused", "cancelled"].includes(profile.status) ||
        ["paused", "cancelled"].includes(member.status))
        ? planStatusCopy({ programName, status: profile.status })
        : null;
    const delivery = planChange
      ? await alertMember({ event: "plan_changes", memberId: member.id, change: planChange, portal: { kind: "plan" } })
      : "";
    await reload();
    setEditing(false);
    showToast(
      `${emailChanged ? "Member profile and sign-in email updated." : "Member profile updated."} ${delivery}`.trim(),
    );
  };
  // A plan can have fewer than 4 visits a year (a twice-a-year plan has 2).
  // A customer can have more than one signed plan; each has its own visits.
  const signedPlans = memberAgreements.filter((a: any) => a.status === "accepted");
  const signedPlan = signedPlans.find((a: any) => a.id === planPick) || signedPlans[0];
  // Visits made before plans were tracked on visits belong to the first plan.
  const planVisitRows =
    signedPlans.length > 1 && signedPlan
      ? visits.filter((x: any) => (x.agreement_id || signedPlans[0].id) === signedPlan.id)
      : visits;
  // "This plan year": the newest service year that has visits.
  const planYear = Math.max(1, ...planVisitRows.map((x: any) => Number(x.service_year) || 1));
  const yearVisits = planVisitRows.filter((x: any) => (Number(x.service_year) || 1) === planYear);
  const planVisits = signedPlan ? visitOrderQuarters(signedPlan.service_schedule, signedPlan.starts_on || "").length : 4;
  const visitSlots = Array.from({ length: Math.max(planVisits, ...yearVisits.map((x: any) => Number(x.quarter) || 0)) }, (_, i) => i + 1);
  const addVisit = async (q: number) => {
    if (!property) return;
    const plan = signedPlan;
    const visitQuarter = plan?.starts_on ? visitOrderQuarters(plan.service_schedule, plan.starts_on)[q - 1] : undefined;
    const { data: v } = await db
      .from("visits")
      .insert({
        member_id: member.id,
        agreement_id: plan?.id || null,
        service_year: planYear,
        // The plan's own address when the member has more than one.
        property_id: plan?.property_id || property.id,
        quarter: q,
        title: (visitQuarter && plan?.service_schedule?._labels?.[visitQuarter - 1]?.trim()) || QUARTERS[q - 1],
        status: "unscheduled",
      })
      .select()
      .single();
    // Use the member's signed plan: visit q gets the services of its calendar
    // quarter (an April start does Q2 on visit 1). Older members without a
    // plan keep the built-in list.
    const planServices =
        plan?.service_schedule && visitQuarter
          ? Object.entries(plan.service_schedule)
              .filter(([name, quarters]) => name !== "_labels" && Array.isArray(quarters) && quarters.includes(visitQuarter))
              .map(([name]) => name)
          : [];
    if (v && planServices.length) {
      await db.from("visit_services").insert(
        planServices.map((service_name, n) => ({ visit_id: v.id, service_name, sort_order: n })),
      );
    } else if (v) {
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
    const delivery = v
      ? await alertMember({
          event: "visit_changes",
          memberId: member.id,
          change: visitAddedCopy({ visitTitle: v.title }),
          portal: { kind: "visit", target_type: "visit", target_id: v.id },
        })
      : "";
    showToast(`Q${q} visit created. ${delivery}`.trim());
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
    const before = visits.find((x) => x.id === id),
      after = { ...before, ...changes },
      quiet = quietVisitsRef.current;
    if (before)
      // The date picker saves on every step, so wait until edits settle.
      alertMemberWhenSettled(`visit:${id}`, before, async (first: VisitSnapshot) => {
        const change = visitChangeCopy(first, after);
        if (!change) return;
        // Checked when the edit was made or before the alert went out.
        if (quiet || quietVisitsRef.current) return showToast(`${after.title}: ${QUIET_DELIVERY}`);
        const delivery = await alertMember({
          event: "visit_changes",
          memberId: member.id,
          change,
          portal: { kind: "visit", target_type: "visit", target_id: id },
        });
        showToast(`${after.title}: ${delivery}`);
      });
    showToast("Visit updated.");
    void load();
  };
  const toggleService = async (id: string, value: boolean) => {
    await db.from("visit_services").update({ completed: !value }).eq("id", id);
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
  const visitStatuses = [
    "unscheduled",
    "scheduled",
    "confirmed",
    "on_the_way",
    "in_progress",
    "completed",
    "cancelled",
  ];
  const openVisits = visits.filter((v: any) => !["completed", "cancelled"].includes(v.status)),
    openTouchups = touchups.filter((t: any) => !["completed", "cancelled", "declined", "paid_service_recommended"].includes(String(t.status))),
    signedAgreement = memberAgreements.find((a: any) => a.status === "accepted"),
    nextVisit = [...openVisits].filter((v: any) => v.scheduled_start).sort((a: any, b: any) => String(a.scheduled_start).localeCompare(String(b.scheduled_start)))[0];
  const sections: RecordSection[] = [
    { key: "Overview", label: "Overview", icon: "user" },
    {
      key: "Visits",
      label: "Visits",
      icon: "drop",
      count: openVisits.length,
      summary: nextVisit
        ? `Next ${new Date(nextVisit.scheduled_start).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" })}`
        : openVisits.length
          ? `${openVisits.length} to schedule`
          : "None open",
    },
    { key: "Photos", label: "Photos", icon: "photo", count: photos.length, summary: photos.length ? `${photos.length} photo${photos.length === 1 ? "" : "s"}` : "None yet" },
    { key: "Messages", label: "Messages", icon: "chat", count: messages.length, summary: messages.length ? `${messages.length} message${messages.length === 1 ? "" : "s"}` : "None yet" },
    { key: "Agreements", label: "Agreements", icon: "agreement", more: true, summary: signedAgreement ? "Signed" : memberAgreements.length ? humanize(agreementStatusText(memberAgreements[0])) : "None yet" },
    { key: "Health", label: "Home health", icon: "heart", more: true, summary: property?.home_health != null ? `${property.home_health} / 100` : "Not assessed" },
    { key: "Touch-Ups", label: "Touch-ups", icon: "wrench", more: true, count: openTouchups.length, summary: openTouchups.length ? `${openTouchups.length} open` : "None open" },
    { key: "Rewards", label: "Rewards", icon: "gift", more: true, summary: referrals.length ? `${referrals.length} referral${referrals.length === 1 ? "" : "s"}` : "No referrals yet" },
    { key: "Activity", label: "Activity", icon: "history", summary: "Everything that happened" },
    { key: "Tasks", label: "Tasks", icon: "task", more: true, summary: "To-dos and reminders" },
    { key: "Files", label: "Files", icon: "file", more: true, summary: "PDFs, contracts and photos" },
  ];
  function agreementStatusText(a: any) {
    return ["sent", "viewed"].includes(a.status) && a.public_token_expires_at && new Date(a.public_token_expires_at) < new Date() ? "expired" : a.status;
  }
  const agreementStatus = (a: any) =>
    ["sent", "viewed"].includes(a.status) &&
    a.public_token_expires_at &&
    new Date(a.public_token_expires_at) < new Date()
      ? "expired"
      : a.status;
  return (
    <section className="admin-page member-workspace ds-page">
      <button className="ds-back ds-back-inline" onClick={back}>
        <Icon name="back" size={16} /> All members
      </button>
      <RecordHeader
        initials={initialsOf(member.first_name, member.last_name)}
        name={`${member.first_name} ${member.last_name}`}
        status={<StatusPill status={member.status} />}
        subtitle={
          <>
            {[property?.address_line1, property?.city, property?.state].filter(Boolean).join(", ") || "No property yet"}
            {member.member_number ? ` · #${member.member_number}` : ""}
          </>
        }
        actions={[
          { label: "Call", icon: "phone", href: member.phone ? `tel:${String(member.phone).replace(/[^\d+]/g, "")}` : undefined, disabled: !member.phone },
          { label: "Message", icon: "chat", onClick: () => setTab("Messages") },
          { label: "Email", icon: "mail", href: member.email ? `mailto:${member.email}` : undefined, disabled: !member.email },
          {
            label: "Touch-up",
            icon: "calendar",
            onClick: () => {
              setTab("Touch-Ups");
              setNewTouchup(true);
            },
          },
        ]}
        menu={[
          {
            label: "Edit contact",
            onClick: () => {
              setTab("Overview");
              setEditing(true);
            },
          },
          { label: sendingInvite ? "Sending password setup…" : "Send password setup", onClick: () => void resendInvite(), disabled: sendingInvite || member.status !== "active" },
          { label: "Schedule a touch-up", onClick: () => { setTab("Touch-Ups"); setNewTouchup(true); } },
          { label: "Add a task", onClick: () => { setTab("Tasks"); setAddTask(true); } },
          { label: "Merge with a duplicate", onClick: () => setMerging(true) },
          member.archived_at
            ? { label: "Restore member", onClick: () => void restore({ table: "members", ids: [member.id], label: `${member.first_name} ${member.last_name}`, showToast, after: () => reload() }) }
            : { label: archiving ? "Archiving…" : "Archive member", onClick: () => void archiveMember(), disabled: archiving },
          {
            label: "Delete member",
            danger: true,
            onClick: () => {
              setTab("Overview");
              setEditing(false);
              setTimeout(() => document.querySelector(".member-workspace .ds-danger-card")?.scrollIntoView({ behavior: "smooth", block: "center" }), 60);
            },
          },
        ]}
      />
      {member.archived_at && (
        <div className="lt-archived-banner" role="status">
          <Icon name="archive" size={18} />
          <span>
            <b>Archived</b> on {new Date(member.archived_at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}. Hidden from the Members list and search.
          </span>
          <button className="ds-btn ds-btn-sm" onClick={() => void restore({ table: "members", ids: [member.id], label: `${member.first_name} ${member.last_name}`, showToast, after: () => reload() })}>
            Restore
          </button>
        </div>
      )}
      <RecordSections sections={sections} active={tab} onChange={setTab} />
      <RecordSectionTitle sections={sections} active={tab} />
      {tab === "Overview" && !editing && <RecordSectionList sections={sections} onOpen={setTab} />}
      {tab === "Overview" && <PinnedNotes key={`pin-${member.id}-${pinKey}`} memberId={member.id} />}
      {tab === "Overview" && !editing && <TasksCard key={`tasks-o-${taskKey}`} organizationId={organizationId} memberId={member.id} showToast={showToast} compact onChanged={() => setTaskKey((k) => k + 1)} navigate={navigate} />}
      {tab === "Activity" && <ActivityTimeline organizationId={organizationId} memberId={member.id} navigate={navigate} />}
      {tab === "Tasks" && (
        <TasksCard
          key={`tasks-${taskKey}`}
          organizationId={organizationId}
          memberId={member.id}
          showToast={showToast}
          startAdding={addTask}
          onChanged={() => {
            setAddTask(false);
            setTaskKey((k) => k + 1);
          }}
          navigate={navigate}
        />
      )}
      {tab === "Files" && <CustomerFilesCard organizationId={organizationId} memberId={member.id} showToast={showToast} />}
      {merging && (
        <MergeDialog
          first={member}
          everyone={everyone}
          showToast={showToast}
          onClose={() => setMerging(false)}
          onMerged={(keptId: string) => onMerged(keptId)}
        />
      )}
      {tab === "Overview" && !editing && loaded && (
        <PlanRequestsAdmin memberId={member.id} visits={visits} showToast={showToast} />
      )}
      {tab === "Overview" && !editing && loaded && (() => {
        // What to do next with a new member: agreement first, then the first visit.
        const signed = memberAgreements.find((a: any) => a.status === "accepted");
        const open = memberAgreements.find((a: any) => ["draft", "sent", "viewed"].includes(a.status));
        const firstVisit = [...visits]
          .filter((v: any) => !["completed", "cancelled"].includes(v.status))
          .sort((a: any, b: any) => (a.service_year || 1) - (b.service_year || 1) || (a.quarter || 0) - (b.quarter || 0))[0];
        const anyScheduled = visits.some((v: any) => v.scheduled_start);
        const sendAgreement = () => {
          sessionStorage.setItem("rewash:new-agreement-member", String(member.id));
          navigate("Agreements");
        };
        if (!signed && !open)
          return (
            <section className="ds-card ds-next-step">
              <div className="ds-item">
                <div className="ds-item-body">
                  <b>Next: send their agreement</b>
                  <small>They sign it from a link, then you can schedule their first visit.</small>
                </div>
                <button type="button" className="ds-btn ds-btn-primary" onClick={sendAgreement}>
                  <Icon name="agreement" size={16} /> Send agreement
                </button>
              </div>
            </section>
          );
        if (!signed && open)
          return (
            <section className="ds-card ds-next-step">
              <div className="ds-item">
                <div className="ds-item-body">
                  <b>Waiting for them to sign</b>
                  <small>{open.status === "viewed" ? "They opened the agreement but haven't signed yet." : "The agreement is out. Once it's signed you can schedule their first visit."}</small>
                </div>
                <button type="button" className="ds-btn" onClick={() => setTab("Agreements")}>View agreement</button>
              </div>
            </section>
          );
        if (signed && !anyScheduled && firstVisit)
          return (
            <section className="ds-card ds-next-step">
              <div className="ds-item">
                <div className="ds-item-body">
                  <b>Next: schedule their first visit</b>
                  <small>The agreement is signed. Pick a day and they get a text and email.</small>
                </div>
                <button type="button" className="ds-btn ds-btn-primary" onClick={() => openReschedule({ kind: "visit", id: firstVisit.id })}>
                  <Icon name="calendar" size={16} /> Schedule first visit
                </button>
              </div>
            </section>
          );
        return null;
      })()}
      {tab === "Overview" &&
        (editing ? (
          <form className="ds-card" onSubmit={saveProfile}>
            <div className="ds-card-head">
              <h2>Edit contact</h2>
              <span className="ds-card-meta">Addresses, gate codes and access notes are under Service addresses.</span>
            </div>
            <div className="ds-card-body">
              <div className="ds-form-grid">
                {(
                  [
                    ["first_name", "First name"],
                    ["last_name", "Last name"],
                    ["email", "Email address"],
                    ["phone", "Mobile phone"],
                  ] as const
                ).map(([k, p]) => (
                  <label className="ds-field" key={k}>
                    {p}
                    <input
                      type={k === "email" ? "email" : k === "phone" ? "tel" : "text"}
                      value={profile[k]}
                      onChange={(e) => setProfile({ ...profile, [k]: e.target.value })}
                    />
                  </label>
                ))}
                <label className="ds-field">
                  Status
                  <select
                    value={profile.status}
                    onChange={(e) =>
                      setProfile({ ...profile, status: e.target.value })
                    }
                  >
                    {["active", "invited", "paused", "cancelled"].map((x) => (
                      <option key={x} value={x}>
                        {humanize(x)}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <div className="ds-form-actions" style={{ marginTop: 16 }}>
                <button type="button" className="ds-btn" onClick={() => setEditing(false)}>
                  Cancel
                </button>
                <button className="ds-btn ds-btn-primary">Save changes</button>
              </div>
            </div>
          </form>
        ) : (
          <>
            <div className="ds-grid-2">
              <Card
                title="Contact and plan"
                actions={
                  <button type="button" className="ds-btn ds-btn-sm" onClick={() => setEditing(true)}>
                    Edit
                  </button>
                }
              >
                <ContactRows
                  rows={[
                    { icon: "mail", label: "Email", value: member.email || "Not provided", href: member.email ? `mailto:${member.email}` : undefined },
                    { icon: "phone", label: "Mobile", value: member.phone ? prettyPhone(member.phone) : "Not provided", href: member.phone ? `tel:${String(member.phone).replace(/[^\d+]/g, "")}` : undefined },
                    { icon: "sparkle", label: "Plan", value: membership?.plan_name || "Service plan" },
                    { icon: "calendar", label: "Member since", value: membership?.started_on ? new Date(`${membership.started_on}T12:00:00`).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" }) : "—" },
                    { icon: "heart", label: "Home health", value: property?.home_health != null ? `${property.home_health} / 100` : "Not assessed" },
                  ]}
                />
              </Card>
              <CustomerDetailsCard organizationId={organizationId} memberId={member.id} showToast={showToast} onSaved={() => void reload()} />
            </div>
            {portalUsage !== undefined && (
              <MemberPortalCard memberId={member.id} usage={portalUsage} firstName={member.first_name} />
            )}
            <ServiceAddressesCard organizationId={organizationId} memberId={member.id} showToast={showToast} onChanged={() => void reload()} />
            <CustomerNotesCard organizationId={organizationId} memberId={member.id} showToast={showToast} onChanged={() => setPinKey((k) => k + 1)} />
            <section className="ds-card ds-danger-card">
              <div className="ds-item">
                <div className="ds-item-body">
                  <b>{member.archived_at ? "Restore member" : "Archive member"}</b>
                  <small>
                    {member.archived_at
                      ? "Puts them back on the Members list and in search."
                      : "Hides them from the Members list and search but keeps all their history. You can restore them any time."}
                  </small>
                </div>
                {member.archived_at ? (
                  <button type="button" className="ds-btn" onClick={() => void restore({ table: "members", ids: [member.id], label: `${member.first_name} ${member.last_name}`, showToast, after: () => reload() })}>
                    Restore
                  </button>
                ) : (
                  <button type="button" className="ds-btn" disabled={archiving} onClick={() => void archiveMember()}>
                    {archiving ? "Archiving…" : "Archive"}
                  </button>
                )}
              </div>
              <div className="ds-item">
                <div className="ds-item-body">
                  <b>Delete member</b>
                  <small>
                    Permanently removes this member and every record connected to their property.
                  </small>
                </div>
                <button type="button" className="ds-btn ds-btn-danger" disabled={deleting} onClick={deleteMember}>
                  {deleting ? "Deleting…" : "Delete member"}
                </button>
              </div>
            </section>
          </>
        ))}
      {tab === "Visits" && (
        <Card title={`Visits this plan year (year ${planYear})`} meta="Dates, technician, status and checklist">
          {signedPlans.length > 1 && (
            <label className="ds-field">
              Plan
              <select value={signedPlan?.id || ""} onChange={(e) => setPlanPick(e.target.value)}>
                {signedPlans.map((a: any) => (
                  <option key={a.id} value={a.id}>
                    {a.title || "Plan"}
                  </option>
                ))}
              </select>
            </label>
          )}
          <DontNotify
            checked={quietVisits}
            onChange={setQuietVisits}
            who={member.first_name || "this member"}
            hint="While checked, date, technician and status changes you make on this tab are saved without a text or email."
          />
          <div className="ds-list">
            {visitSlots.map((q) => {
              const v = yearVisits.find((x: any) => x.quarter === q);
              return (
                <div className="ds-visit-edit" key={q}>
                  <div className="ds-visit-edit-head">
                    <span className="ds-visit-num">{q}</span>
                    <b>{v?.title || QUARTERS[q - 1]}{v?.calendar_quarter ? ` · Q${v.calendar_quarter}` : ""}</b>
                    {v ? <StatusPill status={v.status} /> : <StatusPill status="unscheduled" label="Not created" />}
                    {v && !["completed", "cancelled"].includes(v.status) && (
                      <button className="ds-btn ds-btn-sm" style={{ marginLeft: "auto" }} onClick={() => openReschedule({ kind: "visit", id: v.id })}>
                        <Icon name="calendar" size={14} /> {v.scheduled_start ? "Reschedule" : "Schedule"}
                      </button>
                    )}
                    {!v && (
                      <button className="ds-btn ds-btn-sm" style={{ marginLeft: "auto" }} onClick={() => addVisit(q)}>
                        <Icon name="plus" size={14} /> Create visit
                      </button>
                    )}
                  </div>
                  {v && (
                    <>
                      <div className="ds-form-grid ds-form-grid-3">
                        <label className="ds-field">
                          Date and time
                          <LocalDateTimeInput
                            value={v.scheduled_start}
                            onChange={(value) =>
                              updateVisit(v.id, { scheduled_start: value })
                            }
                          />
                        </label>
                        <label className="ds-field">
                          Technician
                          <TechnicianSelect
                            organizationId={organizationId}
                            value={v.technician_name}
                            onChange={(name) => {
                              setVisits((xs) =>
                                xs.map((x) =>
                                  x.id === v.id ? { ...x, technician_name: name } : x,
                                ),
                              );
                              void updateVisit(v.id, { technician_name: name || null });
                            }}
                          />
                        </label>
                        <label className="ds-field">
                          Status
                          <select
                            value={v.status}
                            onChange={(e) =>
                              updateVisit(v.id, { status: e.target.value })
                            }
                          >
                            {visitStatuses.map((s) => (
                              <option key={s} value={s}>
                                {humanize(s)}
                              </option>
                            ))}
                          </select>
                        </label>
                      </div>
                      {!!v.visit_services?.length && (
                        <div className="ds-checklist">
                          {v.visit_services.map((s: any) => (
                            <label className="ds-check" key={s.id}>
                              <input
                                type="checkbox"
                                checked={s.completed}
                                onChange={() => toggleService(s.id, s.completed)}
                              />
                              {s.service_name}
                            </label>
                          ))}
                        </div>
                      )}
                    </>
                  )}
                </div>
              );
            })}
          </div>
        </Card>
      )}
      {tab === "Agreements" && (
        <Card
          title="Agreements"
          actions={
            <button className="ds-btn ds-btn-sm" onClick={() => openRecord(navigate, { section: "Agreements", memberId: member.id })}>
              Open Agreements
            </button>
          }
        >
          {memberAgreements.length ? (
            <div className="ds-list">
              {memberAgreements.map((a) => (
                <div className="ds-item" key={a.id}>
                  <div className="ds-item-body">
                    <b>{a.title}</b>
                    <small>
                      {a.recurring_amount != null
                        ? `$${Number(a.recurring_amount).toFixed(2)} ${a.billing_frequency || "monthly"}`
                        : "No price set"}
                      {a.starts_on ? ` · starts ${a.starts_on}` : ""}
                      {a.accepted_at
                        ? ` · signed ${new Date(a.accepted_at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}${a.accepted_by_name ? ` by ${a.accepted_by_name}` : ""}`
                        : a.viewed_at
                          ? ` · viewed ${new Date(a.viewed_at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}`
                          : a.sent_at
                            ? ` · sent ${new Date(a.sent_at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}`
                            : ""}
                    </small>
                  </div>
                  <StatusPill status={agreementStatus(a)} />
                </div>
              ))}
            </div>
          ) : (
            <Empty>No agreements yet.</Empty>
          )}
        </Card>
      )}
      {tab === "Health" && (
        <Card
          title={
            property?.home_health != null
              ? `Home health ${property.home_health} / 100`
              : "Home health not assessed"
          }
          actions={
            <button className="ds-btn ds-btn-sm" onClick={() => openRecord(navigate, { section: "Home Health", memberId: member.id })}>
              Edit in Home health
            </button>
          }
        >
          {property?.health_summary && (
            <p className="ds-note ds-card-body" style={{ paddingBottom: 0 }}>
              {property.health_summary}
            </p>
          )}
          {healthItems.length ? (
            <div className="ds-list">
              {healthItems.map((item: any) => (
                <div className="ds-item" key={item.id || item.label}>
                  <div className="ds-item-body">
                    <b>{item.label}</b>
                    <small>{item.note || "No note"}</small>
                  </div>
                  <span className="ds-score">{item.score}</span>
                </div>
              ))}
            </div>
          ) : (
            <Empty>No area scores recorded yet.</Empty>
          )}
          {property?.watch_title && (
            <div className="ds-item" style={{ borderTop: "1px solid var(--ds-line-soft)" }}>
              <StatusPill status="watch" label="Watch" tone="warn" />
              <div className="ds-item-body">
                <b>{property.watch_title}</b>
                <small>{property.watch_note}</small>
              </div>
            </div>
          )}
        </Card>
      )}
      {tab === "Touch-Ups" && (
        <Card
          title="Touch-ups"
          actions={
            !newTouchup && (
              <button className="ds-btn ds-btn-primary ds-btn-sm" onClick={() => setNewTouchup(true)}>
                <Icon name="plus" size={16} /> Schedule a touch-up
              </button>
            )
          }
        >
          {newTouchup && (
            <NewTouchupForm
              member={member}
              property={property}
              organizationId={organizationId}
              showToast={showToast}
              onDone={(saved) => {
                setNewTouchup(false);
                if (saved) void load();
              }}
            />
          )}
          {touchups.length ? (
            <div className="ds-list">
              {touchups.map((t) => (
                <div className="ds-touch" key={t.id}>
                  <div className="ds-touch-main">
                    <div className="ds-touch-req">
                      <div className="ds-touch-title">
                        <b>{t.issue_type}</b>
                        <StatusPill status={t.status} />
                      </div>
                      {t.description && <p>{t.description}</p>}
                      <div className="ds-chips">
                        {t.scheduled_start && (
                          <span className="ds-chip ds-chip-ok">
                            Scheduled {formatCareDateTime(t.scheduled_start, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}
                            {t.scheduled_end ? ` to ${formatCareDateTime(t.scheduled_end, { hour: "numeric", minute: "2-digit" })}` : ""} {zoneLabel()}
                          </span>
                        )}
                        <span className="ds-chip">
                          Prefers {t.preferred_day || "any day"} · {t.preferred_time || "anytime"}
                        </span>
                      </div>
                    </div>
                  </div>
                  <div className="ds-touch-side">
                    <TouchupAdminCard
                      key={`${t.id}:${t.updated_at}`}
                      touchup={t}
                      showToast={showToast}
                      onSaved={() => void load()}
                      technicians={[
                        ...new Set(
                          [...visits.map((v: any) => v.technician_name), ...touchups.map((x: any) => x.assigned_staff_name)]
                            .map((n) => String(n || "").trim())
                            .filter(Boolean),
                        ),
                      ]}
                    />
                  </div>
                </div>
              ))}
            </div>
          ) : (
            !newTouchup && <Empty>No touch-ups yet. Use "Schedule a touch-up" to book one for this member.</Empty>
          )}
        </Card>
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
        <div className="ds-grid-2">
          <Card title="Conversation">
            <div className="ds-thread">
              {messages.length ? (
                messages.map((m) => (
                  <div
                    className={m.sender_type === "staff" ? "ds-bubble ds-bubble-out" : "ds-bubble"}
                    key={m.id}
                  >
                    {m.body}
                    <small>{new Date(m.created_at).toLocaleString()}</small>
                  </div>
                ))
              ) : (
                <Empty>No messages yet.</Empty>
              )}
            </div>
          </Card>
          <Card title="Send an update">
            <div className="ds-card-body" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <textarea
                aria-label="Message"
                rows={6}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Write a message to this member…"
              />
              <div className="ds-form-actions">
                <button className="ds-btn ds-btn-primary" onClick={send}>
                  Send message and notify
                </button>
              </div>
            </div>
          </Card>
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
            {new Date(photo.created_at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}
          </small>
        </span>
        <button onClick={remove}>Remove</button>
      </figcaption>
    </figure>
  );
}
