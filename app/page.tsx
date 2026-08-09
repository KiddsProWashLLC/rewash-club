"use client";
import {useEffect,useState} from "react";
import {createClient,type Session} from "@supabase/supabase-js";
import LiveMemberPortal from "./live-member-portal";
const supabase=createClient("https://fnanozxzisjryotyntwl.supabase.co","sb_publishable_d06brsUtfhaIccp_ZsuPaQ_oPwrVbJg");
type MemberRecord={id:string;email:string;first_name:string;last_name:string;phone:string|null;member_number:string;status:string;onboarding_complete:boolean;notification_email:boolean;properties?:any[];memberships?:any[]};

export default function Home(){
 const[session,setSession]=useState<Session|null>(null),[authLoading,setAuthLoading]=useState(true),[member,setMember]=useState<MemberRecord|null>(null),[checked,setChecked]=useState(false),[email,setEmail]=useState(""),[sent,setSent]=useState(false),[error,setError]=useState("");
 useEffect(()=>{supabase.auth.getSession().then(({data})=>{setSession(data.session);setAuthLoading(false)});const{data}=supabase.auth.onAuthStateChange((_e,s)=>{setSession(s);setAuthLoading(false)});return()=>data.subscription.unsubscribe()},[]);
 useEffect(()=>{if(!session){setMember(null);setChecked(false);return}if(session.user.app_metadata?.role==="admin"){setChecked(true);return}supabase.from("members").select("*,properties(*),memberships(*)").eq("email",session.user.email||"").maybeSingle().then(({data})=>{setMember(data as MemberRecord|null);setChecked(true)})},[session]);
 const signIn=async(e:React.FormEvent)=>{e.preventDefault();setError("");const{error}=await supabase.auth.signInWithOtp({email:email.trim(),options:{shouldCreateUser:true,emailRedirectTo:window.location.origin}});if(error)setError(error.message);else setSent(true)};
 if(authLoading||(session&&!checked))return <Loading copy="Preparing your CARE portal…"/>;
 if(!session)return <Auth email={email} setEmail={setEmail} sent={sent} setSent={setSent} error={error} signIn={signIn}/>;
 if(session.user.app_metadata?.role==="admin")return <RedirectAdmin/>;
 if(!member)return <NotInvited email={session.user.email||"this email"} signOut={()=>supabase.auth.signOut()}/>;
 return <LiveMemberPortal member={member} session={session} onMemberChange={setMember} signOut={()=>supabase.auth.signOut()}/>;
}

function Loading({copy}:{copy:string}){return <div className="portal-loading"><img src="/kidds-prowash-logo.png" alt="Kidd’s ProWash"/><span/><p>{copy}</p></div>}
function RedirectAdmin(){useEffect(()=>{window.location.replace("/admin")},[]);return <Loading copy="Opening CARE Admin…"/>}
function Auth({email,setEmail,sent,setSent,error,signIn}:any){return <main className="auth-page"><section className="auth-brand"><img src="/kidds-prowash-logo.png" alt="Kidd’s ProWash"/><div><small>CARE MEMBER PORTAL</small><h1>Your home,<br/>taken care of.</h1><p>Visits, service photos, touch-ups, rewards, and your complete CARE history—all in one secure place.</p></div><span>✓ Available exclusively to active CARE members</span></section><section className="auth-card"><div><p className="eyebrow">SECURE MEMBER ACCESS</p><h2>{sent?"Check your email":"Welcome to CARE"}</h2><p>{sent?`We sent a secure, one-time sign-in link to ${email}.`:"Enter the email address connected to your CARE membership."}</p></div>{!sent?<form onSubmit={signIn}><label htmlFor="member-email">Email address</label><input id="member-email" type="email" required autoComplete="email" value={email} onChange={e=>setEmail(e.target.value)} placeholder="you@example.com"/><button>Send secure sign-in link →</button></form>:<button className="text-button" onClick={()=>setSent(false)}>Use a different email</button>}{error&&<div className="auth-error">{error}</div>}<div className="auth-help"><b>Not invited yet?</b><span>Your CARE team creates your account when membership begins.</span><a href="mailto:kiddsprowash@gmail.com">Contact CARE support</a></div></section></main>}
function NotInvited({email,signOut}:{email:string;signOut:()=>void}){return <main className="not-invited"><img src="/kidds-prowash-logo.png" alt="Kidd’s ProWash"/><span>MEMBERSHIP INVITATION NEEDED</span><h1>We couldn’t find a CARE membership for {email}.</h1><p>Use the email address your CARE team entered when creating your profile.</p><a href="mailto:kiddsprowash@gmail.com">Contact CARE support</a><button onClick={signOut}>Try a different email</button></main>}
