"use client";
import "./visits-admin.css";
import "./visits-dropdown-fix.css";
import "./visit-reschedule.css";
import "./service-plan-custom.css";
import "./priced-service-add.css";
import { useEffect, useMemo, useState } from "react";
import { supabase as db } from "./supabase";
import LocalDateTimeInput, {
  formatCareDateTime,
} from "./local-date-time-input";
import DeferServiceDialog from "./defer-service-dialog";
import { type CatalogService } from "./service-library";
import ServiceMovementHistory from "./service-movement-history";
const STATUSES = [
  "unscheduled",
  "scheduled",
  "confirmed",
  "on_the_way",
  "in_progress",
  "completed",
  "cancelled",
];
const fmt = (d?: string | null) =>
  d
    ? formatCareDateTime(d, { month: "short", day: "numeric", year: "numeric" })
    : "Date not set";
const VISIT_WORK_KEY = "rewash:visit-work";
const readVisitWork = () => {
  if (typeof window === "undefined") return {} as any;
  try {
    return JSON.parse(sessionStorage.getItem(VISIT_WORK_KEY) || "{}");
  } catch {
    return {} as any;
  }
};
export default function VisitsAdmin({
  showToast,
  programName = "Service Plan",
  organizationId,
}: {
  showToast: (s: string) => void;
  programName?: string;
  organizationId: string;
}) {
  const [visits, setVisits] = useState<any[]>([]),
    [selectedId, setSelectedId] = useState(
      () => readVisitWork().selectedId || "",
    ),
    [draft, setDraft] = useState<any>(null),
    [newService, setNewService] = useState(""),
    [newServiceDescription, setNewServiceDescription] = useState(""),
    [newServicePrice, setNewServicePrice] = useState(""),
    [catalog, setCatalog] = useState<CatalogService[]>([]),
    [photos, setPhotos] = useState<any[]>([]),
    [uploading, setUploading] = useState(false),
    [stage, setStage] = useState(() => readVisitWork().stage || "before"),
    [category, setCategory] = useState(
      () => readVisitWork().category || "House",
    ),
    [description, setDescription] = useState(
      () => readVisitWork().description || "",
    ),
    [saving, setSaving] = useState(false),
    [search, setSearch] = useState(() => readVisitWork().search || ""),
    [deferService, setDeferService] = useState<any>(null);
  const members = useMemo(() => {
    const map = new Map<string, any>();
    visits.forEach((v) => {
      if (!map.has(v.member_id))
        map.set(v.member_id, {
          id: v.member_id,
          ...v.members,
          address: v.properties?.address_line1,
        });
    });
    return [...map.values()]
      .filter((member) =>
        `${member.first_name} ${member.last_name} ${member.email} ${member.address || ""}`
          .toLowerCase()
          .includes(search.toLowerCase()),
      )
      .sort((a, b) =>
        `${a.last_name} ${a.first_name}`.localeCompare(
          `${b.last_name} ${b.first_name}`,
        ),
      );
  }, [visits, search]);
  const loadPhotos = async (id: string) => {
    const { data } = await db
      .from("photos")
      .select("*")
      .eq("visit_id", id)
      .order("created_at");
    setPhotos(data || []);
  };
  const selectVisit = (id: string, list = visits) => {
    setSelectedId(id);
    const visit = list.find((x) => x.id === id);
    setDraft(visit ? { ...visit } : null);
    if (visit) void loadPhotos(visit.id);
    else setPhotos([]);
  };
  const chooseMember = (memberId: string) => {
    const visit = visits
      .filter((v) => v.member_id === memberId)
      .sort(
        (a, b) =>
          (a.service_year || 1) - (b.service_year || 1) ||
          a.quarter - b.quarter,
      )[0];
    if (visit) selectVisit(visit.id);
  };
  const load = async (preferredId?: string) => {
    const { data, error } = await db
      .from("visits")
      .select(
        "*,members!inner(first_name,last_name,email,organization_id),properties(address_line1),visit_services!visit_services_visit_id_fkey(*)",
      )
      .eq("members.organization_id", organizationId)
      .order("service_year")
      .order("quarter");
    if (error) {
      showToast("Visits could not be loaded.");
      return;
    }
    const list = data || [];
    setVisits(list);
    const next = preferredId || selectedId;
    selectVisit(
      list.some((v) => v.id === next) ? next : list[0]?.id || "",
      list,
    );
  };
  useEffect(() => {
    void load();
    db.from("organization_service_catalog")
      .select("*")
      .eq("organization_id", organizationId)
      .eq("active", true)
      .order("name")
      .then(({ data }) => setCatalog((data || []) as CatalogService[]));
  }, [organizationId]);
  useEffect(() => {
    sessionStorage.setItem(
      VISIT_WORK_KEY,
      JSON.stringify({ selectedId, stage, category, description, search }),
    );
  }, [selectedId, stage, category, description, search]);
  const resetVisit = async () => {
    if (
      !draft ||
      !window.confirm(`Set ${draft.title} back to Needs scheduling?`)
    )
      return;
    const { error } = await db
      .from("visits")
      .update({
        status: "unscheduled",
        scheduled_start: null,
        scheduled_end: null,
        completed_at: null,
        report_published_at: null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", draft.id);
    if (error) return showToast(`Visit could not be reset: ${error.message}`);
    await db
      .from("visit_services")
      .update({ completed: false })
      .eq("visit_id", draft.id);
    showToast("Visit moved back to Needs scheduling.");
    await load(draft.id);
  };
  const deleteVisit = async () => {
    if (
      !draft ||
      !window.confirm(
        `Permanently delete ${draft.title}? The member will no longer see it.`,
      )
    )
      return;
    const { error } = await db.from("visits").delete().eq("id", draft.id);
    if (error) return showToast(`Visit could not be deleted: ${error.message}`);
    showToast("Visit deleted from admin and member portal.");
    await load();
  };
  const save = async () => {
    if (!draft) return;
    if (
      draft.scheduled_start &&
      draft.scheduled_end &&
      new Date(draft.scheduled_end) <= new Date(draft.scheduled_start)
    )
      return showToast("Arrival end must be later than arrival start.");
    if (
      ["confirmed", "on_the_way", "in_progress", "completed"].includes(
        draft.status,
      ) &&
      !draft.scheduled_start
    )
      return showToast("Set a visit date before using this status.");
    setSaving(true);
    const original = visits.find((v) => v.id === draft.id),
      changes = {
        title: draft.title,
        scheduled_start: draft.scheduled_start || null,
        scheduled_end: draft.scheduled_end || null,
        status: draft.status,
        technician_name: draft.technician_name || null,
        preparation_instructions: draft.preparation_instructions || null,
        technician_note: draft.technician_note || null,
        recommendation_title: draft.recommendation_title || null,
        recommendation_note: draft.recommendation_note || null,
        completed_at:
          draft.status === "completed"
            ? draft.completed_at || new Date().toISOString()
            : null,
        updated_at: new Date().toISOString(),
      };
    const { data, error } = await db
      .from("visits")
      .update(changes)
      .eq("id", draft.id)
      .select("id")
      .single();
    if (error || !data) {
      setSaving(false);
      return showToast(
        `Visit could not be saved${error?.message ? `: ${error.message}` : "."}`,
      );
    }
    if (
      original?.scheduled_start !== draft.scheduled_start ||
      original?.status !== draft.status
    ) {
      const { error: noticeError } = await db.from("notifications").insert({
        member_id: draft.member_id,
        title: `${programName} visit ${draft.status.replaceAll("_", " ")}`,
        body: `${draft.title}${draft.scheduled_start ? ` · ${formatCareDateTime(draft.scheduled_start)} ET` : ""}`,
        kind: "visit",
        target_type: "visit",
        target_id: draft.id,
      });
      if (noticeError) {
        setSaving(false);
        await load(draft.id);
        return showToast(
          "Visit saved, but the member notification could not be created.",
        );
      }
    }
    setSaving(false);
    showToast(
      draft.scheduled_start
        ? "Visit saved. Unscheduled follow-ups were placed three months apart."
        : "Visit saved and member notified.",
    );
    await load(draft.id);
  };
  const updateService = async (s: any, changes: any) => {
    const { error } = await db
      .from("visit_services")
      .update(changes)
      .eq("id", s.id);
    showToast(
      error ? "Checklist item could not be updated." : "Checklist updated.",
    );
    await load(draft?.id);
  };
  const addService = async () => {
    if (!newService.trim() || !draft) return;
    const cents = Math.round((Number(newServicePrice) || 0) * 100),
      { error } = await db.rpc("add_priced_visit_service", {
        p_visit_id: draft.id,
        p_service_name: newService.trim(),
        p_description: newServiceDescription.trim(),
        p_price_delta_cents: cents,
      });
    if (error) return showToast(`Service could not be added: ${error.message}`);
    setNewService("");
    setNewServiceDescription("");
    setNewServicePrice("");
    showToast(
      cents
        ? "Service proposed. The member must approve the price change."
        : "Service added to this member’s plan.",
    );
    await load(draft.id);
  };
  const removeService = async (id: string) => {
    const { error } = await db.from("visit_services").delete().eq("id", id);
    showToast(
      error
        ? "Checklist service could not be removed."
        : "Checklist service removed.",
    );
    await load(draft?.id);
  };
  const publish = async () => {
    if (!draft) return;
    if (draft.status !== "completed")
      return showToast("Complete the visit before publishing its report.");
    if (!draft.scheduled_start)
      return showToast("Add the completed visit date before publishing.");
    if (
      !draft.visit_services?.length ||
      draft.visit_services.some((s: any) => !s.completed)
    )
      return showToast("Complete every checklist item before publishing.");
    const { error } = await db
      .from("visits")
      .update({
        report_published_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq("id", draft.id);
    if (error) return showToast("Report could not be published.");
    const { error: noticeError } = await db.from("notifications").insert({
      member_id: draft.member_id,
      title: `Your ${programName} service report is ready`,
      body: `View the completed checklist, technician notes, recommendations, and photos for ${draft.title}.`,
      kind: "visit_report",
      target_type: "visit",
      target_id: draft.id,
    });
    showToast(
      noticeError
        ? "Report published, but its notification could not be created."
        : "Service report published to the member.",
    );
    await load(draft.id);
  };
  const upload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = "";
    if (!files.length || !draft) return;
    if (files.some((file) => file.size > 25 * 1024 * 1024))
      return showToast("Each photo must be smaller than 25 MB.");
    setUploading(true);
    let uploaded = 0,
      firstError = "";
    for (const [index, file] of files.entries()) {
      const path = `${draft.member_id}/${draft.id}/${Date.now()}-${index}-${file.name.replace(/[^a-zA-Z0-9._-]/g, "-")}`;
      const { error } = await db.storage.from("care-photos").upload(path, file);
      if (error) {
        firstError ||= error.message;
        continue;
      }
      const { error: recordError } = await db
        .from("photos")
        .insert({
          member_id: draft.member_id,
          property_id: draft.property_id,
          visit_id: draft.id,
          storage_path: path,
          caption:
            description.trim() ||
            `${stage === "before" ? "Before" : stage === "after" ? "After" : "Service"} photo · ${category}`,
          category,
          stage,
        });
      if (recordError) {
        firstError ||= recordError.message;
        await db.storage.from("care-photos").remove([path]);
      } else uploaded++;
    }
    setUploading(false);
    if (!uploaded)
      return showToast(
        `Photos could not be uploaded${firstError ? `: ${firstError}` : "."}`,
      );
    showToast(
      `${uploaded} ${stage} photo${uploaded === 1 ? "" : "s"} added to the report.${uploaded < files.length ? ` ${files.length - uploaded} could not be added.` : ""}`,
    );
    setDescription("");
    await loadPhotos(draft.id);
  };
  return (
    <section className="admin-page visit-manager">
      <div className="page-title-row">
        <div>
          <p className="eyebrow">QUARTERLY SERVICE OPERATIONS</p>
          <h1>Visit Manager</h1>
          <p>
            Choose a member, select a quarter, then schedule, complete, and
            publish the visit.
          </p>
        </div>
      </div>
      <VisitPicker
        members={members}
        visits={visits}
        draft={draft}
        chooseMember={chooseMember}
        selectVisit={selectVisit}
        search={search}
        setSearch={setSearch}
      />
      {draft ? (
        <div className="visit-manager-grid">
          <VisitDetails
            draft={draft}
            setDraft={setDraft}
            saving={saving}
            save={save}
            resetVisit={resetVisit}
            deleteVisit={deleteVisit}
          />
          <Checklist
            draft={draft}
            catalog={catalog}
            setDraft={setDraft}
            updateService={updateService}
            requestMove={setDeferService}
            removeService={removeService}
            newService={newService}
            setNewService={setNewService}
            newServiceDescription={newServiceDescription}
            setNewServiceDescription={setNewServiceDescription}
            newServicePrice={newServicePrice}
            setNewServicePrice={setNewServicePrice}
            addService={addService}
          />
          <ServiceMovementHistory
            memberId={draft.member_id}
            visits={visits.filter((v) => v.member_id === draft.member_id)}
          />
          <PhotoManager
            photos={photos}
            stage={stage}
            setStage={setStage}
            category={category}
            setCategory={setCategory}
            description={description}
            setDescription={setDescription}
            uploading={uploading}
            upload={upload}
          />
          <article className="visit-editor-card publish-card">
            <Head
              label="MEMBER REPORT"
              title={
                draft.report_published_at
                  ? "Report published"
                  : "Ready to publish?"
              }
            />
            <p>
              {draft.report_published_at
                ? `Published ${new Date(draft.report_published_at).toLocaleString()}`
                : "Publishing makes the completed checklist, technician note, recommendation, and service photos available to the member."}
            </p>
            <button className="primary" onClick={publish}>
              {draft.report_published_at
                ? "Republish updated report"
                : "Publish report to member"}
            </button>
          </article>
        </div>
      ) : (
        <div className="admin-empty">
          No {programName} visits are available.
        </div>
      )}
      {deferService && draft && (
        <DeferServiceDialog
          service={deferService}
          sourceVisit={draft}
          programName={programName}
          showToast={showToast}
          onClose={() => setDeferService(null)}
          onMoved={(targetVisitId) => load(targetVisitId)}
        />
      )}
    </section>
  );
}

function VisitPicker({
  members,
  visits,
  draft,
  chooseMember,
  selectVisit,
  search,
  setSearch,
}: any) {
  const memberVisits = visits
    .filter((v: any) => v.member_id === draft?.member_id)
    .sort(
      (a: any, b: any) =>
        (a.service_year || 1) - (b.service_year || 1) || a.quarter - b.quarter,
    );
  return (
    <section className="organized-visit-picker">
      <div className="picker-member">
        <label>
          1. Find member
          <input
            className="visit-member-search"
            type="search"
            placeholder="Search name, email, or address"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
        <label>
          Choose member
          <select
            value={draft?.member_id || ""}
            disabled={!members.length}
            onChange={(e) => chooseMember(e.target.value)}
          >
            {!members.length && <option>No members with visits</option>}
            {members.map((m: any) => (
              <option value={m.id} key={m.id}>
                {m.last_name}, {m.first_name} · {m.address || m.email}
              </option>
            ))}
          </select>
        </label>
        {draft && (
          <span>
            <b>
              {draft.members?.first_name} {draft.members?.last_name}
            </b>
            <small>{draft.properties?.address_line1}</small>
          </span>
        )}
      </div>
      <div className="picker-quarters">
        <p>2. Choose membership visit</p>
        <div>
          {memberVisits.map((v: any) => (
            <button
              key={v.id}
              className={draft?.id === v.id ? "active" : ""}
              onClick={() => selectVisit(v.id)}
            >
              <b>Visit {v.quarter}</b>
              <span>{v.title}</span>
              <small>{fmt(v.scheduled_start)}</small>
              <em>
                {v.scheduled_start
                  ? v.status.replaceAll("_", " ")
                  : "Needs scheduling"}
              </em>
            </button>
          ))}
        </div>
      </div>
      {draft && memberVisits.every((visit: any) => !visit.scheduled_start) && (
        <p className="schedule-help">
          The agreement start date is always the Initial Visit. The Second,
          Third, and Fourth Visits follow three months apart.
        </p>
      )}
    </section>
  );
}
function VisitDetails({
  draft,
  setDraft,
  saving,
  save,
  resetVisit,
  deleteVisit,
}: any) {
  return (
    <article className="visit-editor-card">
      <Head
        label="VISIT DETAILS"
        title={`${draft.members?.first_name} ${draft.members?.last_name} · Year ${draft.service_year || 1}, Visit ${draft.quarter}`}
      />
      <div className="visit-form-grid">
        <Field label="Visit title">
          <input
            value={draft.title || ""}
            onChange={(e) => setDraft({ ...draft, title: e.target.value })}
          />
        </Field>
        <Field label="Status">
          <select
            value={draft.status}
            onChange={(e) => setDraft({ ...draft, status: e.target.value })}
          >
            {STATUSES.map((x) => (
              <option key={x} value={x}>
                {x.replaceAll("_", " ")}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Arrival start">
          <LocalDateTimeInput
            value={draft.scheduled_start}
            onChange={(value) => setDraft({ ...draft, scheduled_start: value })}
          />
        </Field>
        <Field label="Arrival end">
          <LocalDateTimeInput
            value={draft.scheduled_end}
            onChange={(value) => setDraft({ ...draft, scheduled_end: value })}
          />
        </Field>
        <Field label="Technician">
          <input
            value={draft.technician_name || ""}
            onChange={(e) =>
              setDraft({ ...draft, technician_name: e.target.value })
            }
          />
        </Field>
        <Field wide label="Member preparation instructions">
          <textarea
            rows={3}
            value={draft.preparation_instructions || ""}
            onChange={(e) =>
              setDraft({ ...draft, preparation_instructions: e.target.value })
            }
          />
        </Field>
        <Field wide label="Technician completion note">
          <textarea
            rows={4}
            value={draft.technician_note || ""}
            onChange={(e) =>
              setDraft({ ...draft, technician_note: e.target.value })
            }
          />
        </Field>
        <Field label="Recommendation title">
          <input
            value={draft.recommendation_title || ""}
            onChange={(e) =>
              setDraft({ ...draft, recommendation_title: e.target.value })
            }
          />
        </Field>
        <Field wide label="Recommendation details">
          <textarea
            rows={3}
            value={draft.recommendation_note || ""}
            onChange={(e) =>
              setDraft({ ...draft, recommendation_note: e.target.value })
            }
          />
        </Field>
      </div>
      <button className="primary" disabled={saving} onClick={save}>
        {saving ? "Saving…" : "Save visit & notify member"}
      </button>
      <div className="visit-record-actions">
        <button type="button" onClick={resetVisit}>
          Set to Needs scheduling
        </button>
        <button type="button" className="danger" onClick={deleteVisit}>
          Delete visit
        </button>
      </div>
    </article>
  );
}
function Checklist({
  draft,
  catalog,
  setDraft,
  updateService,
  requestMove,
  removeService,
  newService,
  setNewService,
  newServiceDescription,
  setNewServiceDescription,
  newServicePrice,
  setNewServicePrice,
  addService,
}: any) {
  const choose = (id: string) => {
    const item = catalog.find((x: any) => x.id === id);
    if (!item) return;
    setNewService(item.name);
    setNewServiceDescription(item.description || "");
    setNewServicePrice(
      item.base_price_cents ? (item.base_price_cents / 100).toFixed(2) : "",
    );
  };
  return (
    <article className="visit-editor-card">
      <Head label="CUSTOM PLAN SERVICES" title="Add, edit, or defer services" />
      <p className="service-move-help">
        Customize this member’s plan with any service you offer. If work cannot
        be completed, defer it with a reason so the customer knows it moved to
        another visit.
      </p>
      <div className="visit-service-list">
        {draft.visit_services?.map((s: any) => (
          <div key={s.id} className="movable-service">
            <input
              aria-label={`Complete ${s.service_name}`}
              type="checkbox"
              checked={s.completed}
              onChange={(e) =>
                updateService(s, { completed: e.target.checked })
              }
            />
            <input
              aria-label="Service name"
              value={s.service_name}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  visit_services: draft.visit_services.map((x: any) =>
                    x.id === s.id ? { ...x, service_name: e.target.value } : x,
                  ),
                })
              }
              onBlur={(e) => updateService(s, { service_name: e.target.value })}
            />
            <button
              className="defer-service-button"
              disabled={s.completed}
              onClick={() => requestMove(s)}
            >
              {s.completed ? "Completed" : "Move service"}
            </button>
            <button
              aria-label={`Remove ${s.service_name}`}
              onClick={() =>
                window.confirm(`Remove ${s.service_name} from this visit?`) &&
                removeService(s.id)
              }
            >
              ×
            </button>
            {s.deferred_reason && (
              <small className="deferred-service-note">
                Moved here from another visit · {s.deferred_reason}
              </small>
            )}
          </div>
        ))}
      </div>
      <div className="priced-service-add">
        <select defaultValue="" onChange={(e) => choose(e.target.value)}>
          <option value="">Choose from service library…</option>
          {catalog
            .filter((x: any) => x.active)
            .map((x: any) => (
              <option value={x.id} key={x.id}>
                {x.name}
                {x.base_price_cents
                  ? ` · $${(x.base_price_cents / 100).toFixed(2)}`
                  : ""}
              </option>
            ))}
        </select>
        <input
          placeholder="Service name"
          value={newService}
          onChange={(e) => setNewService(e.target.value)}
        />
        <input
          placeholder="Customer-facing description"
          value={newServiceDescription}
          onChange={(e) => setNewServiceDescription(e.target.value)}
        />
        <label>
          Price change $
          <input
            type="number"
            step="0.01"
            placeholder="0.00"
            value={newServicePrice}
            onChange={(e) => setNewServicePrice(e.target.value)}
          />
          <small>Any non-zero amount requires member approval.</small>
        </label>
        <button disabled={!newService.trim()} onClick={addService}>
          {Number(newServicePrice)
            ? "Send for approval"
            : "Add included service"}
        </button>
      </div>
    </article>
  );
}
function PhotoManager({
  photos,
  stage,
  setStage,
  category,
  setCategory,
  description,
  setDescription,
  uploading,
  upload,
}: any) {
  return (
    <article className="visit-editor-card visit-photo-manager">
      <Head label="SERVICE PHOTOS" title="Before, after & other" />
      <div className="visit-photo-controls">
        <select value={stage} onChange={(e) => setStage(e.target.value)}>
          <option>before</option>
          <option>after</option>
          <option>other</option>
        </select>
        <select value={category} onChange={(e) => setCategory(e.target.value)}>
          {[
            "House",
            "Roof",
            "Gutters",
            "Windows",
            "Concrete",
            "Patio",
            "Fence",
            "Other",
          ].map((x) => (
            <option key={x}>{x}</option>
          ))}
        </select>
        <textarea
          rows={2}
          placeholder="Optional note for these photos…"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />
        <label className="primary">
          {uploading ? "Uploading…" : "Choose photos"}
          <input
            type="file"
            accept="image/*,.heic,.heif"
            multiple
            disabled={uploading}
            onChange={upload}
          />
        </label>
      </div>
      <div className="visit-photo-list">
        {photos.map((p: any) => (
          <span key={p.id}>
            <b>{p.stage}</b>
            {p.category}
            <small>{p.caption}</small>
          </span>
        ))}
      </div>
    </article>
  );
}
function Head({ label, title }: any) {
  return (
    <div className="visit-editor-head">
      <p>{label}</p>
      <h2>{title}</h2>
    </div>
  );
}
function Field({ label, wide, children }: any) {
  return (
    <label className={wide ? "wide" : ""}>
      {label}
      {children}
    </label>
  );
}
