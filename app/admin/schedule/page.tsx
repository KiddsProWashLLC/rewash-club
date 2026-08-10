"use client";
import {useEffect,useState} from "react";
import {createClient,type Session} from "@supabase/supabase-js";
import ScheduleAdmin from "../../schedule-admin";
import "./schedule-page.css";
const supabase=createClient("https://fnanozxzisjryotyntwl.supabase.co","sb_publishable_d06brsUtfhaIccp_ZsuPaQ_oPwrVbJg");
export default function AdminSchedulePage(){
 const[session,setSession]=useState<Session|null>(null),[loading,setLoading]=useState(true),[toast,setToast]=useState("");
 useEffect(()=>{supabase.auth.getSession().then(({data})=>{setSession(data.session);setLoading(false)});const{data}=supabase.auth.onAuthStateChange((_event,next)=>{setSession(next);setLoading(false)});return()=>data.subscription.unsubscribe()},[]);
 const showToast=(message:string)=>{setToast(message);setTimeout(()=>setToast(""),2800)};
 if(loading)return <div className="portal-loading"><img src="/kidds-prowash-logo.png" alt="Kidd’s ProWash"/><span/><p>Preparing the CARE schedule…</p></div>;
 if(!session)return <main className="not-invited"><img src="/kidds-prowash-logo.png" alt="Kidd’s ProWash"/><span>STAFF SIGN-IN REQUIRED</span><h1>Sign in through CARE Admin to open the schedule.</h1><a href="/admin">Open CARE Admin</a></main>;
 if(session.user.app_metadata?.role!=="admin")return <main className="not-invited"><img src="/kidds-prowash-logo.png" alt="Kidd’s ProWash"/><h1>Admin access required.</h1><a href="/">Open member portal</a></main>;
 return <main className="schedule-standalone"><header><a href="/admin"><img src="/kidds-prowash-logo.png" alt="Kidd’s ProWash"/><span><b>CARE Admin</b><small>← Back to operations</small></span></a><div><small>Signed in as</small><b>{session.user.email}</b></div></header><div className="schedule-standalone-body"><ScheduleAdmin showToast={showToast} navigate={()=>window.location.assign("/admin")}/></div>{toast&&<div className="toast"><span>✓</span>{toast}</div>}</main>
}
