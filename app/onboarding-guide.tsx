"use client";
import {useEffect,useMemo,useState} from "react";
import {supabase} from "./supabase";
import type {TenantBrand} from "./tenant-brand";
import {Icon} from "./theme/icons";
import {PageHead} from "./theme/ui";
import {DEFAULT_FEATURES,type BusinessFeatures} from "./business-features";

type StepKey="sell"|"price_book"|"first_estimate"|"branding"|"program"|"visits"|"agreement"|"touchups"|"rewards"|"preview"|"first_member";
// kind: which companies see the step ("plans" or "oneTime" only when they sell that).
type Step={key:StepKey;number:string;title:string;description:string;action:string;destination:string;automatic?:boolean;kind?:"plans"|"oneTime"};
const ALL_STEPS:Step[]=[
 {key:"sell",number:"00",title:"Choose what you sell",description:"Service plans, one-time jobs or both. Your menu only shows what you use.",action:"Choose",destination:"Menu"},
 {key:"branding",number:"01",title:"Add your brand",description:"Upload your logo and choose the colors customers will see.",action:"Open branding",destination:"Workspace",automatic:true},
 {key:"program",number:"02",title:"Name your service plan",description:"Use the membership name your company already sells.",action:"Set program name",destination:"Workspace",automatic:true,kind:"plans"},
 {key:"price_book",number:"02b",title:"Set up your price book",description:"Add the services and prices you quote for one-time jobs.",action:"Open price book",destination:"Price Book",kind:"oneTime"},
 {key:"visits",number:"03",title:"Customize your template",description:"Set quarterly visit names, services, benefits, rewards, agreement terms, and property-health areas.",action:"Open templates",destination:"Templates",kind:"plans"},
 {key:"agreement",number:"04",title:"Review your agreement",description:"Check terms, service schedule, pricing, and customer acceptance flow.",action:"Open agreements",destination:"Agreements",kind:"plans"},
 {key:"touchups",number:"05",title:"Set the touch-up workflow",description:"See how requests move from submitted to scheduled and completed.",action:"Open touch-ups",destination:"Operations",kind:"plans"},
 {key:"rewards",number:"06",title:"Review member rewards",description:"Confirm referral and loyalty rewards for your program.",action:"Open members",destination:"Members",kind:"plans"},
 {key:"preview",number:"07",title:"Preview the member portal",description:"See the branded experience your customers will receive.",action:"Open portal preview",destination:"preview",kind:"plans"},
 {key:"first_estimate",number:"09",title:"Send your first estimate",description:"Build a quote from your price book and text or email it to a customer.",action:"New estimate",destination:"Estimates",kind:"oneTime"},
 {key:"first_member",number:"08",title:"Add your first member",description:"Create a member when the workspace looks right. We will track it here automatically.",action:"Add a member",destination:"Members",automatic:true,kind:"plans"},
];

export default function OnboardingGuide({brand,features=DEFAULT_FEATURES,navigate,showToast,onBrandChange}:{brand:TenantBrand;features?:BusinessFeatures;navigate:(name:string)=>void;showToast:(message:string)=>void;onBrandChange:(brand:TenantBrand)=>void}){
 const STEPS=ALL_STEPS.filter(step=>!step.kind||(step.kind==="plans"?features.plans:features.oneTime));
 const[steps,setSteps]=useState<Record<string,boolean>>(brand.onboarding_steps||{}),[memberCount,setMemberCount]=useState(0),[saving,setSaving]=useState(false),[error,setError]=useState("");
 useEffect(()=>{let alive=true;supabase.from("members").select("id",{count:"exact",head:true}).eq("organization_id",brand.id).or("customer_type.is.null,customer_type.neq.one_time").then(({count,error})=>{if(!alive)return;if(error)setError("We could not check your member progress. Try refreshing this page.");else setMemberCount(count||0)});return()=>{alive=false}},[brand.id]);
 const automatic=useMemo(()=>({branding:Boolean(brand.logo_url),program:Boolean(brand.program_name&&brand.program_name!=="Service Plan"),first_member:memberCount>0}),[brand.logo_url,brand.program_name,memberCount]);
 const complete=(key:StepKey)=>Boolean(steps[key]||automatic[key as keyof typeof automatic]);
 const completed=STEPS.filter(step=>complete(step.key)).length,percent=Math.round(completed/STEPS.length*100),allDone=completed===STEPS.length;
 const persist=async(next:Record<string,boolean>,finished=false)=>{setSaving(true);setError("");const payload:{onboarding_steps:Record<string,boolean>;onboarding_completed_at?:string}={onboarding_steps:next};if(finished)payload.onboarding_completed_at=new Date().toISOString();const{data,error}=await supabase.from("organizations").update(payload).eq("id",brand.id).select("id,name,slug,program_name,logo_url,primary_color,accent_color,support_email,onboarding_steps,onboarding_completed_at").single();setSaving(false);if(error){setError("Progress could not be saved: "+error.message);return false}onBrandChange(data as TenantBrand);return true};
 const toggle=async(key:StepKey)=>{const next={...steps,[key]:!steps[key]};setSteps(next);if(await persist(next))showToast(next[key]?"Setup step completed":"Setup step reopened")};
 const openStep=async(step:Step)=>{if(step.key==="preview"){window.open(`/portal/${brand.slug}`,"_blank","noopener,noreferrer");if(!complete("preview")){const next={...steps,preview:true};setSteps(next);await persist(next)}return}if(step.key==="first_estimate")sessionStorage.setItem("rewash:new-estimate","1");navigate(step.destination)};
 const finish=async()=>{if(!allDone)return;const next={...steps,branding:automatic.branding||steps.branding,program:automatic.program||steps.program,first_member:automatic.first_member||steps.first_member};if(await persist(next,true))showToast("Your ReWash workspace is ready")};
 return <section className="ds-page onboarding-guide">
  <PageHead title={brand.onboarding_completed_at?"Your workspace is ready":`Set up ${brand.name}`} subtitle={brand.onboarding_completed_at?"Come back to any step whenever you want to adjust what customers see.":"Work through these steps before inviting your first customers. Progress saves automatically."}/>
  <section className="ds-card ds-onb-progress"><div className="ds-onb-progress-top"><b>{completed} of {STEPS.length} steps done</b><span>{percent}%</span></div><div className="ds-progress" aria-label={`${percent}% of setup complete`}><i style={{width:`${percent}%`}}/></div></section>
  {error&&<div className="ds-alert-bad">{error}</div>}
  <section className="ds-card"><div className="ds-list">{STEPS.map((step,index)=>{const done=complete(step.key),next=STEPS.findIndex(x=>!complete(x.key))===index;return <div className={`ds-item ds-onb-step ${done?"done":""}`} key={step.key}>
   <span className={`ds-step ${done?"done":""}`}>{done?<Icon name="check" size={14}/>:index+1}</span>
   <span className="ds-item-body"><b>{step.title}</b><small>{step.description}</small></span>
   <span className="ds-item-actions">{!step.automatic&&<button className="ds-btn ds-btn-sm ds-btn-ghost" disabled={saving} onClick={()=>toggle(step.key)}>{done?"Mark not done":"Mark done"}</button>}<button className={`ds-btn ds-btn-sm ${next?"ds-btn-primary":""}`} onClick={()=>openStep(step)}>{step.action}<Icon name="chevron" size={14}/></button></span>
  </div>})}</div>
  <div className="ds-card-foot"><span className="ds-note">{allDone?"Everything is ready. Finish setup to hide this page from the menu.":`${STEPS.length-completed} step${STEPS.length-completed===1?"":"s"} left.`}</span><button className="ds-btn ds-btn-primary" disabled={!allDone||saving||Boolean(brand.onboarding_completed_at)} onClick={finish}>{brand.onboarding_completed_at?"Setup finished":saving?"Saving…":"Finish setup"}</button></div></section>
 </section>
}
