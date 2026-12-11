"use client";
import { fetchAll } from "./fetch-all";
import { TechnicianSelect } from "./technicians";
import { useEffect, useMemo, useState } from "react";
import { publishVisitReport, unfinishedServices } from "./visit-report";
import { supabase as db } from "./supabase";
import LocalDateTimeInput, {
  formatCareDateTime,
} from "./local-date-time-input";
import DeferServiceDialog from "./defer-service-dialog";
import { alertMember } from "./member-alert";
import { DontNotify, QUIET_DELIVERY } from "./dont-notify";
import {
  serviceAddedCopy,
  serviceRemovedCopy,
  visitChangeCopy,
  visitRemovedCopy,
} from "./member-change-copy";
import { type CatalogService } from "./service-library";
import ServiceMovementHistory from "./service-movement-history";
import { Icon } from "./theme/icons";
import { Card, PageHead, StatusPill, humanize as statusLabel } from "./theme/ui";
import { openReschedule, useScheduleChanged } from "./reschedule";
import { useOpenTarget } from "./admin-links";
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
    [loaded, setLoaded] = useState(false),
    [selectedId, setSelectedId] = useState(
      () => readVisitWork().selectedId || "",
    ),
    [draft, setDraft] = useState<any>(null),
    [quiet, setQuiet] = useState(false),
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
    const { data, error } = await fetchAll<any>(() =>
      db
        .from("visits")
        .select(
          "*,members!inner(first_name,last_name,email,organization_id),properties(address_line1),visit_services!visit_services_visit_id_fkey(*)",
        )
        .eq("members.organization_id", organizationId)
        .order("service_year")
        .order("quarter")
        .order("id"),
    );
    if (error) {
      showToast("Visits could not be loaded.");
      return;
    }
    const list = data || [];
    setVisits(list);
    setLoaded(true);
    const next = preferredId || selectedId;
    selectVisit(
      list.some((v) => v.id === next) ? next : list[0]?.id || "",
      list,
    );
  };
  useScheduleChanged(() => void load());
  // "Open full visit" and "Edit services" links land on that exact visit.
  useOpenTarget("Visits", loaded, (target) => {
    setSearch("");
    if (target.visitId && visits.some((v) => v.id === target.visitId)) return selectVisit(target.visitId);
    if (target.memberId && visits.some((v) => v.member_id === target.memberId)) return chooseMember(target.memberId);
    if (target.visitId || target.memberId) showToast("That member has no visits yet. Add them from the member's Visits tab.");
  });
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
    const delivery = quiet
      ? QUIET_DELIVERY
      : await alertMember({
          event: "visit_changes",
          memberId: draft.member_id,
          change: visitChangeCopy(draft, { ...draft, status: "unscheduled", scheduled_start: null, scheduled_end: null })!,
          portal: { kind: "visit", target_type: "visit", target_id: draft.id },
        });
    showToast(`Visit moved back to Needs scheduling. ${delivery}`);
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
    const delivery =
      draft.status === "completed"
        ? ""
        : quiet
          ? QUIET_DELIVERY
          : await alertMember({
            event: "visit_changes",
            memberId: draft.member_id,
            change: visitRemovedCopy({ visitTitle: draft.title, start: draft.scheduled_start }),
            portal: { kind: "visit" },
          });
    showToast(`Visit deleted from admin and member portal. ${delivery}`.trim());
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
    const change = original ? visitChangeCopy(original, draft) : null;
    const delivery = change && quiet
      ? QUIET_DELIVERY
      : change
      ? await alertMember({
          event: "visit_changes",
          memberId: draft.member_id,
          change,
          portal: { kind: "visit", target_type: "visit", target_id: draft.id },
        })
      : "";
    setSaving(false);
    showToast(
      [
        draft.scheduled_start
          ? "Visit saved. Unscheduled follow-ups were placed three months apart."
          : "Visit saved.",
        delivery,
      ]
        .filter(Boolean)
        .join(" "),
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
    const delivery = await alertMember({
      event: "service_changes",
      memberId: draft.member_id,
      change: serviceAddedCopy({ serviceName: newService.trim(), visitTitle: draft.title, priceDeltaCents: cents }),
      portal: cents ? false : { kind: "visit", target_type: "visit", target_id: draft.id },
    });
    setNewService("");
    setNewServiceDescription("");
    setNewServicePrice("");
    showToast(
      cents
        ? `Service proposed. The member must approve the price change. ${delivery}`
        : `Service added to this member’s plan. ${delivery}`,
    );
    await load(draft.id);
  };
  const removeService = async (id: string) => {
    const removed = draft?.visit_services?.find((x: { id: string }) => x.id === id);
    const { error } = await db.from("visit_services").delete().eq("id", id);
    if (error) showToast("Checklist service could not be removed.");
    else if (draft && removed && draft.status !== "completed") {
      const delivery = await alertMember({
        event: "service_changes",
        memberId: draft.member_id,
        change: serviceRemovedCopy({ serviceName: removed.service_name, visitTitle: draft.title }),
        portal: { kind: "visit", target_type: "visit", target_id: draft.id },
      });
      showToast(`Checklist service removed. ${delivery}`);
    } else showToast("Checklist service removed.");
    await load(draft?.id);
  };
  const publish = async () => {
    if (!draft) return;
    // Unfinished services don't block publishing; the admin confirms, and the
    // member sees them marked as not completed (or moved, if deferred).
    const unfinished = unfinishedServices(draft);
    if (
      draft.status === "completed" &&
      unfinished.length &&
      !window.confirm(
        `These services are not checked off:\n\n${unfinished.map((s) => `• ${s.service_name}`).join("\n")}\n\nPublish anyway? The member will see them marked "Not completed on this visit". Use "Move" on a service to carry it to the next visit instead.`,
      )
    )
      return;
    const { error, delivery } = await publishVisitReport(
      db,
      draft,
      programName,
    );
    if (error) return showToast(error);
    showToast(
      `Service report published to the member. ${delivery || ""}`.trim(),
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
    <section className="ds-page visit-manager">
      <PageHead
        title="Visits & services"
        subtitle="Pick a member and a visit, then schedule it, check off the work, add photos and publish the report."
      />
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
        <>
          <div className="ds-grid-2 ds-visit-grid">
            <VisitDetails
              organizationId={organizationId}
              draft={draft}
              setDraft={setDraft}
              saving={saving}
              save={save}
              quiet={quiet}
              setQuiet={setQuiet}
              resetVisit={resetVisit}
              deleteVisit={deleteVisit}
            />
            <div className="ds-stack">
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
              <Card
                title="Member report"
                meta={
                  draft.report_published_at
                    ? `Published ${new Date(draft.report_published_at).toLocaleString()}`
                    : "Not published yet"
                }
              >
                <div className="ds-card-body">
                  <p className="ds-note">
                    Publishing shares the completed checklist, technician note,
                    recommendation and photos with the member.
                  </p>
                  <div className="ds-form-actions">
                    <button className="ds-btn ds-btn-primary" onClick={publish}>
                      {draft.report_published_at
                        ? "Republish updated report"
                        : "Publish report to member"}
                    </button>
                  </div>
                </div>
              </Card>
            </div>
          </div>
          <ServiceMovementHistory
            memberId={draft.member_id}
            visits={visits.filter((v) => v.member_id === draft.member_id)}
          />
        </>
      ) : (
        <section className="ds-card">
          <div className="ds-empty-state">
            No {programName} visits yet. Visits appear here once a member has
            a signed agreement.
          </div>
        </section>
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
    <section className="ds-card ds-visit-picker">
      <div className="ds-visit-picker-row">
        <label className="ds-field ds-search-field">
          Find member
          <span className="ds-search">
            <input
              type="search"
              placeholder="Search name, email or address"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </span>
        </label>
        <label className="ds-field">
          Member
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
      </div>
      {draft && (
        <div className="ds-visit-tabs" role="tablist" aria-label="Visits">
          {memberVisits.map((v: any) => (
            <button
              key={v.id}
              role="tab"
              aria-selected={draft?.id === v.id}
              className={`ds-visit-tab ${draft?.id === v.id ? "active" : ""}`}
              onClick={() => selectVisit(v.id)}
            >
              <span className="ds-visit-tab-top">
                <b>Visit {v.quarter}{v.calendar_quarter ? ` · Q${v.calendar_quarter}` : ""}</b>
                {v.scheduled_start ? (
                  <StatusPill status={v.status} />
                ) : (
                  <StatusPill status="unscheduled" label="Needs date" tone="warn" />
                )}
              </span>
              <small>{v.title}</small>
              <small>{fmt(v.scheduled_start)}</small>
            </button>
          ))}
        </div>
      )}
      {draft && memberVisits.every((visit: any) => !visit.scheduled_start) && (
        <p className="ds-note ds-picker-help">
          The agreement start date is the initial visit. The second, third and
          fourth visits follow three months apart.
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
  quiet,
  setQuiet,
  resetVisit,
  deleteVisit,
  organizationId,
}: any) {
  return (
    <Card
      title="Visit details"
      meta={`${draft.members?.first_name || ""} ${draft.members?.last_name || ""} · Year ${draft.service_year || 1}, visit ${draft.quarter}`}
      actions={
        !["completed", "cancelled"].includes(draft.status) && (
          <button className="ds-btn ds-btn-sm ds-btn-primary" onClick={() => openReschedule({ kind: "visit", id: draft.id })}>
            {draft.scheduled_start ? "Reschedule" : "Schedule"}
          </button>
        )
      }
    >
      <div className="ds-card-body">
        <div className="ds-form-grid">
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
                  {statusLabel(x)}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Arrival starts">
            <LocalDateTimeInput
              value={draft.scheduled_start}
              onChange={(value) => setDraft({ ...draft, scheduled_start: value })}
            />
          </Field>
          <Field label="Arrival window ends">
            <LocalDateTimeInput
              value={draft.scheduled_end}
              onChange={(value) => setDraft({ ...draft, scheduled_end: value })}
            />
          </Field>
          <Field wide label="Technician">
            <TechnicianSelect
              organizationId={organizationId}
              value={draft.technician_name}
              onChange={(name) => setDraft({ ...draft, technician_name: name })}
            />
          </Field>
          <Field wide label="Preparation instructions for the member">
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
          <Field wide label="Recommendation title">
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
      </div>
      <div style={{ padding: "0 18px 14px" }}>
        <DontNotify checked={quiet} onChange={setQuiet} who={draft.members?.first_name || "the member"} />
      </div>
      <div className="ds-card-foot">
        <div className="ds-item-actions">
          <button type="button" className="ds-btn ds-btn-sm ds-btn-ghost" onClick={resetVisit}>
            Mark as needs a date
          </button>
          <button type="button" className="ds-btn ds-btn-sm ds-btn-ghost ds-danger-text" onClick={deleteVisit}>
            Delete visit
          </button>
        </div>
        <button className="ds-btn ds-btn-primary" disabled={saving} onClick={save}>
          {saving ? "Saving…" : quiet ? "Save" : "Save and notify member"}
        </button>
      </div>
    </Card>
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
  const services = draft.visit_services || [];
  return (
    <Card
      title="Services on this visit"
      meta={`${services.filter((s: any) => s.completed).length} of ${services.length} done`}
    >
      <div className="ds-card-body">
        <div className="ds-task-list">
          {services.map((s: any) => (
            <div key={s.id} className={`ds-task ds-task-edit ${s.completed ? "done" : ""}`}>
              <label className="ds-tick-label">
                <input
                  className="ds-box"
                  aria-label={`Complete ${s.service_name}`}
                  type="checkbox"
                  checked={s.completed}
                  onChange={(e) =>
                    updateService(s, { completed: e.target.checked })
                  }
                />
              </label>
              <span className="ds-task-name">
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
                {s.deferred_reason && (
                  <small>Moved here from another visit · {s.deferred_reason}</small>
                )}
              </span>
              {!s.completed && (
                <button className="ds-btn ds-btn-sm ds-btn-ghost" onClick={() => requestMove(s)}>
                  Move
                </button>
              )}
              <button
                className="ds-btn ds-btn-sm ds-btn-ghost ds-icon-btn"
                aria-label={`Remove ${s.service_name}`}
                onClick={() =>
                  window.confirm(`Remove ${s.service_name} from this visit?`) &&
                  removeService(s.id)
                }
              >
                <Icon name="close" size={16} />
              </button>
            </div>
          ))}
          {!services.length && <p className="ds-note">No services on this visit yet.</p>}
        </div>
        <h3 className="ds-section-title" style={{ marginTop: 20 }}>Add a service</h3>
        <div className="ds-form-grid">
          <Field wide label="From your service library">
            <select defaultValue="" onChange={(e) => choose(e.target.value)}>
              <option value="">Choose a service…</option>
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
          </Field>
          <Field label="Service name">
            <input
              placeholder="e.g. Window cleaning"
              value={newService}
              onChange={(e) => setNewService(e.target.value)}
            />
          </Field>
          <Field label="Price change ($)">
            <input
              type="number"
              step="0.01"
              placeholder="0.00"
              value={newServicePrice}
              onChange={(e) => setNewServicePrice(e.target.value)}
            />
          </Field>
          <Field wide label="Description the member sees">
            <input
              placeholder="Optional"
              value={newServiceDescription}
              onChange={(e) => setNewServiceDescription(e.target.value)}
            />
          </Field>
        </div>
        <div className="ds-form-actions">
          <span className="ds-note" style={{ marginRight: "auto" }}>
            Any price change needs the member&apos;s approval.
          </span>
          <button className="ds-btn" disabled={!newService.trim()} onClick={addService}>
            <Icon name="plus" size={16} />
            {Number(newServicePrice) ? "Send for approval" : "Add service"}
          </button>
        </div>
      </div>
    </Card>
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
    <Card title="Photos" meta={`${photos.length} on this visit`}>
      <div className="ds-card-body">
        <div className="ds-form-grid">
          <Field label="Type">
            <select value={stage} onChange={(e) => setStage(e.target.value)}>
              <option value="before">Before</option>
              <option value="after">After</option>
              <option value="other">Other</option>
            </select>
          </Field>
          <Field label="Area">
            <select value={category} onChange={(e) => setCategory(e.target.value)}>
              {["House", "Roof", "Gutters", "Windows", "Concrete", "Patio", "Fence", "Other"].map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          </Field>
          <Field wide label="Note">
            <input
              placeholder="Optional note for these photos"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </Field>
        </div>
        <div className="ds-form-actions">
          <label className={`ds-btn ds-btn-primary ds-file-btn ${uploading ? "is-disabled" : ""}`}>
            <Icon name="photo" size={16} />
            {uploading ? "Uploading…" : "Add photos"}
            <input
              type="file"
              accept="image/*,.heic,.heif"
              multiple
              disabled={uploading}
              onChange={upload}
            />
          </label>
        </div>
        {photos.length > 0 && (
          <div className="ds-chips">
            {photos.map((p: any) => (
              <span className="ds-chip" key={p.id}>
                <b style={{ textTransform: "capitalize" }}>{p.stage}</b> · {p.category}
                {p.caption ? ` · ${p.caption}` : ""}
              </span>
            ))}
          </div>
        )}
      </div>
    </Card>
  );
}
function Field({ label, wide, children }: any) {
  return (
    <label className={`ds-field ${wide ? "wide" : ""}`}>
      {label}
      {children}
    </label>
  );
}
