import { adminClient } from "./messaging.ts";
import { webhookTokenFor } from "./twilio-accounts.ts";
import { webhookAccountKind } from "./twilio-account-plan.mjs";
const bytes=(value:string)=>new TextEncoder().encode(value);
const base64=(buffer:ArrayBuffer)=>btoa(String.fromCharCode(...new Uint8Array(buffer)));
const safeEqual=(a:string,b:string)=>{if(a.length!==b.length)return false;let result=0;for(let i=0;i<a.length;i++)result|=a.charCodeAt(i)^b.charCodeAt(i);return result===0};
async function signatureMatches(req:Request,form:URLSearchParams,token:string){
 const signature=req.headers.get("X-Twilio-Signature")||"";if(!signature||!token)return false;
 const configured=(Deno.env.get("TWILIO_WEBHOOK_BASE_URL")||"").replace(/\/$/,"");const requestUrl=configured?`${configured}/${new URL(req.url).pathname.split("/").pop()}`:req.url;
 const names=[...new Set([...form.keys()])].sort(),payload=requestUrl+names.map(k=>`${k}${form.get(k)||""}`).join("");
 const key=await crypto.subtle.importKey("raw",bytes(token),{name:"HMAC",hash:"SHA-1"},false,["sign"]),digest=await crypto.subtle.sign("HMAC",key,bytes(payload));return safeEqual(signature,base64(digest));
}
/**
 * Checks a Twilio webhook's signature. Numbers in a company's own subaccount
 * are signed with that subaccount's token, so look it up by AccountSid.
 * Returns the company the signing subaccount belongs to (null for the main
 * account), or false when the signature is bad or the account isn't ours.
 */
export async function validateTwilioWebhook(req:Request,form:URLSearchParams):Promise<false|{organizationId:string|null}>{
 const main=Deno.env.get("TWILIO_ACCOUNT_SID")||"",accountSid=form.get("AccountSid")||"",kind=webhookAccountKind(accountSid,main);
 if(kind==="unknown")return false;
 if(kind==="main")return await signatureMatches(req,form,Deno.env.get("TWILIO_AUTH_TOKEN")||"")?{organizationId:null}:false;
 try{const{token,organizationId}=await webhookTokenFor(adminClient(),accountSid);if(!token||!organizationId)return false;return await signatureMatches(req,form,token)?{organizationId}:false}catch(error){console.error("twilio webhook account lookup",error);return false}
}
