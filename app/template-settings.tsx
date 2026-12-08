"use client";
import "./template-service-editor.css";
import "./template-schedule-labels.css";
import { useEffect, useState } from "react";
import { supabase as db } from "./supabase";
import { chunk, templateMayFillServices, templateMayRename } from "./plan-helpers";

const lines = (value: string) =>
  value
    .split("\n")
    .map((item) => item.trim())
    .filter(Boolean);

function QuarterServices({
  quarter,
  services,
  onChange,
}: {
  quarter: number;
  services: string[];
  onChange: (services: string[]) => void;
}) {
  const [value, setValue] = useState("");
  const add = () => {
    const name = value.trim();
    if (
      !name ||
      services.some((item) => item.toLowerCase() === name.toLowerCase())
    )
      return;
    onChange([...services, name]);
    setValue("");
  };
  return (
    <div className="template-service-editor">
      <div className="template-service-list">
        {services.map((service, index) => (
          <div key={index} className="editable-template-item">
            <input
              aria-label={`Edit ${service}`}
              value={service}
              onChange={(e) => onChange(services.map((item, i) => i === index ? e.target.value : item))}
              onBlur={(e) => onChange(services.map((item, i) => i === index ? e.target.value.trim() : item).filter(Boolean))}
            />
            <button
              type="button"
              aria-label={`Remove ${service} from quarter ${quarter}`}
              onClick={() => onChange(services.filter((_, i) => i !== index))}
            >
              Remove
            </button>
          </div>
        ))}
        {!services.length && <small>No services added to this visit.</small>}
      </div>
      <div className="template-service-add">
        <input
          value={value}
          placeholder="New service name"
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              add();
            }
          }}
        />
        <button type="button" onClick={add} disabled={!value.trim()}>
          + Add service
        </button>
      </div>
    </div>
  );
}

function EditableList({items,onChange,placeholder}:{items:string[];onChange:(items:string[])=>void;placeholder:string}) {
  const [value,setValue]=useState("");
  const add=()=>{const next=value.trim();if(!next||items.some(item=>item.toLowerCase()===next.toLowerCase()))return;onChange([...items,next]);setValue("")};
  const edit=(index:number,next:string)=>onChange(items.map((item,i)=>i===index?next:item));
  return <div className="template-service-editor"><div className="template-service-list editable-template-list">{items.map((item,index)=><div key={index}><input aria-label={`Edit ${item}`} value={item} onChange={e=>edit(index,e.target.value)} onBlur={e=>edit(index,e.target.value.trim())}/><button type="button" onClick={()=>onChange(items.filter((_,i)=>i!==index))}>Remove</button></div>)}{!items.length&&<small>Nothing added yet.</small>}</div><div className="template-service-add"><input value={value} placeholder={placeholder} onChange={e=>setValue(e.target.value)} onKeyDown={e=>{if(e.key==="Enter"){e.preventDefault();add()}}}/><button type="button" disabled={!value.trim()} onClick={add}>+ Add</button></div></div>
}

export default function TemplateSettings({
  organizationId,
  programName,
  showToast,
}: {
  organizationId: string;
  programName: string;
  showToast: (message: string) => void;
}) {
  const [form, setForm] = useState<any>(null),
    [saving, setSaving] = useState(false),
    [error, setError] = useState("");
  useEffect(() => {
    if (!organizationId) return;
    db.from("organization_templates")
      .select("*")
      .eq("organization_id", organizationId)
      .maybeSingle()
      .then(async (result) => {
        if (result.error) {
          setError(result.error.message);
          return;
        }
        if (result.data) {
          setForm(result.data);
          return;
        }
        const { data, error } = await db
          .from("organization_templates")
          .insert({ organization_id: organizationId })
          .select()
          .single();
        if (error) setError(error.message);
        else setForm(data);
      });
  }, [organizationId]);
  const set = (key: string, value: any) =>
    setForm((current: any) => ({ ...current, [key]: value }));
  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    const cleanForm={...form,rewards:(form.rewards||[]).map((item:string)=>item.trim()).filter(Boolean),included_benefits:(form.included_benefits||[]).map((item:string)=>item.trim()).filter(Boolean),health_categories:(form.health_categories||[]).map((item:string)=>item.trim()).filter(Boolean)};
    const { error } = await db
      .from("organization_templates")
      .upsert({
        ...cleanForm,
        organization_id: organizationId,
        updated_at: new Date().toISOString(),
      });
    if (error) {
      setSaving(false);
      return setError(error.message);
    }
    setForm(cleanForm);
    const { data: memberRows, error: memberError } = await db.from("members").select("id,properties(id)").eq("organization_id", organizationId);
    if (memberError) {
      setSaving(false);
      return setError(`Template saved, but member profiles could not be checked: ${memberError.message}`);
    }
    const memberIds = (memberRows || []).map((member: any) => member.id);
    const problems: string[] = [];
    for (const ids of chunk(memberIds)) {
      // Only unsent drafts follow the template. Sent or accepted agreements keep the terms the customer saw.
      const { error: agreementError } = await db.from("service_agreements").update({terms:cleanForm.agreement_terms,included_benefits:cleanForm.included_benefits,updated_at:new Date().toISOString()}).in("member_id",ids).eq("status","draft");
      if (agreementError) problems.push(`draft agreements: ${agreementError.message}`);
      const { data: visitRows, error: visitError } = await db.from("visits").select("id,quarter,status,title,visit_services!visit_services_visit_id_fkey(id)").in("member_id", ids);
      if (visitError) { problems.push(`visits: ${visitError.message}`); continue; }
      for (const visit of visitRows || []) {
        if (!templateMayRename(visit)) continue;
        const title = form.visit_titles?.[visit.quarter - 1] || `Visit ${visit.quarter}`;
        if (visit.title !== title) {
          const { error: titleError } = await db.from("visits").update({ title, updated_at: new Date().toISOString() }).eq("id", visit.id);
          if (titleError) problems.push(`visit title: ${titleError.message}`);
        }
        // Never replace an existing checklist: it may hold priced add-ons, moved services or field checkmarks.
        const services = form.visit_services?.[String(visit.quarter)] || [];
        if (services.length && templateMayFillServices(visit, (visit.visit_services || []).length)) {
          const { error: serviceError } = await db.from("visit_services").insert(services.map((service_name: string, sort_order: number) => ({ visit_id: visit.id, service_name, sort_order, completed: false })));
          if (serviceError) problems.push(`visit services: ${serviceError.message}`);
        }
      }
    }
    for (const member of memberRows || []) {
      const propertyId = member.properties?.[0]?.id;
      if (!propertyId) continue;
      const { data: current } = await db.from("home_health_items").select("id,sort_order").eq("property_id", propertyId);
      for (let index = 0; index < (form.health_categories || []).length; index++) {
        const existing = current?.find((item: any) => item.sort_order === index);
        if (existing) {
          const { error: healthError } = await db.from("home_health_items").update({ label: form.health_categories[index] }).eq("id", existing.id);
          if (healthError) problems.push(`home health: ${healthError.message}`);
        }
      }
    }
    setSaving(false);
    if (problems.length) return setError(`Template saved, but some member records could not be updated (${problems.length}): ${problems[0]}`);
    setError("");
    showToast(`${programName} template saved. Existing visit checklists were left as they are.`);
  };
  if (!form)
    return (
      <section className="template-settings">
        <p className="eyebrow">COMPANY TEMPLATE</p>
        <h1>{error || "Loading starter template…"}</h1>
      </section>
    );
  return (
    <section className="template-settings">
      <div className="section-heading">
        <div>
          <p className="eyebrow">REWASH CLUB · COMPANY TEMPLATE</p>
          <h1>Build your service-plan playbook.</h1>
          <p>
            Changes apply to new agreements, draft agreements, and visits that have no checklist yet. Existing visit checklists are never replaced, so add-ons and field work are kept.
            Completed visit history stays intact.
          </p>
        </div>
        <span className="saas-badge">{programName.toUpperCase()}</span>
      </div>
      <form onSubmit={save}>
        <div className="template-grid">
          <article>
            <p>01 · QUARTERLY VISITS</p>
            <h2>Visit names and services</h2>
            <div className="template-schedule-labels">
              <div>
                <b>Schedule labels</b>
                <small>
                  Optional: keep Q1–Q4 or use names such as Spring, Summer,
                  Fall, and Winter.
                </small>
              </div>
              {[0, 1, 2, 3].map((index) => (
                <label key={index}>
                  Visit {index + 1}
                  <input
                    value={
                      form.visit_services?._labels?.[index] || `Q${index + 1}`
                    }
                    onChange={(e) => {
                      const labels = [
                        ...(form.visit_services?._labels || [
                          "Q1",
                          "Q2",
                          "Q3",
                          "Q4",
                        ]),
                      ];
                      labels[index] = e.target.value;
                      set("visit_services", {
                        ...form.visit_services,
                        _labels: labels,
                      });
                    }}
                  />
                </label>
              ))}
              <button
                type="button"
                onClick={() =>
                  set("visit_services", {
                    ...form.visit_services,
                    _labels: ["Q1", "Q2", "Q3", "Q4"],
                  })
                }
              >
                Reset to Q1–Q4
              </button>
            </div>
            {[0, 1, 2, 3].map((index) => {
              const quarter = String(index + 1),
                label = form.visit_services?._labels?.[index] || `Q${quarter}`;
              return (
                <div className="template-visit" key={quarter}>
                  <label>
                    {label} visit title
                    <input
                      value={form.visit_titles?.[index] || ""}
                      onChange={(e) => {
                        const next = [...(form.visit_titles || [])];
                        next[index] = e.target.value;
                        set("visit_titles", next);
                      }}
                    />
                  </label>
                  <label>
                    Included services{" "}
                    <small>Add or remove services for {label}</small>
                    <QuarterServices
                      quarter={index + 1}
                      services={form.visit_services?.[quarter] || []}
                      onChange={(services) =>
                        set("visit_services", {
                          ...form.visit_services,
                          [quarter]: services,
                        })
                      }
                    />
                  </label>
                </div>
              );
            })}
          </article>
          <article>
            <p>02 · MEMBER BENEFITS</p>
            <h2>Touch-ups and rewards</h2>
            <div className="template-pair">
              <label>
                Touch-ups per month
                <input
                  type="number"
                  min="0"
                  max="12"
                  value={form.touchup_limit_per_month}
                  onChange={(e) =>
                    set("touchup_limit_per_month", Number(e.target.value))
                  }
                />
              </label>
              <label>
                Time allowance (minutes)
                <input
                  type="number"
                  min="15"
                  max="480"
                  step="15"
                  value={form.touchup_duration_minutes}
                  onChange={(e) =>
                    set("touchup_duration_minutes", Number(e.target.value))
                  }
                />
              </label>
            </div>
            <label>
              Included benefits
              <EditableList items={form.included_benefits || []} onChange={items=>set("included_benefits",items)} placeholder="New member benefit" />
            </label>
            <label>
              Rewards
              <EditableList items={form.rewards || []} onChange={items=>set("rewards",items)} placeholder="New member reward" />
            </label>
          </article>
          <article>
            <p>03 · AGREEMENT</p>
            <h2>Default customer terms</h2>
            <label>
              Agreement terms
              <textarea
                rows={16}
                value={form.agreement_terms || ""}
                onChange={(e) => set("agreement_terms", e.target.value)}
              />
            </label>
          </article>
          <article>
            <p>04 · PROPERTY HEALTH</p>
            <h2>Assessment categories</h2>
            <label>
              Six member-facing areas <small>{(form.health_categories || []).length} of 6 added</small>
              <EditableList items={form.health_categories || []} onChange={items=>set("health_categories",items.slice(0,6))} placeholder={(form.health_categories || []).length>=6?"Remove an area before adding another":"New assessment area"} />
            </label>
            <div className="template-note">
              Keep six categories so the overall property score remains an even
              average.
            </div>
          </article>
        </div>
        {error && <div className="auth-error">{error}</div>}
        <div className="template-save">
          <span>Changes apply to new visits and draft agreements. Existing checklists stay as they are.</span>
          <button className="primary" disabled={saving}>
            {saving ? "Saving template…" : "Save company template"}
          </button>
        </div>
      </form>
    </section>
  );
}
