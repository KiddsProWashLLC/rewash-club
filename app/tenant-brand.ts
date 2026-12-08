import {useEffect} from "react";
export type TenantBrand={id:string;name:string;slug:string;program_name:string;logo_url:string|null;primary_color:string;accent_color:string;support_email:string|null;onboarding_steps?:Record<string,boolean>;onboarding_completed_at?:string|null};
export const FALLBACK_BRAND:TenantBrand={id:"",name:"Your Company",slug:"",program_name:"Service Plan",logo_url:null,primary_color:"#0797b4",accent_color:"#ef4050",support_email:null,onboarding_steps:{},onboarding_completed_at:null};
export const initials=(name:string)=>name.split(/\s+/).filter(Boolean).slice(0,2).map(x=>x[0]).join("").toUpperCase()||"RW";

// ---- Brand color math -------------------------------------------------------

type RGB=[number,number,number];
export function parseHex(value:string|null|undefined):RGB|null{
  const hex=(value||"").trim().replace(/^#/,"");
  const full=/^[0-9a-f]{3}$/i.test(hex)?hex.split("").map(c=>c+c).join(""):hex;
  if(!/^[0-9a-f]{6}$/i.test(full))return null;
  return [0,2,4].map(i=>parseInt(full.slice(i,i+2),16)) as RGB;
}
export const toHex=(rgb:RGB)=>"#"+rgb.map(v=>Math.round(Math.max(0,Math.min(255,v))).toString(16).padStart(2,"0")).join("");
const channel=(v:number)=>{const c=v/255;return c<=0.03928?c/12.92:((c+0.055)/1.055)**2.4};
export const luminance=([r,g,b]:RGB)=>0.2126*channel(r)+0.7152*channel(g)+0.0722*channel(b);
export function contrast(a:RGB,b:RGB){const[x,y]=[luminance(a),luminance(b)].sort((p,q)=>q-p);return(x+0.05)/(y+0.05)}
const WHITE:RGB=[255,255,255];

/**
 * Darkens a color just enough for white text on it to pass WCAG AA (4.5:1).
 * A company can pick any color (or have one pulled from its logo) and buttons,
 * links and badges stay readable. Colors that already pass are returned as-is.
 */
export function accessibleBrand(value:string|null|undefined,fallback=FALLBACK_BRAND.primary_color):string{
  const base=parseHex(value)||parseHex(fallback)!;
  let rgb:RGB=base;
  for(let step=0;step<40&&contrast(rgb,WHITE)<4.5;step++)rgb=base.map(v=>v*(1-(step+1)*0.025)) as RGB;
  return toHex(rgb);
}

/** CSS custom properties for a company's colors. Shades are mixed in theme/tokens.css. */
export function brandCssVars(brand:Pick<TenantBrand,"primary_color"|"accent_color">):Record<string,string>{
  const raw=parseHex(brand.primary_color)?brand.primary_color:FALLBACK_BRAND.primary_color;
  const accent=parseHex(brand.accent_color)?brand.accent_color:FALLBACK_BRAND.accent_color;
  return {"--brand":accessibleBrand(raw),"--brand-raw":raw,"--brand-accent":accent,"--tenant-accent":accent};
}

export function applyBrandColors(brand:Pick<TenantBrand,"primary_color"|"accent_color">,target:HTMLElement=document.documentElement){
  for(const[name,value]of Object.entries(brandCssVars(brand)))target.style.setProperty(name,value);
}

export function useTenantBrandDom(brand:TenantBrand,enabled=true){useEffect(()=>{if(!enabled||!brand.id)return;const apply=()=>{applyBrandColors(brand);const walker=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);let node:Node|null;while(node=walker.nextNode()){const parent=node.parentElement;if(!parent||["SCRIPT","STYLE","TEXTAREA","OPTION"].includes(parent.tagName))continue;const current=node.textContent||"";const next=current.replace(/KIDD[’']S PROWASH/gi,match=>match===match.toUpperCase()?brand.name.toUpperCase():brand.name).replace(/\bCARE\b/g,brand.program_name);if(next!==current)node.textContent=next}document.querySelectorAll<HTMLImageElement>('img[src="/kidds-prowash-logo.png"]').forEach(img=>{if(brand.logo_url)img.src=brand.logo_url;img.alt=brand.name})};apply();const observer=new MutationObserver(apply);observer.observe(document.body,{childList:true,subtree:true});return()=>observer.disconnect()},[brand,enabled])}
