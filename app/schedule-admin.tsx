"use client";
import {useEffect,useMemo,useState} from "react";
import {supabase as db} from "./supabase";
import LocalDateTimeInput,{formatCareDateTime} from "./local-date-time-input";
import { Icon } from "./theme/icons";
import { alertMember } from "./member-alert";
import { visitChangeCopy } from "./member-change-copy";
import { PageHead, Stat, StatusPill, humanize as statusLabel } from "./theme/ui";
import { Drawer, openReschedule, saveScheduleChange, useScheduleChanged, type ScheduleKind } from "./reschedule";
import { dayKeyOf, dayLabel, isMissed as missedOn, moveToDay } from "./schedule-helpers";
import { TechnicianSelect } from "./technicians";
import { openRecord } from "./admin-links";

const DAYS=["Sun","Mon","Tue","Wed","Thu","Fri","Sat"],STATUSES=["unscheduled","scheduled","confirmed","on_the_way","in_progress","completed","cancelled"];
const TOUCH_WAITING=["received","reviewing","approved"];
type View="day"|"week"|"month";
type Tab="requests"|"missed"|"undated"|"touchups";
const dayKey=(d:Date)=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;
const isMissed=(item:any)=>missedOn(item);
const memberName=(v:any)=>`${v.members?.first_name||""} ${v.members?.last_name||""}`.trim()||"Service-plan member";
const titleOf=(item:any)=>item.kind==="touchup"?(item.issue_type||"Touch-up"):item.title;
const addDays=(date:Date,n:number)=>new Date(date.getFullYear(),date.getMonth(),date.getDate()+n);
const weekStart=(date:Date)=>addDays(date,-date.getDay());
const sameDay=(a:Date,b:Date)=>dayKey(a)===dayKey(b);
const shortWhen=(value:string)=>formatCareDateTime(value,{weekday:"short",month:"short",day:"numeric"});

export default function ScheduleAdmin({organizationId,showToast,navigate}:{organizationId:string;showToast:(s:string)=>void;navigate:(s:string)=>void;programName?:string}){
 const[now]=useState(()=>new Date()),[cursor,setCursor]=useState(()=>new Date()),[view,setView]=useState<View>("month"),[visits,setVisits]=useState<any[]>([]),[touchups,setTouchups]=useState<any[]>([]),[selected,setSelected]=useState<any>(null),[queue,setQueue]=useState<Tab|null>(null),[loading,setLoading]=useState(true),[saving,setSaving]=useState(false),[movingId,setMovingId]=useState<string|null>(null),[dropDay,setDropDay]=useState<string|null>(null),[tapMove,setTapMove]=useState<any>(null),[requests,setRequests]=useState<any[]>([]);
 const load=async(id?:string)=>{const[{data,error},t]=await Promise.all([db.from("visits").select("*,members!inner(first_name,last_name,email,phone,organization_id),properties(address_line1,city,state),visit_services!visit_services_visit_id_fkey(id,service_name,completed,sort_order)").eq("members.organization_id",organizationId).order("scheduled_start",{ascending:true,nullsFirst:false}),db.from("touchup_requests").select("*,members!inner(first_name,last_name,organization_id),properties(address_line1,city,state)").eq("members.organization_id",organizationId).order("created_at",{ascending:false})]);void db.from("schedule_change_requests").select("*,members(first_name,last_name)").eq("organization_id",organizationId).eq("status","pending").order("created_at").then(({data:r})=>setRequests(r||[]));if(error){showToast("Schedule could not be loaded.");setLoading(false);return}const rows=(data||[]).map((v:any)=>({...v,kind:"visit"}));setVisits(rows);setTouchups((t.data||[]).map((x:any)=>({...x,kind:"touchup"})));if(id)setSelected(rows.find(v=>v.id===id)||null);setLoading(false)};
 useEffect(()=>{void load()},[organizationId]);
 useScheduleChanged(()=>{void load(selected?.id)});
 const datedTouchups=touchups.filter(t=>t.scheduled_start&&!["declined","completed"].includes(t.status));
 const scheduled=[...visits.filter(v=>v.scheduled_start&&v.status!=="cancelled"),...datedTouchups].sort((a,b)=>a.scheduled_start.localeCompare(b.scheduled_start)),
  unscheduled=visits.filter(v=>!v.scheduled_start&&!["completed","cancelled"].includes(v.status)),
  missed=[...visits,...datedTouchups].filter(isMissed).sort((a,b)=>a.scheduled_start.localeCompare(b.scheduled_start)),
  touchWaiting=touchups.filter(t=>!t.scheduled_start&&TOUCH_WAITING.includes(t.status)),
  techRequests=requests.map(r=>({...r,item:(r.kind==="touchup"?touchups:visits).find(x=>x.id===r.target_id)})).filter(r=>r.item),
  attention=techRequests.length+missed.length+unscheduled.length+touchWaiting.length;
 const grouped=useMemo(()=>{const map=new Map<string,any[]>();scheduled.forEach(v=>{const k=dayKeyOf(v.scheduled_start);map.set(k,[...(map.get(k)||[]),v])});return map},[visits,touchups]);
 const monthCells=useMemo(()=>{const first=new Date(cursor.getFullYear(),cursor.getMonth(),1),start=addDays(first,-first.getDay());return Array.from({length:42},(_,i)=>addDays(start,i))},[cursor]);
 const weekDays=useMemo(()=>Array.from({length:7},(_,i)=>addDays(weekStart(cursor),i)),[cursor]);
 const monthPrefix=`${cursor.getFullYear()}-${String(cursor.getMonth()+1).padStart(2,"0")}`,monthVisits=scheduled.filter(v=>v.kind==="visit"&&dayKeyOf(v.scheduled_start).startsWith(monthPrefix));
 const label=view==="month"?cursor.toLocaleDateString("en-US",{month:"long",year:"numeric"}):view==="day"?cursor.toLocaleDateString("en-US",{weekday:"long",month:"long",day:"numeric",year:"numeric"}):weekLabel(weekDays);
 const choose=(item:any)=>{if(!tapMove)setSelected({...item})};
 const move=(direction:number)=>setCursor(current=>view==="month"?new Date(current.getFullYear(),current.getMonth()+direction,1):addDays(current,direction*(view==="week"?7:1)));
 const openDay=(date:Date)=>{setCursor(date);setView("day")};
 const reschedule=(item:any)=>{setSelected(null);setQueue(null);openReschedule({kind:item.kind as ScheduleKind,id:item.id})};
 // A technician's "Can't make it": approve opens Reschedule on their suggested day (the member is told only when it's saved); keep leaves the date as it is.
 const approveRequest=(r:any)=>{setQueue(null);openReschedule({kind:r.kind as ScheduleKind,id:r.target_id,request:{id:r.id,suggested_day:r.suggested_day,reason:r.reason,technician_name:r.technician_name}})};
 const keepDate=async(r:any)=>{const{data:{user}}=await db.auth.getUser();const{error}=await db.from("schedule_change_requests").update({status:"declined",resolved_at:new Date().toISOString(),resolved_by:user?.id||null}).eq("id",r.id);if(error)return showToast("That request could not be updated.");setRequests(rows=>rows.filter(x=>x.id!==r.id));showToast(`Kept the date. Let ${r.technician_name||"the technician"} know it stays on their schedule.`)};
 const startTapMove=(item:any)=>{setSelected(null);setTapMove(item);if(item.scheduled_start)setCursor(new Date(`${dayKeyOf(item.scheduled_start)}T12:00:00`));if(view==="day")setView("month")};
 const moveItem=async(token:string,date:Date)=>{setDropDay(null);setMovingId(null);setTapMove(null);const[kind,id]=token.includes(":")?token.split(":"):["visit",token];const item=(kind==="touchup"?touchups:visits).find(v=>v.id===id);if(!item||item.status==="cancelled")return;const target=dayKey(date);if(item.scheduled_start&&target===dayKeyOf(item.scheduled_start))return;const next=moveToDay(item.scheduled_start,item.scheduled_end,target),setRows=kind==="touchup"?setTouchups:setVisits,previous=kind==="touchup"?touchups:visits;setRows(rows=>rows.map(v=>v.id===id?{...v,...next}:v));const result=await saveScheduleChange(kind as ScheduleKind,item,next,true);if(!result.ok){setRows(previous);showToast(`${result.message} Its original date was kept.`);return}showToast(result.message);await load()};
 const save=async()=>{if(!selected||selected.kind!=="visit")return;if(selected.scheduled_start&&selected.scheduled_end&&new Date(selected.scheduled_end)<=new Date(selected.scheduled_start))return showToast("Arrival end must be later than arrival start.");setSaving(true);const old=visits.find(v=>v.id===selected.id),status=selected.scheduled_start?(selected.status==="unscheduled"?"scheduled":selected.status):"unscheduled";const{error}=await db.from("visits").update({scheduled_start:selected.scheduled_start||null,scheduled_end:selected.scheduled_end||null,status,technician_name:selected.technician_name||null,updated_at:new Date().toISOString()}).eq("id",selected.id);if(error){setSaving(false);return showToast("Visit schedule could not be saved.")}const change=old?visitChangeCopy(old,{...selected,status}):null,delivery=change?await alertMember({memberId:selected.member_id,change,portal:{kind:"visit",target_type:"visit",target_id:selected.id}}):"";setSaving(false);showToast(`Schedule saved. ${delivery}`.trim());await load(selected.id)};
 const time=(v:any)=>formatCareDateTime(v.scheduled_start,{hour:"numeric",minute:"2-digit",hour12:true});
 const calendarProps={choose,openDay,moveItem,movingId,setMovingId,dropDay,setDropDay,tapMove};
 return <section className="ds-page schedule-page">
  <PageHead title="Schedule" subtitle="Tap any visit or touch-up to reschedule it. On a computer you can also drag it to another day." actions={<>
   <button className="ds-btn" onClick={()=>setQueue(techRequests.length?"requests":missed.length?"missed":unscheduled.length?"undated":"touchups")}>Needs attention <span className="ds-count">{attention}</span></button>
  </>}/>
  <div className="ds-stats">
   <Stat label="Visits this month" value={monthVisits.length} sub={cursor.toLocaleDateString("en-US",{month:"long",year:"numeric"})}/>
   <Stat label="Missed" value={missed.length} sub="Past date, not done. Tap to reschedule" tone={missed.length?"bad":undefined} onClick={()=>setQueue("missed")}/>
   <Stat label="Need a date" value={unscheduled.length} sub="Visits without a date" tone={unscheduled.length?"warn":undefined} onClick={()=>setQueue("undated")}/>
   <Stat label="Touch-ups to book" value={touchWaiting.length} sub="Requests without a date" tone={touchWaiting.length?"warn":undefined} onClick={()=>setQueue("touchups")}/>
  </div>
  {tapMove&&<div className="rs-move-banner" role="status"><span>Moving <b>{memberName(tapMove)}</b> ({titleOf(tapMove)}). Tap the new day on the calendar. The arrival time stays the same.</span><button className="ds-btn ds-btn-sm" onClick={()=>setTapMove(null)}>Cancel move</button></div>}
  <section className="ds-card ds-cal">
   <div className="ds-cal-head">
    <div className="ds-cal-nav">
     <button className="ds-btn ds-btn-sm ds-icon-btn" onClick={()=>move(-1)} aria-label={`Previous ${view}`}><Icon name="back" size={16}/></button>
     <button className="ds-btn ds-btn-sm ds-icon-btn" onClick={()=>move(1)} aria-label={`Next ${view}`}><Icon name="chevron" size={16}/></button>
     <button className="ds-btn ds-btn-sm" onClick={()=>setCursor(new Date())}>Today</button>
     <h2>{label}</h2>
    </div>
    <div className="ds-seg" role="tablist" aria-label="Calendar view">{(["day","week","month"] as View[]).map(item=><button key={item} role="tab" aria-selected={view===item} className={view===item?"active":""} onClick={()=>setView(item)}>{item[0].toUpperCase()+item.slice(1)}</button>)}</div>
   </div>
   {loading?<div className="ds-empty-state">Loading the schedule…</div>:view==="month"?<MonthView cells={monthCells} month={cursor.getMonth()} now={now} grouped={grouped} {...calendarProps}/>:view==="week"?<WeekView days={weekDays} now={now} grouped={grouped} {...calendarProps}/>:<DayView date={cursor} visits={grouped.get(dayKey(cursor))||[]} choose={choose} time={time} tapMove={tapMove} moveItem={moveItem}/>}
  </section>
  {queue&&<Drawer close={()=>setQueue(null)} label="Close scheduling queue"><Queue tab={queue} setTab={setQueue} requests={techRequests} approveRequest={approveRequest} keepDate={keepDate} missed={missed} undated={unscheduled} touchups={touchWaiting} reschedule={reschedule}/></Drawer>}
  {selected&&<Drawer close={()=>setSelected(null)} label="Close details">{selected.kind==="touchup"?<TouchupDetail item={selected} reschedule={reschedule} startTapMove={startTapMove} navigate={navigate}/>:<Editor organizationId={organizationId} visit={selected} setVisit={setSelected} save={save} saving={saving} navigate={navigate} reschedule={reschedule} startTapMove={startTapMove}/>}</Drawer>}
 </section>
}

const token=(item:any)=>`${item.kind}:${item.id}`;
const dropProps=(key:string,date:Date,{moveItem,movingId,setDropDay,tapMove}:any)=>({onDragOver:(e:any)=>{e.preventDefault();setDropDay(key)},onDragLeave:()=>setDropDay((current:string|null)=>current===key?null:current),onDrop:(e:any)=>{e.preventDefault();void moveItem(e.dataTransfer.getData("text/plain")||movingId,date)},onClick:tapMove?()=>void moveItem(token(tapMove),date):undefined});
function MonthView(props:any){const{cells,month,now,grouped,choose,openDay,movingId,setMovingId,dropDay,tapMove}=props;return <div className="ds-month">{DAYS.map(d=><b className="ds-month-dow" key={d}>{d}</b>)}{cells.map((date:Date)=>{const key=dayKey(date),events=grouped.get(key)||[];return <div key={key} className={`ds-month-cell ${date.getMonth()!==month?"outside":""} ${sameDay(date,now)?"today":""} ${movingId&&dropDay===key?"drop":""} ${tapMove?"tap-target":""}`} {...dropProps(key,date,props)}><button className="ds-month-num" onClick={()=>!tapMove&&openDay(date)} aria-label={`${tapMove?"Move here:":"Open"} ${date.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}`}>{date.getDate()}</button><div className="ds-month-events">{events.slice(0,3).map((v:any)=><Event visit={v} choose={choose} setMovingId={setMovingId} tapMove={tapMove} key={token(v)}/>)}{events.length>3&&<button className="ds-more" onClick={()=>!tapMove&&openDay(date)}>+{events.length-3} more</button>}</div></div>})}</div>}
function WeekView(props:any){const{days,now,grouped,choose,openDay,movingId,setMovingId,dropDay,tapMove}=props;return <div className="ds-week">{days.map((date:Date)=>{const key=dayKey(date),events=grouped.get(key)||[];return <section key={key} className={`ds-week-col ${sameDay(date,now)?"today":""} ${movingId&&dropDay===key?"drop":""} ${tapMove?"tap-target":""}`} {...dropProps(key,date,props)}><button className="ds-week-head" onClick={()=>!tapMove&&openDay(date)}><small>{DAYS[date.getDay()]}</small><b>{date.getDate()}</b><span>{events.length} job{events.length===1?"":"s"}</span></button><div className="ds-week-events">{events.length?events.map((v:any)=><Event visit={v} choose={choose} setMovingId={setMovingId} tapMove={tapMove} key={token(v)}/>):<p>Open</p>}</div></section>})}</div>}
function DayView({date,visits,choose,time,tapMove,moveItem}:any){return <div className="ds-list ds-day-list">{tapMove&&<button className="ds-btn ds-btn-primary" style={{margin:12}} onClick={()=>void moveItem(token(tapMove),date)}>Move here: {date.toLocaleDateString("en-US",{weekday:"short",month:"short",day:"numeric"})}</button>}{visits.length?visits.map((v:any)=><button className="ds-route-pick" key={token(v)} onClick={()=>choose(v)}><span className="ds-day-time">{time(v)}</span><span className="ds-item-body"><b>{memberName(v)}</b><small>{v.kind==="touchup"?"Touch-up":v.title} · {v.properties?.address_line1||"Property pending"}</small></span>{isMissed(v)?<StatusPill status="missed" label="Missed" tone="bad"/>:<StatusPill status={v.status}/>}<Icon name="chevron" size={16}/></button>):<div className="ds-empty-state"><b>No visits on {date.toLocaleDateString("en-US",{weekday:"long",month:"long",day:"numeric"})}</b><br/>Open “Needs attention” to put a visit on this day.</div>}</div>}
function Event({visit,choose,setMovingId,tapMove}:any){const missed=isMissed(visit),moving=tapMove&&token(tapMove)===token(visit);return <button draggable={!tapMove} className={`ds-event ${missed?"missed":visit.kind==="touchup"?"touchup":visit.status} ${moving?"moving":""}`} onDragStart={e=>{e.dataTransfer.effectAllowed="move";e.dataTransfer.setData("text/plain",token(visit));setMovingId(token(visit))}} onDragEnd={()=>setMovingId(null)} onClick={e=>{if(tapMove)return;e.stopPropagation();choose(visit)}} title={visit.kind==="touchup"?"Touch-up. Tap to reschedule":"Tap to reschedule, or drag to another day"}><small>{formatCareDateTime(visit.scheduled_start,{hour:"numeric",minute:"2-digit",hour12:true})}</small><b>{visit.kind==="touchup"?"Touch-up · ":""}{memberName(visit)}</b>{missed&&<em>Missed</em>}</button>}
function weekLabel(days:Date[]){const first=days[0],last=days[6],fmt=(d:Date)=>d.toLocaleDateString("en-US",{month:"short",day:"numeric"});return first.getMonth()===last.getMonth()?`${fmt(first)} – ${last.getDate()}, ${last.getFullYear()}`:`${fmt(first)} – ${fmt(last)}, ${last.getFullYear()}`}
function Queue({tab,setTab,requests,approveRequest,keepDate,missed,undated,touchups,reschedule}:any){
 const lists:Record<Tab,{label:string;rows:any[];empty:string;copy:(v:any)=>string;action:string}>={
  requests:{label:"From techs",rows:requests,empty:"No technician requests waiting.",copy:(r:any)=>`${r.technician_name||"Technician"} can't make ${r.kind==="touchup"?"the touch-up":r.item.title}${r.current_start?` on ${shortWhen(r.current_start)}`:""}. ${r.suggested_day?`Suggests ${dayLabel(r.suggested_day)}.`:"No day suggested."}${r.reason?` "${r.reason}"`:""}`,action:"Pick new day"},
  missed:{label:"Missed",rows:missed,empty:"No missed visits. Nice work.",copy:(v:any)=>`${v.kind==="touchup"?"Touch-up":v.title} · was due ${shortWhen(v.scheduled_start)}`,action:"Reschedule"},
  undated:{label:"Need a date",rows:undated,empty:"Every active visit has a date.",copy:(v:any)=>`${v.title} · ${v.properties?.address_line1||"Property pending"}`,action:"Schedule"},
  touchups:{label:"Touch-ups",rows:touchups,empty:"No touch-up requests waiting for a date.",copy:(v:any)=>`${v.issue_type||"Touch-up"} · ${v.properties?.address_line1||"Property"}`,action:"Schedule"},
 },current=lists[tab as Tab];
 return <div className="ds-drawer-body"><div className="ds-drawer-head"><h2>Needs attention</h2><p>Tap Reschedule or Schedule to pick a new day. The member gets a text and email. Technician requests reach the member only once you save a new day.</p></div>
  <div className="ds-seg rs-queue-tabs" role="tablist" aria-label="Queue">{(Object.keys(lists) as Tab[]).map(key=><button key={key} role="tab" aria-selected={tab===key} className={tab===key?"active":""} onClick={()=>setTab(key)}>{lists[key].label} ({lists[key].rows.length})</button>)}</div>
  {current.rows.length?<div className="ds-bordered">{current.rows.map((v:any)=>tab==="requests"?<div className="rs-queue-row rs-request-row" key={v.id}><span className="ds-item-body"><b>{memberName(v)}</b><small>{current.copy(v)}</small></span><span className="rs-request-actions"><button className="ds-btn ds-btn-sm ds-btn-primary" onClick={()=>approveRequest(v)}>{current.action}</button><button className="ds-btn ds-btn-sm" onClick={()=>void keepDate(v)}>Keep the date</button></span></div>:<div className="rs-queue-row" key={token(v)}><span className="ds-item-body"><b>{memberName(v)}</b><small>{current.copy(v)}</small></span><button className="ds-btn ds-btn-sm ds-btn-primary" onClick={()=>reschedule(v)}>{current.action}</button></div>)}</div>:<div className="ds-empty-state"><b>All caught up</b><br/>{current.empty}</div>}
 </div>}
function TouchupDetail({item,reschedule,startTapMove,navigate}:any){return <div className="ds-drawer-body">
 <div className="ds-drawer-head"><h2>{memberName(item)}</h2><p>Touch-up · {item.issue_type||"Request"}</p><p>{[item.properties?.address_line1,item.properties?.city].filter(Boolean).join(", ")||"Property pending"}</p><p>{item.scheduled_start?`${formatCareDateTime(item.scheduled_start)} ET`:"No date yet"}{item.assigned_staff_name?` · ${item.assigned_staff_name}`:""}</p><div style={{marginTop:8}}>{isMissed(item)?<StatusPill status="missed" label="Missed" tone="bad"/>:<StatusPill status={item.status}/>}</div></div>
 {item.description&&<p className="ds-note">{item.description}</p>}
 <div className="rs-detail-actions"><button className="ds-btn ds-btn-primary" onClick={()=>reschedule(item)}>Reschedule</button>{item.scheduled_start&&<button className="ds-btn" onClick={()=>startTapMove(item)}>Move on calendar</button>}<button className="ds-btn ds-btn-ghost" onClick={()=>openRecord(navigate,{section:"Operations",touchupId:item.id,memberId:item.member_id,tab:"Touch-Ups"})}>Open touch-up</button></div>
</div>}
function Editor({visit,setVisit,save,saving,navigate,reschedule,startTapMove,organizationId}:any){const services=[...(visit.visit_services||[])].sort((a:any,b:any)=>(a.sort_order||0)-(b.sort_order||0)),shift=(days:number)=>{const move=(value?:string|null)=>value?new Date(new Date(value).getTime()+days*86400000).toISOString():null;setVisit({...visit,scheduled_start:move(visit.scheduled_start),scheduled_end:move(visit.scheduled_end)})};return <div className="ds-drawer-body">
 <div className="ds-drawer-head"><h2>{memberName(visit)}</h2><p>{visit.title} · Year {visit.service_year||1}, visit {visit.quarter}</p><p>{[visit.properties?.address_line1,visit.properties?.city,visit.properties?.state].filter(Boolean).join(", ")||"Property pending"}</p><div style={{marginTop:8}}>{isMissed(visit)?<StatusPill status="missed" label="Missed" tone="bad"/>:<StatusPill status={visit.status}/>}</div></div>
 <div className="rs-detail-actions"><button className="ds-btn ds-btn-primary" onClick={()=>reschedule(visit)}>{visit.scheduled_start?"Reschedule":"Schedule"}</button>{visit.scheduled_start&&<button className="ds-btn" onClick={()=>startTapMove(visit)}>Move on calendar</button>}</div>
 <div className="ds-job-section-head"><h3>Work included</h3><span className="ds-card-meta">{services.filter((s:any)=>s.completed).length} of {services.length} done</span></div>
 {services.length?<div className="ds-task-list">{services.map((service:any)=><div className={`ds-task ${service.completed?"done":""}`} key={service.id}><span className="ds-task-check" style={{cursor:"default"}}><span className="ds-tick">{service.completed&&<Icon name="check" size={14}/>}</span><b>{service.service_name}</b></span></div>)}</div>:<p className="ds-note">No checklist yet. Add services in Visits &amp; services.</p>}
 <div className="ds-job-section-head" style={{marginTop:22}}><h3>Exact date, time and status</h3>{visit.scheduled_start&&<span className="ds-card-meta">{formatCareDateTime(visit.scheduled_start)}</span>}</div>
 {visit.scheduled_start&&<div className="ds-job-actions" style={{padding:"0 0 12px",border:0}}><button className="ds-btn ds-btn-sm" onClick={()=>shift(-1)}>One day earlier</button><button className="ds-btn ds-btn-sm" onClick={()=>shift(1)}>One day later</button></div>}
 <div className="ds-form-grid">
  <label className="ds-field">Arrival starts<LocalDateTimeInput value={visit.scheduled_start} onChange={v=>setVisit({...visit,scheduled_start:v})}/></label>
  <label className="ds-field">Arrival window ends<LocalDateTimeInput value={visit.scheduled_end} onChange={v=>setVisit({...visit,scheduled_end:v})}/></label>
  <label className="ds-field">Status<select value={visit.status||"unscheduled"} onChange={e=>setVisit({...visit,status:e.target.value})}>{STATUSES.map(s=><option key={s} value={s}>{statusLabel(s)}</option>)}</select></label>
  <label className="ds-field">Technician<TechnicianSelect organizationId={organizationId} value={visit.technician_name} onChange={name=>setVisit({...visit,technician_name:name})}/></label>
 </div>
 <div className="ds-form-actions"><button className="ds-btn ds-btn-ghost" onClick={()=>openRecord(navigate,{section:"Visits",visitId:visit.id,memberId:visit.member_id})}>Edit services</button><button className="ds-btn ds-btn-primary" disabled={saving} onClick={save}>{saving?"Saving…":"Save and notify member"}</button></div>
</div>}
