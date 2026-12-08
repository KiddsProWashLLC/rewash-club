"use client";
import {useEffect,useState} from "react";
import {supabase as db} from "./supabase";
import "./service-commerce.css";
import {Icon} from "./theme/icons";

export default function ServiceMovementHistory({memberId,visits,memberView=false}:{memberId:string;visits:any[];memberView?:boolean}){
 const[rows,setRows]=useState<any[]>([]);useEffect(()=>{db.from("service_movement_history").select("*").eq("member_id",memberId).order("moved_at",{ascending:false}).then(({data})=>setRows(data||[]))},[memberId,visits]);
 if(!rows.length)return null;const name=(id:string)=>{const v=visits.find(x=>x.id===id);return v?`Q${v.quarter} · ${v.title}`:"Earlier visit"};
 if(!memberView)return <section className="ds-card"><div className="ds-card-head"><h2>Moved services</h2><span className="ds-card-meta">Work deferred from one visit to another</span></div><div className="ds-list">{rows.map(row=><div className="ds-item ds-history-row" key={row.id}><span className="ds-icon-tile"><Icon name="switch" size={16}/></span><span className="ds-item-body"><b>{row.service_name}</b><small>{name(row.from_visit_id)} → {name(row.to_visit_id)}{row.reason?` · ${row.reason}`:""}</small></span><time>{new Date(row.moved_at).toLocaleDateString()}</time></div>)}</div></section>;
 return <article className={memberView?"live-card movement-history":"visit-editor-card movement-history"}><div className={memberView?"live-card-head":"visit-editor-head"}><div><p>SERVICE MOVEMENT HISTORY</p><h2>Deferred work timeline</h2></div></div>{rows.map(row=><div className="movement-row" key={row.id}><i>↪</i><span><b>{row.service_name}</b><small>{name(row.from_visit_id)} → {name(row.to_visit_id)}</small><em>{row.reason}</em></span><time>{new Date(row.moved_at).toLocaleDateString()}</time></div>)}</article>
}
