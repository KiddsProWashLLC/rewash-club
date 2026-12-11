"use client";
import {useEffect,useState} from "react";
import {supabase as db} from "./supabase";


export default function MemberServiceApprovals({memberId,programName}:{memberId:string;programName:string}){
 const[rows,setRows]=useState<any[]>([]),[working,setWorking]=useState(""),[problem,setProblem]=useState("");
 const load=async()=>{const{data}=await db.from("service_change_requests").select("*").eq("member_id",memberId).eq("status","pending").order("requested_at",{ascending:false});setRows(data||[])};
 useEffect(()=>{void load()},[memberId]);
 const decide=async(id:string,decision:"accepted"|"declined")=>{setWorking(id);setProblem("");const{error}=await db.rpc("respond_service_change",{p_request_id:id,p_decision:decision});setWorking("");if(error){setProblem(error.message||"Your answer could not be saved. Please try again.");return}await load()};
 if(!rows.length)return null;
 return <section className="ds-card mp-approvals"><div className="ds-card-head"><h2>Your approval is needed</h2><span className="ds-card-meta">Changes to your {programName} plan</span></div><div className="ds-list">{rows.map(row=><div className="ds-item mp-approval" key={row.id}><span className="ds-item-body"><b>{row.service_name}</b><small>{row.description||"Added to your plan"}</small></span><strong className="mp-price">{row.price_delta_cents>0?"+":"−"}${(Math.abs(row.price_delta_cents)/100).toFixed(2)}</strong><span className="ds-item-actions"><button className="ds-btn ds-btn-sm ds-btn-ghost" disabled={working===row.id} onClick={()=>decide(row.id,"declined")}>Decline</button><button className="ds-btn ds-btn-sm ds-btn-primary" disabled={working===row.id} onClick={()=>decide(row.id,"accepted")}>{working===row.id?"Saving…":"Approve"}</button></span></div>)}</div>{problem&&<p className="mp-req-error" role="alert">{problem}</p>}</section>
}
