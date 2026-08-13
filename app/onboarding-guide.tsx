"use client";
import {useEffect,useMemo,useState} from "react";
import {createClient} from "@supabase/supabase-js";
import type {TenantBrand} from "./tenant-brand";

const supabase=createClient("https://fnanozxzisjryotyntwl.supabase.co","sb_publishable_d06brsUtfhaIccp_ZsuPaQ_oPwrVbJg");
type StepKey="branding"|"program"|"visits"|"agreement"|"touchups"|"rewards"|"preview"|"first_member";
type Step={key:StepKey;number:string;title:string;description:string;action:string;destination:string;automatic?:boolean};
const STEPS:Step[]=[
 {key:"branding",number:"01",title:"Add your brand",description:"Upload your logo and choose the colors customers will see.",action:"Open branding",destination:"Workspace",automatic:true},
 {key:"program",number:"02",title:"Name your service plan",description:"Use the membership name your company already sells.",action:"Set program name",destination:"Workspace",automatic:true},
 {key:"visits",number:"03",title:"Customize your template",description:"Set quarterly visit names, services, benefits, rewards, agreement terms, and property-health areas.",action:"Open templates",destination:"Templates"},
 {key:"agreement",number:"04",title:"Review your agreement",description:"Check terms, service schedule, pricing, and customer acceptance flow.",action:"Open agreements",destination:"Agreements"},
 {key:"touchups",number:"05",title:"Set the touch-up workflow",description:"See how requests move from submitted to scheduled and completed.",action:"Open operations",destination:"Operations"},
 {key:"rewards",number:"06",title:"Review member rewards",description:"Confirm referral and loyalty rewards for your program.",action:"Open members",destination:"Members"},
 {key:"preview",number:"07",title:"Preview the member portal",description:"See the branded experience your customers will receive.",action:"Open portal preview",destination:"preview"},
 {key:"first_member",number:"08",title:"Add your first member",description:"Create a member when the workspace looks right. We will track it here automatically.",action:"Add a member",destination:"Members",automatic:true},
];

export default function OnboardingGuide({brand,navigate,showToast,onBrandChange}:{brand:TenantBrand;navigate:(name:string)=>void;showToast:(message:string)=>void;onBrandChange:(brand:TenantBrand)=>void}){
 const[steps,setSteps]=useState<Record<string,boolean>>(brand.onboarding_steps||{}),[memberCount,setMemberCount]=useState(0),[saving,setSaving]=useState(false),[error,setError]=useState("");
 useEffect(()=>{let alive=true;supabase.from("members").select("id",{count:"exact",head:true}).then(({count,error})=>{if(!alive)return;if(error)setError("We could not check your member progress. Try refreshing this page.");else setMemberCount(count||0)});return()=>{alive=false}},[brand.id]);
 const automatic=useMemo(()=>({branding:Boolean(brand.logo_url),program:Boolean(brand.program_name&&brand.program_name!=="Service Plan"),first_member:memberCount>0}),[brand.logo_url,brand.program_name,memberCount]);
 const complete=(key:StepKey)=>Boolean(steps[key]||automatic[key as keyof typeof automatic]);
 const completed=STEPS.filter(step=>complete(step.key)).length,percent=Math.round(completed/STEPS.length*100),allDone=completed===STEPS.length;
 const persist=async(next:Record<string,boolean>,finished=false)=>{setSaving(true);setError("");const payload:{onboarding_steps:Record<string,boolean>;onboarding_completed_at?:string}={onboarding_steps:next};if(finished)payload.onboarding_completed_at=new Date().toISOString();const{data,error}=await supabase.from("organizations").update(payload).eq("id",brand.id).select("id,name,slug,program_name,logo_url,primary_color,accent_color,support_email,onboarding_steps,onboarding_completed_at").single();setSaving(false);if(error){setError("Progress could not be saved: "+error.message);return false}onBrandChange(data as TenantBrand);return true};
 const toggle=async(key:StepKey)=>{const next={...steps,[key]:!steps[key]};setSteps(next);if(await persist(next))showToast(next[key]?"Setup step completed":"Setup step reopened")};
 const openStep=async(step:Step)=>{if(step.key==="preview"){window.open(`/portal/${brand.slug}`,"_blank","noopener,noreferrer");if(!complete("preview")){const next={...steps,preview:true};setSteps(next);await persist(next)}return}navigate(step.destination)};
 const finish=async()=>{if(!allDone)return;const next={...steps,branding:automatic.branding||steps.branding,program:automatic.program||steps.program,first_member:automatic.first_member||steps.first_member};if(await persist(next,true))showToast("Your ReWash workspace is ready")};
 return <section className="onboarding-guide">
  <div className="onboarding-hero"><div><p className="eyebrow">REWASH CLUB · GETTING STARTED</p><h1>{brand.onboarding_completed_at?"Your workspace is ready.":`Let’s set up ${brand.name}.`}</h1><p>{brand.onboarding_completed_at?"Revisit any step whenever you want to adjust the customer experience.":"Complete these guided steps before inviting your pilot customers. Your progress saves automatically."}</p></div><div className="onboarding-score"><strong>{percent}%</strong><span>{completed} of {STEPS.length} complete</span></div></div>
  <div className="onboarding-progress" aria-label={`${percent}% of company setup complete`}><i style={{width:`${percent}%`}}/></div>
  {error&&<div className="auth-error">{error}</div>}
  <div className="onboarding-grid">{STEPS.map(step=>{const done=complete(step.key);return <article className={done?"setup-step done":"setup-step"} key={step.key}>
   <div className="setup-number">{done?"✓":step.number}</div><div className="setup-copy"><span>{done?"COMPLETE":"TO DO"}</span><h2>{step.title}</h2><p>{step.description}</p><div><button className="setup-action" onClick={()=>openStep(step)}>{step.action} →</button>{!step.automatic&&<button className="setup-check" disabled={saving} onClick={()=>toggle(step.key)}>{done?"Mark incomplete":"Mark complete"}</button>}</div></div>
  </article>})}</div>
  <div className={allDone?"launch-card ready":"launch-card"}><div><span>{allDone?"✓":"→"}</span><div><h2>{allDone?"Everything is ready":"Finish the essentials first"}</h2><p>{allDone?"Complete setup and begin using the workspace with your team.":`${STEPS.length-completed} setup step${STEPS.length-completed===1?"":"s"} remaining.`}</p></div></div><button disabled={!allDone||saving||Boolean(brand.onboarding_completed_at)} onClick={finish}>{brand.onboarding_completed_at?"Workspace ready":saving?"Saving…":"Finish setup"}</button></div>
 </section>
}
