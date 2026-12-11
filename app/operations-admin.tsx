"use client";
import { zoneLabel } from "./company-time.mjs";
import {useEffect,useMemo,useState} from "react";
import {supabase as db} from "./supabase";
import {Icon} from "./theme/icons";
import {Empty,PageHead,Stat,StatusPill,initialsOf} from "./theme/ui";
import TouchupAdminCard from "./touchup-admin-card";
import {formatCareDateTime} from "./local-date-time-input";
import { useScheduleChanged } from "./reschedule";
import { useOpenTarget } from "./admin-links";

const fmt=(d:string)=>d?new Date(d).toLocaleString([], {month:"short",day:"numeric",hour:"numeric",minute:"2-digit"}):"—";

export default function OperationsAdmin({organizationId,showToast,programName="Service Plan",companyName="Company"}:{organizationId:string;showToast:(s:string)=>void;programName?:string;companyName?:string}){
 const[tab,setTab]=useState("Touch-Ups"),[touches,setTouches]=useState<any[]>([]),[messages,setMessages]=useState<any[]>([]),[selectedMember,setSelectedMember]=useState(""),[reply,setReply]=useState(""),[loading,setLoading]=useState(true),[visitTechs,setVisitTechs]=useState<string[]>([]);
 const load=async()=>{const[t,m]=await Promise.all([db.from("touchup_requests").select("*,members!inner(first_name,last_name,email,organization_id),properties(address_line1)").eq("members.organization_id",organizationId).order("created_at",{ascending:false}),db.from("messages").select("*,members!inner(first_name,last_name,email,organization_id)").eq("members.organization_id",organizationId).eq("channel","portal").order("created_at",{ascending:true})]);setTouches(t.data||[]);setMessages(m.data||[]);setLoading(false);if(!selectedMember){const unread=(m.data||[]).find((x:any)=>x.sender_type==="member"&&!x.read_at);setSelectedMember(unread?.member_id||(m.data||[]).at(-1)?.member_id||"")}};
 useEffect(()=>{void db.from("visits").select("technician_name,members!inner(organization_id)").eq("members.organization_id",organizationId).not("technician_name","is",null).limit(500).then(({data})=>setVisitTechs((data||[]).map((v:any)=>String(v.technician_name).trim()).filter(Boolean)))},[organizationId]);
 useScheduleChanged(()=>void load());
 // Links land on one touch-up (or that member's newest open one), or on that member's messages.
 const[focusId,setFocusId]=useState("");
 useOpenTarget("Operations",!loading,target=>{if(target.tab==="Messages"){setTab("Messages");if(target.memberId)void openConversation(target.memberId);return}const mine=touches.filter(t=>t.member_id===target.memberId),pick=touches.find(t=>t.id===target.touchupId)||mine.find(t=>!["completed","declined"].includes(t.status))||mine[0];setTab("Touch-Ups");if(pick)setFocusId(pick.id);else if(target.memberId)showToast("That member has no touch-up requests.")});
 useEffect(()=>{if(!focusId)return;const el=document.getElementById(`touchup-${focusId}`);el?.scrollIntoView({behavior:"smooth",block:"start"});const timer=setTimeout(()=>setFocusId(""),4000);return()=>clearTimeout(timer)},[focusId]);
 useEffect(()=>{void load();const channel=db.channel("admin-operations").on("postgres_changes",{event:"*",schema:"public",table:"touchup_requests"},()=>void load()).on("postgres_changes",{event:"*",schema:"public",table:"messages"},()=>void load()).subscribe();return()=>{void db.removeChannel(channel)}},[]);
 const conversations=useMemo(()=>{const map=new Map<string,any>();messages.forEach(m=>{const c=map.get(m.member_id)||{member_id:m.member_id,member:m.members,items:[],unread:0,last:m};c.items.push(m);c.last=m;if(m.sender_type==="member"&&!m.read_at)c.unread++;map.set(m.member_id,c)});return [...map.values()].sort((a,b)=>String(b.last.created_at).localeCompare(String(a.last.created_at)))},[messages]);
 const active=conversations.find(c=>c.member_id===selectedMember);
 const openConversation=async(id:string)=>{setSelectedMember(id);await db.from("messages").update({read_at:new Date().toISOString()}).eq("member_id",id).eq("sender_type","member").is("read_at",null);void load()};
 const send=async(e:React.FormEvent)=>{e.preventDefault();if(!active||!reply.trim())return;const body=reply.trim(),{error}=await db.from("messages").insert({member_id:active.member_id,organization_id:organizationId,sender_type:"staff",body});if(error)return showToast("Reply could not be sent.");await db.from("notifications").insert({member_id:active.member_id,title:`New message from your ${programName} team`,body,kind:"message",target_type:"message"});setReply("");showToast("Reply sent to the member portal.");void load()};
 const technicians=useMemo(()=>[...new Set([...visitTechs,...touches.map(t=>String(t.assigned_staff_name||"").trim()).filter(Boolean)])].sort(),[visitTechs,touches]);
 const when=(t:any)=>`${formatCareDateTime(t.scheduled_start,{weekday:"short",month:"short",day:"numeric",hour:"numeric",minute:"2-digit"})}${t.scheduled_end?` to ${formatCareDateTime(t.scheduled_end,{hour:"numeric",minute:"2-digit"})}`:""} ${zoneLabel()}`;
 const needsScheduling=touches.filter(t=>["received","reviewing","approved"].includes(t.status)&&!t.scheduled_start).length;
 const openTouches=touches.filter(t=>!["completed","declined"].includes(t.status));
 const unread=messages.filter(m=>m.sender_type==="member"&&!m.read_at).length;
 const name=(m:any)=>`${m?.first_name||""} ${m?.last_name||""}`.trim()||"Member";
 return <section className="ds-page operations-page">
  <PageHead title="Touch-ups" subtitle="Every member request and portal conversation in one live queue."/>
  <div className="ds-stats">
   <Stat label="Open touch-ups" value={openTouches.length} tone={openTouches.length?"warn":undefined} onClick={()=>setTab("Touch-Ups")}/>
   <Stat label="Need scheduling" value={needsScheduling} sub="Open requests without a date" tone={needsScheduling?"warn":undefined} onClick={()=>setTab("Touch-Ups")}/>
   <Stat label="Completed" value={touches.filter(t=>t.status==="completed").length} tone="ok"/>
   <Stat label="Unread messages" value={unread} tone={unread?"info":undefined} onClick={()=>setTab("Messages")}/>
     </div>
  <div className="ds-tabs" role="tablist">
   <button role="tab" aria-selected={tab==="Touch-Ups"} className={tab==="Touch-Ups"?"active":""} onClick={()=>setTab("Touch-Ups")}>Touch-up requests <span className="ds-count">{openTouches.length}</span></button>
   <button role="tab" aria-selected={tab==="Messages"} className={tab==="Messages"?"active":""} onClick={()=>setTab("Messages")}>Portal messages <span className="ds-count">{unread}</span></button>
  </div>
  {loading?<section className="ds-card"><Empty>Loading…</Empty></section>:tab==="Touch-Ups"?<div className="ds-stack">{touches.length?touches.map(t=><section className={`ds-card ds-touch ${focusId===t.id?"is-focus":""}`} id={`touchup-${t.id}`} key={t.id}>
   <div className="ds-touch-main">
    <div className="ds-who"><span className="ds-avatar">{initialsOf(t.members?.first_name,t.members?.last_name)}</span><span className="ds-item-body"><b>{name(t.members)}</b><small>{t.properties?.address_line1||t.members?.email}</small></span></div>
    <div className="ds-touch-req">
     <div className="ds-touch-title"><b>{t.issue_type}</b><StatusPill status={t.status}/></div>
     {t.description&&<p>{t.description}</p>}
     <div className="ds-chips">{t.scheduled_start?<span className="ds-chip ds-chip-ok"><Icon name="calendar" size={14}/> Scheduled {when(t)}</span>:!["completed","declined","paid_service_recommended"].includes(t.status)&&<span className="ds-chip ds-chip-warn">Not scheduled yet</span>}<span className="ds-chip">Requested {fmt(t.created_at)}</span><span className="ds-chip">Prefers {t.preferred_day||"any day"} · {t.preferred_time||"anytime"}</span><span className="ds-chip">{t.consumes_benefit===false?"Not counted toward monthly benefit":"Included monthly touch-up"}</span>{t.assigned_staff_name&&<span className="ds-chip">Assigned to {t.assigned_staff_name}</span>}</div>
    </div>
   </div>
   <div className="ds-touch-side"><TouchupAdminCard key={`${t.id}:${t.updated_at}`} touchup={t} organizationId={organizationId} showToast={showToast} technicians={technicians} onSaved={()=>void load()}/></div>
  </section>):<section className="ds-card"><div className="ds-empty-state"><b>No touch-up requests yet</b><br/>Requests members send from their portal show up here.</div></section>}</div>
  :<div className="ds-split ds-inbox">
   <section className="ds-card ds-split-list" aria-label="Conversations">
    <div className="ds-card-head"><h2>Conversations</h2></div>
    <div className="ds-list">{conversations.length?conversations.map(c=><button key={c.member_id} className={`ds-route-pick ${selectedMember===c.member_id?"active":""}`} onClick={()=>openConversation(c.member_id)}><span className="ds-avatar">{initialsOf(c.member?.first_name,c.member?.last_name)}</span><span className="ds-item-body"><b>{name(c.member)}</b><small className="ds-ellipsis">{c.last.body}</small></span>{c.unread>0&&<span className="ds-unread">{c.unread}</span>}</button>):<Empty>No conversations yet.</Empty>}</div>
   </section>
   <section className="ds-card ds-split-detail">{active?<>
    <div className="ds-card-head"><h2>{name(active.member)}</h2><span className="ds-card-meta">{active.member?.email}</span></div>
    <div className="ds-thread">{active.items.map((m:any)=><div key={m.id} className={m.sender_type==="staff"?"ds-bubble ds-bubble-out":"ds-bubble"}>{m.body}<small>{m.sender_type==="staff"?companyName:"Member"} · {fmt(m.created_at)}</small></div>)}</div>
    <form className="ds-composer" onSubmit={send}><textarea required rows={2} aria-label="Reply" placeholder="Reply to this member…" value={reply} onChange={e=>setReply(e.target.value)}/><button className="ds-btn ds-btn-primary"><Icon name="inbox" size={16}/>Send</button></form>
   </>:<Empty>Choose a conversation.</Empty>}</section>
  </div>}
 </section>
}
