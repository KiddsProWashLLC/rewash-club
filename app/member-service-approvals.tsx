"use client";
import {useEffect,useState} from "react";
import {supabase as db} from "./supabase";
import "./service-commerce.css";

export default function MemberServiceApprovals({memberId,programName}:{memberId:string;programName:string}){
 const[rows,setRows]=useState<any[]>([]),[working,setWorking]=useState("");
 const load=async()=>{const{data}=await db.from("service_change_requests").select("*").eq("member_id",memberId).eq("status","pending").order("requested_at",{ascending:false});setRows(data||[])};
 useEffect(()=>{void load()},[memberId]);
 const decide=async(id:string,decision:"accepted"|"declined")=>{setWorking(id);const{error}=await db.rpc("respond_service_change",{p_request_id:id,p_decision:decision});setWorking("");if(!error)await load()};
 if(!rows.length)return null;
 return <section className="member-approvals"><div><p>PLAN CHANGE APPROVAL</p><h2>Your response is needed</h2><span>Review proposed changes before they become part of your {programName} plan.</span></div>{rows.map(row=><article key={row.id}><div><b>{row.service_name}</b><span>{row.description||"Proposed service-plan addition"}</span><strong>{row.price_delta_cents>0?"+":"−"}${(Math.abs(row.price_delta_cents)/100).toFixed(2)}</strong></div><footer><button disabled={working===row.id} onClick={()=>decide(row.id,"declined")}>Decline</button><button className="approve" disabled={working===row.id} onClick={()=>decide(row.id,"accepted")}>{working===row.id?"Saving…":"Approve change"}</button></footer></article>)}</section>
}
