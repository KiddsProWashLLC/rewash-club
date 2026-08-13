"use client";
import {useEffect,useState} from "react";
import {createClient,type Session} from "@supabase/supabase-js";
import ScheduleAdmin from "../../schedule-admin";
import "./schedule-page.css";
import {FALLBACK_BRAND,useTenantBrandDom,type TenantBrand} from "../../tenant-brand";
const supabase=createClient("https://fnanozxzisjryotyntwl.supabase.co","sb_publishable_d06brsUtfhaIccp_ZsuPaQ_oPwrVbJg");
export default function AdminSchedulePage(){
 const[session,setSession]=useState<Session|null>(null),[loading,setLoading]=useState(true),[brandLoading,setBrandLoading]=useState(false),[toast,setToast]=useState(""),[brand,setBrand]=useState<TenantBrand>(FALLBACK_BRAND);
 useEffect(()=>{supabase.auth.getSession().then(({data})=>{setSession(data.session);setLoading(false)});const{data}=supabase.auth.onAuthStateChange((_event,next)=>{setSession(next);setLoading(false)});return()=>data.subscription.unsubscribe()},[]);
 useEffect(()=>{if(!session||session.user.app_metadata?.role!=="admin")return;const organizationId=session.user.app_metadata?.organization_id;setBrandLoading(true);if(!organizationId){setBrandLoading(false);return}supabase.from("organizations").select("id,name,slug,program_name,logo_url,primary_color,accent_color,support_email").eq("id",organizationId).single().then(({data})=>{if(data)setBrand(data as TenantBrand);setBrandLoading(false)})},[session]);
 useTenantBrandDom(brand,Boolean(session));
 const showToast=(message:string)=>{setToast(message);setTimeout(()=>setToast(""),2800)};
 if(loading||brandLoading)return <div className="portal-loading">{brand.logo_url&&<img src={brand.logo_url} alt={brand.name}/>}<span/><p>Preparing the {brand.program_name} schedule…</p></div>;
 if(!session)return <main className="not-invited"><div className="rewash-login-mark">RW</div><span>STAFF SIGN-IN REQUIRED</span><h1>Sign in through your company admin to open the schedule.</h1><a href="/admin">Open admin sign in</a></main>;
 if(session.user.app_metadata?.role!=="admin")return <main className="not-invited"><div className="rewash-login-mark">RW</div><h1>Admin access required.</h1><a href="/">Open member portal</a></main>;
 return <main className="schedule-standalone"><header><a href="/admin">{brand.logo_url?<img src={brand.logo_url} alt={brand.name}/>:<strong>{brand.name}</strong>}<span><b>{brand.program_name} Admin</b><small>← Back to operations</small></span></a><div><small>Signed in as</small><b>{session.user.email}</b></div></header><div className="schedule-standalone-body"><ScheduleAdmin showToast={showToast} navigate={()=>window.location.assign("/admin")} programName={brand.program_name}/></div>{toast&&<div className="toast" role="status" aria-live="polite"><span>✓</span>{toast}</div>}</main>
}
