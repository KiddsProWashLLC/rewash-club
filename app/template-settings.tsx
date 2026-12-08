"use client";
import { useEffect, useState } from "react";
import { supabase as db } from "./supabase";
import { Icon } from "./theme/icons";


function QuarterServices({
  quarter,
  services,
  onChange,
}: {
  quarter: number;
  services: string[];
  onChange: (services: string[]) => void;
}) {
  return <EditableList items={services} onChange={onChange} placeholder="Add a service" label={`visit ${quarter}`} />;
}

function EditableList({items,onChange,placeholder,label=""}:{items:string[];onChange:(items:string[])=>void;placeholder:string;label?:string}) {
  const [value,setValue]=useState("");
  const add=()=>{const next=value.trim();if(!next||items.some(item=>item.toLowerCase()===next.toLowerCase()))return;onChange([...items,next]);setValue("")};
  const edit=(index:number,next:string)=>onChange(items.map((item,i)=>i===index?next:item));
  return <div className="ds-edit-list">
    {items.map((item,index)=><div className="ds-edit-row" key={index}><input aria-label={`Edit ${item}`} value={item} onChange={e=>edit(index,e.target.value)} onBlur={e=>onChange(items.map((x,i)=>i===index?e.target.value.trim():x).filter(Boolean))}/><button type="button" className="ds-btn ds-btn-sm ds-btn-ghost ds-icon-btn" aria-label={`Remove ${item}${label?` from ${label}`:""}`} onClick={()=>onChange(items.filter((_,i)=>i!==index))}><Icon name="close" size={14}/></button></div>)}
    {!items.length&&<p className="ds-note" style={{padding:"6px 2px"}}>Nothing added yet.</p>}
    <div className="ds-edit-add"><input value={value} placeholder={placeholder} aria-label={placeholder} onChange={e=>setValue(e.target.value)} onKeyDown={e=>{if(e.key==="Enter"){e.preventDefault();add()}}}/><button type="button" className="ds-btn ds-btn-sm" disabled={!value.trim()} onClick={add}><Icon name="plus" size={14}/>Add</button></div>
  </div>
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
    setSaving(false);
    if (error) return setError(error.message);
    setForm(cleanForm);
    const { data: memberRows } = await db.from("members").select("id,properties(id)").eq("organization_id", organizationId);
    const memberIds = (memberRows || []).map((member: any) => member.id);
    if (memberIds.length) {
      const { error: agreementError } = await db.from("service_agreements").update({terms:cleanForm.agreement_terms,included_benefits:cleanForm.included_benefits,updated_at:new Date().toISOString()}).in("member_id",memberIds).eq("status","draft");
      if(agreementError){setError(`Template saved, but draft agreements could not be updated: ${agreementError.message}`);return}
      const { data: visitRows } = await db.from("visits").select("id,quarter,status").in("member_id", memberIds);
      for (const visit of visitRows || []) {
        const services = form.visit_services?.[String(visit.quarter)] || [];
        await db.from("visits").update({ title: form.visit_titles?.[visit.quarter - 1] || `Visit ${visit.quarter}`, updated_at: new Date().toISOString() }).eq("id", visit.id);
        if (!["completed", "cancelled"].includes(visit.status)) {
          await db.from("visit_services").delete().eq("visit_id", visit.id);
          if (services.length) await db.from("visit_services").insert(services.map((service_name: string, sort_order: number) => ({ visit_id: visit.id, service_name, sort_order, completed: false })));
        }
      }
      for (const member of memberRows || []) {
        const propertyId = member.properties?.[0]?.id;
        if (!propertyId) continue;
        const { data: current } = await db.from("home_health_items").select("id,sort_order").eq("property_id", propertyId);
        for (let index = 0; index < (form.health_categories || []).length; index++) {
          const existing = current?.find((item: any) => item.sort_order === index);
          if (existing) await db.from("home_health_items").update({ label: form.health_categories[index] }).eq("id", existing.id);
        }
      }
    }
    setError("");
    showToast(`${programName} template saved and active profiles updated`);
  };
  if (!form)
    return (
      <section className="ds-card"><div className="ds-empty-state">{error || "Loading your template…"}</div></section>
    );
  const labels = form.visit_services?._labels || ["Q1", "Q2", "Q3", "Q4"];
  return (
    <form className="ds-stack" onSubmit={save}>
      <p className="ds-note">This is the starting point for every new {programName} agreement. Saving updates open member visits too. Completed visits stay as they were.</p>
      <section className="ds-card">
        <div className="ds-card-head"><h2>Visits</h2><span className="ds-card-meta">Four visits a year, with the services done on each</span>
          <div className="ds-card-actions"><button type="button" className="ds-btn ds-btn-sm ds-btn-ghost" onClick={() => set("visit_services", { ...form.visit_services, _labels: ["Q1", "Q2", "Q3", "Q4"] })}>Reset labels to Q1–Q4</button></div>
        </div>
        <div className="ds-card-body ds-visit-cols">
          {[0, 1, 2, 3].map((index) => {
            const quarter = String(index + 1);
            return (
              <div className="ds-visit-col" key={quarter}>
                <div className="ds-form-grid" style={{ gridTemplateColumns: "88px 1fr" }}>
                  <label className="ds-field">Label
                    <input value={labels[index] || `Q${quarter}`} onChange={(e) => { const next = [...labels]; next[index] = e.target.value; set("visit_services", { ...form.visit_services, _labels: next }); }} />
                  </label>
                  <label className="ds-field">Visit title
                    <input value={form.visit_titles?.[index] || ""} onChange={(e) => { const next = [...(form.visit_titles || [])]; next[index] = e.target.value; set("visit_titles", next); }} />
                  </label>
                </div>
                <div className="ds-field" style={{ marginTop: 12 }}>Services
                  <QuarterServices quarter={index + 1} services={form.visit_services?.[quarter] || []} onChange={(services) => set("visit_services", { ...form.visit_services, [quarter]: services })} />
                </div>
              </div>
            );
          })}
        </div>
      </section>
      <div className="ds-grid-2">
        <section className="ds-card">
          <div className="ds-card-head"><h2>Member benefits</h2></div>
          <div className="ds-card-body">
            <div className="ds-form-grid">
              <label className="ds-field">Touch-ups per month<input type="number" min="0" max="12" value={form.touchup_limit_per_month} onChange={(e) => set("touchup_limit_per_month", Number(e.target.value))} /></label>
              <label className="ds-field">Time per touch-up (minutes)<input type="number" min="15" max="480" step="15" value={form.touchup_duration_minutes} onChange={(e) => set("touchup_duration_minutes", Number(e.target.value))} /></label>
            </div>
            <div className="ds-field" style={{ marginTop: 16 }}>Included benefits<EditableList items={form.included_benefits || []} onChange={(items) => set("included_benefits", items)} placeholder="Add a benefit" /></div>
            <div className="ds-field" style={{ marginTop: 16 }}>Rewards<EditableList items={form.rewards || []} onChange={(items) => set("rewards", items)} placeholder="Add a reward" /></div>
          </div>
        </section>
        <div className="ds-stack">
          <section className="ds-card">
            <div className="ds-card-head"><h2>Home health areas</h2><span className="ds-card-meta">{(form.health_categories || []).length} of 6</span></div>
            <div className="ds-card-body">
              <EditableList items={form.health_categories || []} onChange={(items) => set("health_categories", items.slice(0, 6))} placeholder={(form.health_categories || []).length >= 6 ? "Remove an area to add another" : "Add an area"} />
              <p className="ds-note" style={{ marginTop: 10 }}>Keep six areas so the overall score stays an even average.</p>
            </div>
          </section>
          <section className="ds-card">
            <div className="ds-card-head"><h2>Default agreement terms</h2></div>
            <div className="ds-card-body"><textarea aria-label="Agreement terms" rows={12} value={form.agreement_terms || ""} onChange={(e) => set("agreement_terms", e.target.value)} /></div>
          </section>
        </div>
      </div>
      {error && <div className="ds-alert-bad">{error}</div>}
      <div className="ds-card ds-card-foot ds-health-save ds-sticky-save">
        <span className="ds-note">Saving updates open visits and what members see.</span>
        <button className="ds-btn ds-btn-primary" disabled={saving}>{saving ? "Saving…" : "Save template"}</button>
      </div>
    </form>
  );
}
