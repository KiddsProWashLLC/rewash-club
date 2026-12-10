"use client";
import {useEffect,useMemo,useState} from "react";
import {supabase as db} from "./supabase";
import {Card,PageHead} from "./theme/ui";
import { useOpenTarget } from "./admin-links";
const AREAS=["Siding","Roof","Gutters","Concrete","Windows","Deck / Fence"];
export default function HealthAdmin({organizationId,showToast}:{organizationId:string;showToast:(s:string)=>void}){
 const[members,setMembers]=useState<any[]>([]),[memberId,setMemberId]=useState(""),[search,setSearch]=useState(""),[property,setProperty]=useState<any>(null),[items,setItems]=useState<any[]>([]),[areas,setAreas]=useState<string[]>(AREAS),[form,setForm]=useState({summary:"",watch_title:"",watch_note:""}),[loaded,setLoaded]=useState(false);
 const average=useMemo(()=>items.length?Math.round(items.reduce((sum,x)=>sum+(Number(x.score)||0),0)/items.length):0,[items]);
 useEffect(()=>{Promise.all([db.from("members").select("*,properties(*)").eq("organization_id",organizationId).order("created_at",{ascending:false}),db.from("organization_templates").select("health_categories").eq("organization_id",organizationId).maybeSingle()]).then(([m,t])=>{const next=t.data?.health_categories?.length===6?t.data.health_categories:AREAS;setAreas(next);const list=(m.data||[]).filter((x:any)=>x.customer_type!=="one_time");setMembers(list);if(list[0])setMemberId(list[0].id);setLoaded(true)})},[organizationId]);
 useOpenTarget("Home Health",loaded,target=>{if(target.memberId&&members.some(m=>m.id===target.memberId)){setSearch("");setMemberId(target.memberId)}});
 useEffect(()=>{const member=members.find(m=>m.id===memberId),p=member?.properties?.[0];setProperty(p||null);setForm({summary:p?.health_summary||"",watch_title:p?.watch_title||"",watch_note:p?.watch_note||""});if(p)db.from("home_health_items").select("*").eq("property_id",p.id).order("sort_order").then(({data})=>setItems(areas.map((label,i)=>data?.find((row:any)=>row.label===label)||{label,score:0,note:"",sort_order:i})));else setItems([])},[memberId,members,areas]);
 const save=async(e:React.FormEvent)=>{e.preventDefault();if(!property)return;const name=members.find(m=>m.id===memberId),{error}=await db.from("properties").update({home_health:average,health_summary:form.summary||null,watch_title:form.watch_title||null,watch_note:form.watch_note||null}).eq("id",property.id);if(!error)await db.from("home_health_items").upsert(items.map((x,i)=>({property_id:property.id,label:x.label,score:Number(x.score)||0,note:x.note||null,sort_order:i})),{onConflict:"property_id,label"});showToast(error?"Home Health could not be saved.":`Home Health saved for ${name?.first_name} ${name?.last_name} with an overall score of ${average}.`)};
 const selected=members.find(m=>m.id===memberId),filtered=members.filter(m=>`${m.first_name} ${m.last_name} ${m.email} ${m.properties?.[0]?.address_line1||""}`.toLowerCase().includes(search.toLowerCase())),rating=average>=90?"Excellent":average>=75?"Good":average>=60?"Fair":average>0?"Needs attention":"Not assessed";
 const tone=average>=75?"ok":average>=60?"warn":average>0?"bad":"idle";
 return <section className="ds-page health-page">
  <PageHead title="Home health" subtitle="Score six exterior areas. The overall score is the average, and members see it in their portal."/>
  <section className="ds-card ds-visit-picker"><div className="ds-visit-picker-row">
   <label className="ds-field">Find member<span className="ds-search"><input type="search" placeholder="Search name, email or address" value={search} onChange={e=>setSearch(e.target.value)}/></span></label>
   <label className="ds-field">Member<select value={memberId} onChange={e=>setMemberId(e.target.value)}>{filtered.map(m=><option value={m.id} key={m.id}>{m.last_name}, {m.first_name} · {m.properties?.[0]?.address_line1||m.email}</option>)}</select></label>
  </div></section>
  {property?<form className="ds-health-grid" onSubmit={save}>
   <Card title="Overall score" meta={selected?.properties?.[0]?.address_line1}>
    <div className="ds-card-body ds-health-overall">
     <div className={`ds-ring ds-ring-${tone}`} style={{"--score":average} as React.CSSProperties}><span><strong>{average}</strong><small>of 100</small></span></div>
     <b className="ds-health-rating">{rating}</b>
     <p className="ds-note">Live average of all six areas.</p>
     <label className="ds-field" style={{width:"100%",textAlign:"left"}}>Assessment summary<textarea rows={4} value={form.summary} onChange={e=>setForm({...form,summary:e.target.value})}/></label>
    </div>
   </Card>
   <Card title="Condition by area">
    <div className="ds-list">{items.map((item,i)=><div className="ds-item ds-area-row" key={item.label}>
     <div className="ds-area-top"><b>{item.label}</b><span className={`ds-area-score ${item.score>=75?"ok":item.score>=60?"warn":item.score>0?"bad":""}`}>{item.score}</span></div>
     <input className="ds-range" aria-label={`${item.label} score`} type="range" min="0" max="100" value={item.score} style={{"--val":`${item.score}%`} as React.CSSProperties} onChange={e=>setItems(items.map((x,n)=>n===i?{...x,score:Number(e.target.value)}:x))}/>
     <input aria-label={`${item.label} note`} placeholder="Optional note" value={item.note||""} onChange={e=>setItems(items.map((x,n)=>n===i?{...x,note:e.target.value}:x))}/>
    </div>)}</div>
   </Card>
   <Card title="Something we're watching">
    <div className="ds-card-body"><div className="ds-form-grid">
     <label className="ds-field wide">Title<input placeholder="e.g. North side gutter is pulling away" value={form.watch_title} onChange={e=>setForm({...form,watch_title:e.target.value})}/></label>
     <label className="ds-field wide">Note the member sees<textarea rows={5} value={form.watch_note} onChange={e=>setForm({...form,watch_note:e.target.value})}/></label>
    </div></div>
   </Card>
   <div className="ds-card ds-card-foot ds-health-save"><span className="ds-note">Publishing a score of <b>{average}/100</b> to {selected?.first_name||"this member"}&apos;s portal.</span><button className="ds-btn ds-btn-primary">Save and publish</button></div>
  </form>:<section className="ds-card"><div className="ds-empty-state">This member doesn&apos;t have a property yet. Add one from their member page.</div></section>}
 </section>
}
