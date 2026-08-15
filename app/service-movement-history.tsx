"use client";
import {useEffect,useState} from "react";
import {supabase as db} from "./supabase";
import "./service-commerce.css";

export default function ServiceMovementHistory({memberId,visits,memberView=false}:{memberId:string;visits:any[];memberView?:boolean}){
 const[rows,setRows]=useState<any[]>([]);useEffect(()=>{db.from("service_movement_history").select("*").eq("member_id",memberId).order("moved_at",{ascending:false}).then(({data})=>setRows(data||[]))},[memberId,visits]);
 if(!rows.length)return null;const name=(id:string)=>{const v=visits.find(x=>x.id===id);return v?`Q${v.quarter} · ${v.title}`:"Earlier visit"};
 return <article className={memberView?"live-card movement-history":"visit-editor-card movement-history"}><div className={memberView?"live-card-head":"visit-editor-head"}><div><p>SERVICE MOVEMENT HISTORY</p><h2>Deferred work timeline</h2></div></div>{rows.map(row=><div className="movement-row" key={row.id}><i>↪</i><span><b>{row.service_name}</b><small>{name(row.from_visit_id)} → {name(row.to_visit_id)}</small><em>{row.reason}</em></span><time>{new Date(row.moved_at).toLocaleDateString()}</time></div>)}</article>
}
