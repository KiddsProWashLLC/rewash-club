"use client";
import {useEffect,useState} from "react";
import {createClient} from "@supabase/supabase-js";
const db=createClient("https://fnanozxzisjryotyntwl.supabase.co","sb_publishable_d06brsUtfhaIccp_ZsuPaQ_oPwrVbJg");

export default function MemberPhotos({photos}:any){
 const[visits,setVisits]=useState<any[]>([]),[touchups,setTouchups]=useState<any[]>([]);
 useEffect(()=>{const memberId=photos[0]?.member_id;if(!memberId)return;Promise.all([db.from("visits").select("id,quarter,title").eq("member_id",memberId),db.from("touchup_requests").select("id,issue_type,created_at").eq("member_id",memberId)]).then(([v,t])=>{setVisits(v.data||[]);setTouchups(t.data||[])})},[photos]);
 const visit=(q:number)=>visits.find(v=>v.quarter===q),groups=[1,2,3,4].map(q=>({key:`q${q}`,title:`Quarter ${q}`,copy:visit(q)?.title||"CARE visit",items:photos.filter((p:any)=>p.visit_id===visit(q)?.id)})).concat([{key:"touchups",title:"Touch-Ups",copy:"Photos from monthly touch-up service",items:photos.filter((p:any)=>p.touchup_id)}]);
 return <div className="member-photo-sections">{groups.map((g:any)=><section className="live-card" key={g.key}><div className="live-card-head"><div><p>SERVICE PHOTOS</p><h2>{g.title}</h2><span>{g.copy}</span></div><b>{g.items.length}</b></div><div className="live-photo-grid">{g.items.length?g.items.map((p:any)=><MemberPhoto key={p.id} photo={p}/>):<div className="live-empty"><i>▧</i><h3>No photos yet</h3><p>Photos attached to this service will appear here.</p></div>}</div></section>)}</div>}

function MemberPhoto({photo}:any){const[url,setUrl]=useState("");useEffect(()=>{db.storage.from("care-photos").createSignedUrl(photo.storage_path,3600).then(({data})=>setUrl(data?.signedUrl||""))},[photo.storage_path]);return <figure>{url?<img src={url} alt={photo.caption||"CARE service photo"}/>:<div/>}<figcaption><b>{photo.caption||"Service photo"}</b><span>{photo.stage||"other"} · {new Date(photo.created_at).toLocaleDateString()}</span></figcaption></figure>}
