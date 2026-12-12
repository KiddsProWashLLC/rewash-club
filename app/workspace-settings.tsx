"use client";
import {useEffect,useState} from "react";
import {supabase} from "./supabase";
import {accessibleBrand} from "./tenant-brand";
import {Icon} from "./theme/icons";
import {TIME_ZONES,setCompanyTimeZone} from "./company-time.mjs";
type Workspace={id:string;name:string;slug:string;program_name:string;logo_url:string|null;primary_color:string;accent_color:string;support_email:string|null;custom_domain:string|null;time_zone?:string|null};

/** part "brand" shows company + logo, "login" only the password card; leave it out for both. */
export default function WorkspaceSettings({organizationId,showToast,onBrandChange,part}:{organizationId:string;showToast:(message:string)=>void;onBrandChange?:(workspace:Workspace)=>void;part?:"brand"|"login"}){
 const[workspace,setWorkspace]=useState<Workspace|null>(null),[saving,setSaving]=useState(false),[uploading,setUploading]=useState(false),[error,setError]=useState(""),[newPassword,setNewPassword]=useState(""),[confirmPassword,setConfirmPassword]=useState(""),[passwordSaving,setPasswordSaving]=useState(false),[accountEmail,setAccountEmail]=useState("");
 useEffect(()=>{if(!organizationId)return;supabase.from("organizations").select("*").eq("id",organizationId).single().then(({data,error})=>error?setError(error.message):setWorkspace(data as Workspace))},[organizationId]);
 useEffect(()=>{void supabase.auth.getUser().then(({data})=>setAccountEmail(data.user?.email||""))},[]);
 const set=(key:keyof Workspace,value:string)=>setWorkspace(current=>current?{...current,[key]:value}:current);
 const uploadLogo=async(file?:File)=>{if(!file||!workspace)return;if(!file.type.startsWith("image/"))return setError("Choose an image file for your logo.");if(file.size>5*1024*1024)return setError("Logo files must be 5 MB or smaller.");setUploading(true);setError("");const extension=(file.name.split(".").pop()||"png").toLowerCase(),path=`${workspace.id}/logo-${Date.now()}.${extension}`;const{error:uploadError}=await supabase.storage.from("tenant-branding").upload(path,file,{contentType:file.type,cacheControl:"3600"});if(uploadError){setUploading(false);return setError("Logo could not be uploaded: "+uploadError.message)}const{data}=supabase.storage.from("tenant-branding").getPublicUrl(path);const palette=await extractPalette(file);setWorkspace(current=>current?{...current,logo_url:data.publicUrl,primary_color:palette[0]||current.primary_color,accent_color:palette[1]||current.accent_color}:current);setUploading(false);showToast("Logo uploaded. Review the suggested colors, then save workspace.")};
 const save=async(e:React.FormEvent)=>{e.preventDefault();if(!workspace)return;let domain:string|null=null;if(workspace.custom_domain?.trim()){const raw=workspace.custom_domain.trim().toLowerCase().replace(/^https?:\/\//,"").replace(/\/$/,"");if(raw.includes("/")||!raw.includes("."))return setError("Enter a hostname only, such as members.yourcompany.com.");domain=raw}setSaving(true);setError("");const{data,error}=await supabase.from("organizations").update({name:workspace.name,program_name:workspace.program_name,logo_url:workspace.logo_url||null,primary_color:workspace.primary_color,accent_color:workspace.accent_color,support_email:workspace.support_email||null,custom_domain:domain,...("time_zone" in workspace?{time_zone:workspace.time_zone||"America/New_York"}:{}),updated_at:new Date().toISOString()}).eq("id",workspace.id).select().single();setSaving(false);if(error)return setError(error.message);setWorkspace(data as Workspace);setCompanyTimeZone((data as Workspace).time_zone);onBrandChange?.(data as Workspace);showToast(domain?"Workspace saved. Your custom domain request is ready for DNS connection.":"Workspace branding saved")};
 const changePassword=async()=>{setError("");if(newPassword.length<8)return setError("Use at least 8 characters for your new password.");if(newPassword!==confirmPassword)return setError("Passwords do not match.");setPasswordSaving(true);const{error}=await supabase.auth.updateUser({password:newPassword});setPasswordSaving(false);if(error)return setError("Password could not be updated: "+error.message);setNewPassword("");setConfirmPassword("");showToast("Admin password updated. Use it the next time you sign in.")};
 if(!workspace)return <section className="ds-card"><div className="ds-empty-state">{error||"Loading your company settings…"}</div></section>;
 const password=<>
   <section className="ds-card"><div className="ds-card-head"><h2>Your password</h2><span className="ds-card-meta">{accountEmail||"This admin account"}</span></div><div className="ds-card-body"><div className="ds-form-grid">
    <label className="ds-field">New password<input type="password" autoComplete="new-password" minLength={8} value={newPassword} onChange={e=>setNewPassword(e.target.value)} placeholder="At least 8 characters"/></label>
    <label className="ds-field">Confirm password<input type="password" autoComplete="new-password" minLength={8} value={confirmPassword} onChange={e=>setConfirmPassword(e.target.value)} placeholder="Enter it again"/></label>
   </div><div className="ds-form-actions"><button className="ds-btn" type="button" disabled={passwordSaving||!newPassword||!confirmPassword} onClick={changePassword}>{passwordSaving?"Updating…":"Update password"}</button></div></div></section>
 </>;
 if(part==="login")return <div className="ds-stack st-narrow">{error&&<div className="ds-alert-bad">{error}</div>}{password}</div>;
 const shown=accessibleBrand(workspace.primary_color),adjusted=shown.toLowerCase()!==(workspace.primary_color||"").toLowerCase();
 return <div className="ds-settings-layout">
  <form className="ds-stack" onSubmit={save}>
   <section className="ds-card"><div className="ds-card-head"><h2>Company</h2><span className="ds-card-meta">Members see your name, never ReWash Club</span></div><div className="ds-card-body"><div className="ds-form-grid">
    <label className="ds-field">Company name<input value={workspace.name} onChange={e=>set("name",e.target.value)} required/></label>
    <label className="ds-field">Service plan name<input value={workspace.program_name} onChange={e=>set("program_name",e.target.value)} required/></label>
    <label className="ds-field">Support email<input type="email" value={workspace.support_email||""} onChange={e=>set("support_email",e.target.value)}/></label>
    <label className="ds-field">Custom member domain<input value={workspace.custom_domain||""} onChange={e=>set("custom_domain",e.target.value)} placeholder="members.yourcompany.com"/><small className="ds-help">{workspace.custom_domain?"Needs a DNS record before it goes live.":"Optional. Use a subdomain you own."}</small></label>
    {"time_zone" in workspace&&<label className="ds-field">Time zone<select value={workspace.time_zone||"America/New_York"} onChange={e=>set("time_zone",e.target.value)}>{TIME_ZONES.map(([value,label])=><option key={value} value={value}>{label}</option>)}</select><small className="ds-help">Schedule times, due dates and reminders use this zone.</small></label>}
   </div></div></section>
   <section className="ds-card"><div className="ds-card-head"><h2>Logo and colors</h2><span className="ds-card-meta">Used across the admin and the member portal</span></div><div className="ds-card-body">
    <div className="ds-logo-row">
     <div className="ds-logo-box">{workspace.logo_url?<img src={workspace.logo_url} alt={`${workspace.name} logo`}/>:<Icon name="photo" size={24}/>}</div>
     <div className="ds-item-body"><b>{workspace.logo_url?"Your logo":"Upload your logo"}</b><small>PNG, JPG, WebP or GIF, up to 5 MB. We suggest brand colors from it.</small></div>
     <label className={`ds-btn ds-file-btn ${uploading?"is-disabled":""}`}><Icon name="photo" size={16}/>{uploading?"Uploading…":workspace.logo_url?"Replace":"Upload"}<input type="file" accept="image/png,image/jpeg,image/webp,image/gif" disabled={uploading} onChange={e=>uploadLogo(e.target.files?.[0])}/></label>
    </div>
    <div className="ds-form-grid" style={{marginTop:18}}><Color label="Primary color" value={workspace.primary_color} change={value=>set("primary_color",value)}/><Color label="Accent color" value={workspace.accent_color} change={value=>set("accent_color",value)}/></div>
    {adjusted&&<p className="ds-note ds-contrast-note"><span style={{background:shown}}/>This color is light, so buttons and links use a slightly darker shade ({shown}) to keep white text readable.</p>}
   </div></section>
   {error&&<div className="ds-alert-bad">{error}</div>}
   <div className="ds-card ds-card-foot ds-health-save st-savebar"><span className="ds-note">Changes apply to your admin and every member portal.</span><button className="ds-btn ds-btn-primary" disabled={saving||uploading}>{saving?"Saving…":"Save changes"}</button></div>
  {part!=="brand"&&password}
  </form>
  <aside className="ds-preview" style={{"--p":shown,"--a":workspace.accent_color} as React.CSSProperties}>
   <p className="ds-preview-label">Member portal preview</p>
   <div className="ds-preview-phone">
    <header>{workspace.logo_url?<img src={workspace.logo_url} alt=""/>:<b>{workspace.name.split(/\s+/).map(w=>w[0]).join("").slice(0,2).toUpperCase()}</b>}<span><strong>{workspace.name}</strong><small>{workspace.program_name}</small></span></header>
    <div className="ds-preview-hero"><small>Next visit</small><h3>Tue, Mar 10</h3><p>House wash · Gutter brightening</p><button type="button">View visit</button></div>
    <div className="ds-preview-rows"><div><i/><span>Home health</span><b>86</b></div><div><i/><span>Touch-ups</span><b>1 left</b></div><div><i/><span>Agreement</span><b>Signed</b></div></div>
   </div>
   <p className="ds-preview-foot">Powered by ReWash Club</p>
  </aside>
 </div>
}
function Color({label,value,change}:{label:string;value:string;change:(value:string)=>void}){return <label className="ds-field">{label}<span className="ds-color"><input type="color" aria-label={`${label} picker`} value={value} onChange={e=>change(e.target.value)}/><input aria-label={`${label} hex`} value={value} onChange={e=>change(e.target.value)}/></span></label>}
// Picks the logo's two main brand colors. Pixels are grouped by hue; each group's
// color is the average of its real pixels (not a rounded bucket), and
// near-white, near-black and grey pixels are skipped so the background or
// outline of a logo is never chosen.
async function extractPalette(file:File):Promise<string[]>{return new Promise(resolve=>{const image=new Image(),url=URL.createObjectURL(file);image.onload=()=>{const canvas=document.createElement("canvas"),size=128;canvas.width=size;canvas.height=size;const context=canvas.getContext("2d",{willReadFrequently:true});if(!context){URL.revokeObjectURL(url);return resolve([])}context.drawImage(image,0,0,size,size);const pixels=context.getImageData(0,0,size,size).data,groups=new Map<number,{r:number;g:number;b:number;n:number;sat:number;hue:number}>();for(let i=0;i<pixels.length;i+=4){const r=pixels[i],g=pixels[i+1],b=pixels[i+2],a=pixels[i+3];if(a<128)continue;const max=Math.max(r,g,b)/255,min=Math.min(r,g,b)/255,light=(max+min)/2,delta=max-min;if(light>0.93||light<0.07)continue;const sat=delta===0?0:delta/(1-Math.abs(2*light-1));if(sat<0.2||delta<0.08)continue;let hue=0;const R=r/255,G=g/255,B=b/255;if(max===R)hue=((G-B)/delta)%6;else if(max===G)hue=(B-R)/delta+2;else hue=(R-G)/delta+4;hue=(hue*60+360)%360;const key=Math.round(hue/15)%24,group=groups.get(key)||{r:0,g:0,b:0,n:0,sat:0,hue:0};group.r+=r;group.g+=g;group.b+=b;group.n++;group.sat+=sat;group.hue=hue;groups.set(key,group)}URL.revokeObjectURL(url);const hex=(v:number)=>Math.round(v).toString(16).padStart(2,"0"),ranked=[...groups.entries()].map(([key,x])=>({key,color:`#${hex(x.r/x.n)}${hex(x.g/x.n)}${hex(x.b/x.n)}`,score:x.n*(0.5+x.sat/x.n)})).sort((a,b)=>b.score-a.score),picked:typeof ranked=[];for(const item of ranked){if(picked.every(p=>Math.min(Math.abs(p.key-item.key),24-Math.abs(p.key-item.key))>=2))picked.push(item);if(picked.length===2)break}resolve(picked.map(x=>x.color))};image.onerror=()=>{URL.revokeObjectURL(url);resolve([])};image.src=url})}
