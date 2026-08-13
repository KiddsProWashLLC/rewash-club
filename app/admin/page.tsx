"use client";
import {useEffect,useState} from "react";
import {createClient,type Session} from "@supabase/supabase-js";
import AdminWorkspace from "../admin-workspace";
import HealthAdmin from "../health-admin";
import AdminDashboard from "../admin-dashboard";
import VisitsAdmin from "../visits-admin";
import OperationsAdmin from "../operations-admin";
import AgreementsAdmin from "../agreements-admin";
import WorkspaceSettings from "../workspace-settings";

const supabase=createClient("https://fnanozxzisjryotyntwl.supabase.co","sb_publishable_d06brsUtfhaIccp_ZsuPaQ_oPwrVbJg");
const NAV=[["Dashboard","⌂"],["Schedule","▦"],["Members","⚙"],["Agreements","▤"],["Visits","⌁"],["Operations","◌"],["Home Health","♥"],["Workspace","✦"]];

export default function AdminPage(){
 const[session,setSession]=useState<Session|null>(null),[loading,setLoading]=useState(true),[email,setEmail]=useState(""),[sent,setSent]=useState(false),[error,setError]=useState(""),[toast,setToast]=useState(""),[section,setSection]=useState("Dashboard"),[menu,setMenu]=useState(false);
 useEffect(()=>{supabase.auth.getSession().then(({data})=>{setSession(data.session);setLoading(false)});const{data}=supabase.auth.onAuthStateChange((_event,next)=>{setSession(next);setLoading(false)});return()=>data.subscription.unsubscribe()},[]);
 const signIn=async(event:React.FormEvent)=>{event.preventDefault();setError("");const{error:signInError}=await supabase.auth.signInWithOtp({email:email.trim(),options:{shouldCreateUser:false,emailRedirectTo:`${window.location.origin}/admin`}});if(signInError)setError(signInError.message);else setSent(true)};
 const showToast=(message:string)=>{setToast(message);setTimeout(()=>setToast(""),2600)};
 const go=(name:string)=>{if(name==="Schedule"){window.location.assign("/admin/schedule");return}setSection(name);setMenu(false)};
 if(loading)return <Loading/>;
 if(!session)return <main className="auth-page"><section className="auth-brand"><img src="/kidds-prowash-logo.png" alt="Kidd’s ProWash"/><div><small>CARE STAFF PORTAL</small><h1>Take care<br/>of every home.</h1><p>Manage CARE members, visits, touch-ups, Home Health, messages, photos, and rewards.</p></div><span>✓ Authorized Kidd’s ProWash staff only</span></section><section className="auth-card"><div><p className="eyebrow">SECURE ADMIN ACCESS</p><h2>{sent?"Check your email":"CARE Admin sign in"}</h2><p>{sent?`We sent a secure staff sign-in link to ${email}.`:"Enter your authorized Kidd’s ProWash admin email."}</p></div>{!sent?<form onSubmit={signIn}><label>Admin email address<input type="email" required value={email} onChange={e=>setEmail(e.target.value)}/></label><button>Send secure admin link →</button></form>:<button className="text-button" onClick={()=>setSent(false)}>Use a different email</button>}{error&&<div className="auth-error">{error}</div>}</section></main>;
 if(session.user.app_metadata?.role!=="admin")return <main className="not-invited"><img src="/kidds-prowash-logo.png" alt=""/><h1>Admin access required.</h1><a href="/">Open member portal</a><button onClick={()=>supabase.auth.signOut()}>Sign out</button></main>;
 const content=section==="Dashboard"?<AdminDashboard navigate={go}/>:section==="Members"?<AdminWorkspace showToast={showToast}/>:section==="Agreements"?<AgreementsAdmin showToast={showToast}/>:section==="Visits"?<VisitsAdmin showToast={showToast}/>:section==="Operations"?<OperationsAdmin showToast={showToast}/>:section==="Workspace"?<WorkspaceSettings showToast={showToast}/>:<HealthAdmin showToast={showToast}/>;
 const links=<nav>{NAV.map(([name,icon])=><button key={name} className={section===name?"nav-item active admin-link":"nav-item admin-link"} onClick={()=>go(name)}><span>{icon}</span>{name}{name==="Dashboard"&&<i>LIVE</i>}</button>)}</nav>;
 return <main className="app-shell">{menu&&<button className="admin-menu-backdrop" aria-label="Close menu" onClick={()=>setMenu(false)}/>}<aside className={`sidebar ${menu?"mobile-open":""}`}><div className="admin-mobile-menu-head"><b>Admin menu</b><button aria-label="Close menu" onClick={()=>setMenu(false)}>×</button></div><div className="rewash-platform"><b>ReWash</b><span>CLUB</span></div><div className="brand"><img className="brand-logo" src="/kidds-prowash-logo.png" alt="Kidd’s ProWash"/><span><strong>CARE</strong><small>ADMIN PORTAL</small></span></div><div className="nav-label">OPERATIONS</div>{links}<div className="sidebar-bottom"><small className="powered-by">POWERED BY REWASH CLUB</small><div className="profile-mini"><div className="avatar">KP</div><span><strong>Kidd’s ProWash</strong><small>{session.user.email}</small></span><button aria-label="Sign out" title="Sign out" onClick={()=>supabase.auth.signOut()}>↪</button></div></div></aside><section className="content"><header className="topbar"><button className="admin-menu-button" aria-label="Open admin navigation" aria-expanded={menu} onClick={()=>setMenu(true)}>☰</button><div className="mobile-brand"><img src="/kidds-prowash-logo.png" alt=""/><strong>{section}</strong></div><div className="top-actions"><span className="workspace-chip">Kidd’s ProWash</span><button className="text-button" onClick={()=>supabase.auth.signOut()}>Sign out</button><div className="avatar desktop-avatar">KP</div></div></header><div className="page">{content}</div></section>{toast&&<div className="toast" role="status" aria-live="polite"><span>✓</span>{toast}</div>}</main>
}
function Loading(){return <div className="portal-loading"><img src="/kidds-prowash-logo.png" alt="Kidd’s ProWash"/><span/><p>Preparing CARE Admin…</p></div>}
