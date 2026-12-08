"use client";
import {useEffect,useState} from "react";
import {supabase as db} from "./supabase";
import {Icon} from "./theme/icons";

export type CatalogService={id:string;name:string;description:string|null;base_price_cents:number;active:boolean};
export default function ServiceLibrary({organizationId,showToast,onChange}:{organizationId:string;showToast:(s:string)=>void;onChange:(rows:CatalogService[])=>void}){
 const[rows,setRows]=useState<CatalogService[]>([]),[name,setName]=useState(""),[description,setDescription]=useState(""),[price,setPrice]=useState(""),[saving,setSaving]=useState(false);
 const load=async()=>{const{data,error}=await db.from("organization_service_catalog").select("*").eq("organization_id",organizationId).order("name");if(error)return showToast("Service library could not be loaded.");const next=(data||[]) as CatalogService[];setRows(next);onChange(next)};
 useEffect(()=>{if(organizationId)void load()},[organizationId]);
 const add=async()=>{if(!name.trim())return;setSaving(true);const cents=Math.round((Number(price)||0)*100),{error}=await db.from("organization_service_catalog").insert({organization_id:organizationId,name:name.trim(),description:description.trim()||null,base_price_cents:cents});setSaving(false);if(error)return showToast(error.code==="23505"?"That service is already in your library.":"Service could not be saved.");setName("");setDescription("");setPrice("");showToast("Service added to the company library.");await load()};
 const remove=async(row:CatalogService)=>{if(!window.confirm(`Remove ${row.name} from the company library? Existing member visits will not change.`))return;const{error}=await db.from("organization_service_catalog").delete().eq("id",row.id);if(error)return showToast("Service could not be removed.");showToast("Service removed from the library. Existing plans were preserved.");await load()};
 const suggest=(serviceName:string,copy:string)=>{setName(serviceName);setDescription(copy);setPrice("")};
 const money=(c:number)=>c?`$${(c/100).toFixed(2)}`:"Included";
 return <div className="ds-grid-2 ds-library">
  <section className="ds-card"><div className="ds-card-head"><h2>Your services</h2><span className="ds-card-meta">{rows.length} saved</span></div>
   {rows.length?<div className="ds-table-wrap"><table className="ds-table"><thead><tr><th>Service</th><th className="ds-num">Price</th><th aria-label="Actions"/></tr></thead><tbody>{rows.map(row=><tr key={row.id}><td><b>{row.name}</b><span className="ds-cell-sub">{row.description||"No description"}</span></td><td className="ds-num">{money(row.base_price_cents)}</td><td style={{width:44}}><button className="ds-btn ds-btn-sm ds-btn-ghost ds-icon-btn" aria-label={`Remove ${row.name}`} onClick={()=>remove(row)}><Icon name="close" size={16}/></button></td></tr>)}</tbody></table></div>
   :<div className="ds-empty-state"><b>No services yet</b><br/>Start with a common one:<div className="ds-chips" style={{justifyContent:"center",marginTop:12}}>{[["Window cleaning","Exterior or interior window cleaning"],["Gutter cleaning","Inside gutter cleaning and debris removal"],["House wash","Soft wash for exterior siding and trim"]].map(([n,c])=><button key={n} className="ds-btn ds-btn-sm" onClick={()=>suggest(n,c)}><Icon name="plus" size={14}/>{n}</button>)}</div></div>}
  </section>
  <section className="ds-card"><div className="ds-card-head"><h2>Add a service</h2></div><div className="ds-card-body">
   <p className="ds-note" style={{marginBottom:14}}>Save a service once, then add it to any visit or agreement. The price is only used when you propose a paid change to a plan.</p>
   <div className="ds-form-grid">
    <label className="ds-field wide">Service name<input placeholder="e.g. Window cleaning" value={name} onChange={e=>setName(e.target.value)}/></label>
    <label className="ds-field wide">Short description<input placeholder="What the member sees" value={description} onChange={e=>setDescription(e.target.value)}/></label>
    <label className="ds-field">Price ($)<input type="number" min="0" step="0.01" placeholder="0.00" value={price} onChange={e=>setPrice(e.target.value)}/></label>
   </div>
   <div className="ds-form-actions"><button className="ds-btn ds-btn-primary" disabled={saving||!name.trim()} onClick={add}>{saving?"Saving…":"Add to services"}</button></div>
  </div></section>
 </div>
}
