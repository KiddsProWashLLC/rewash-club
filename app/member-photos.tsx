"use client";
import {useEffect,useState} from "react";
import {supabase as db} from "./supabase";
import PhotoLightbox from "./photo-lightbox";
import {Icon} from "./theme/icons";

export default function MemberPhotos({photos}:any){
 const[visits,setVisits]=useState<any[]>([]),[touchups,setTouchups]=useState<any[]>([]);
 useEffect(()=>{const memberId=photos[0]?.member_id;if(!memberId)return;Promise.all([db.from("visits").select("id,quarter,title").eq("member_id",memberId),db.from("touchup_requests").select("id,issue_type,created_at").eq("member_id",memberId)]).then(([v,t])=>{setVisits(v.data||[]);setTouchups(t.data||[])})},[photos]);
 const visit=(q:number)=>visits.find(v=>v.quarter===q),groups=[1,2,3,4].map(q=>({key:`q${q}`,title:visit(q)?.title||`Visit ${q}`,copy:`Visit ${q}`,items:photos.filter((p:any)=>p.visit_id===visit(q)?.id)})).concat([{key:"touchups",title:"Touch-ups",copy:"From your monthly touch-ups",items:photos.filter((p:any)=>p.touchup_id)}]).filter(g=>g.items.length);
 return <div className="ds-stack">{groups.map((g:any)=><section className="ds-card" key={g.key}><div className="ds-card-head"><h2>{g.title}</h2><span className="ds-card-meta">{g.copy} · {g.items.length} photo{g.items.length===1?"":"s"}</span></div><div className="ds-photo-grid">{g.items.map((p:any)=><MemberPhoto key={p.id} photo={p}/>)}</div></section>)}{!groups.length&&<section className="ds-card"><div className="ds-empty-state"><Icon name="photo" size={22}/><br/>Your photos are being processed.</div></section>}</div>}

function MemberPhoto({photo}:any){const[url,setUrl]=useState(""),[downloadUrl,setDownloadUrl]=useState(""),[open,setOpen]=useState(false),caption=photo.caption||"Service photo",meta=`${photo.stage||"other"} · ${new Date(photo.created_at).toLocaleDateString()}`;useEffect(()=>{Promise.all([db.storage.from("care-photos").createSignedUrl(photo.storage_path,3600),db.storage.from("care-photos").createSignedUrl(photo.storage_path,3600,{download:true})]).then(([view,download])=>{setUrl(view.data?.signedUrl||"");setDownloadUrl(download.data?.signedUrl||"")})},[photo.storage_path]);return <><figure className="ds-photo">{url?<button className="ds-photo-open" onClick={()=>setOpen(true)} aria-label={`View full photo: ${caption}`}><img src={url} alt={caption}/></button>:<div className="ds-photo-open" style={{aspectRatio:"4 / 3"}}/>}<figcaption><span><b>{caption}</b><small>{meta}</small></span></figcaption></figure>{open&&url&&<PhotoLightbox url={url} downloadUrl={downloadUrl} caption={caption} meta={meta} close={()=>setOpen(false)}/>}</>}
