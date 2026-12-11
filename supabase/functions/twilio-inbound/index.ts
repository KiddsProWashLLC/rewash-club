import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import {adminClient,normalizePhone} from "../_shared/messaging.ts";
import {validateTwilioWebhook} from "../_shared/twilio-webhook.ts";
import {readTwilioAccountRow} from "../_shared/twilio-accounts.ts";
import {optInConfirmText,optInStillOpen,readKeyword} from "../_shared/marketing.mjs";
const xml=(value:string)=>value.replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;");
const twiml=(body="")=>new Response(`<?xml version="1.0" encoding="UTF-8"?><Response>${body}</Response>`,{headers:{"Content-Type":"text/xml"}});
Deno.serve(async(req)=>{if(req.method!=="POST")return new Response("Method not allowed",{status:405});const form=new URLSearchParams(await req.text());const signer=await validateTwilioWebhook(req,form);if(!signer)return new Response("Invalid signature",{status:403});try{const admin=adminClient(),to=normalizePhone(form.get("To")||""),from=normalizePhone(form.get("From")||""),sid=form.get("MessageSid")||form.get("SmsSid")||"",body=form.get("Body")||"";if(!to||!from||!sid)return twiml();
 const{data:number}=await admin.from("organization_phone_numbers").select("*").eq("phone_number",to).eq("status","active").single();if(!number)return twiml();
 // The number must live in the Twilio account that signed this request: a company's own subaccount, or the main account for companies still on it.
 if(signer.organizationId){if(signer.organizationId!==number.organization_id){console.warn("inbound account mismatch",number.organization_id);return twiml()}}else{const{row}=await readTwilioAccountRow(admin,number.organization_id);if(row?.account_sid&&!row.uses_main_account){console.warn("inbound from main account for subaccount company",number.organization_id);return twiml()}}
 // Narrow by the last 4 digits first: a company can have more than 1,000 customers, and one request returns at most 1,000.
 const{data:members}=await admin.from("members").select("id,first_name,last_name,phone").eq("organization_id",number.organization_id).not("phone","is",null).like("phone",`%${from.slice(-4)}%`).limit(1000);const matches=(members||[]).filter((m:any)=>normalizePhone(m.phone||"")===from),member=matches[0]||null;
 const{data:conversation,error:conversationError}=await admin.from("conversations").upsert({organization_id:number.organization_id,member_id:member?.id||null,channel:"sms",normalized_phone:from,contact_name:member?`${member.first_name} ${member.last_name}`:from,status:"open",updated_at:new Date().toISOString()},{onConflict:"organization_id,channel,normalized_phone"}).select().single();if(conversationError)throw conversationError;
 // Keywords. The company's main number carries service texts (and marketing
 // when its registration covers both); a marketing-only number carries deals.
 //  STOP on the main number: no more texts of any kind. STOP on the
 //    marketing number: no more deals; service texts keep working.
 //  START: undoes STOP for that number's texts. Deals stay off after a main
 //    number START until the customer says yes to deals again.
 //  Y/YES after a "Reply Y for deals" text: deals on.
 // Twilio's own opt-out handling sends the STOP/START/HELP replies.
 const keyword=readKeyword(body),marketingNumber=number.purpose==="marketing",now=new Date().toISOString();let reply="";
 if(matches.length&&keyword){const ids=matches.map((m:any)=>m.id);const{data:prefs}=await admin.from("customer_communication_preferences").select("*").in("member_id",ids);const byId=new Map((prefs||[]).map((p:any)=>[p.member_id,p]));const hasMarketing=(prefs||[]).some((p:any)=>"marketing_sms_status" in p)||!(prefs||[]).length;
  for(const m of matches){const pref:any=byId.get(m.id)||null,row:any={member_id:m.id,organization_id:number.organization_id,normalized_phone:from,updated_at:now};
   if(keyword==="stop"){if(!marketingNumber){row.sms_consent_status="opted_out";row.consent_source="sms_keyword";row.opted_out_at=now}if(hasMarketing){row.marketing_sms_status="opted_out";row.marketing_sms_source="sms_keyword";row.marketing_sms_note=`Replied ${body.trim().slice(0,20)}`;row.marketing_sms_at=now}}
   else if(keyword==="start"){if(marketingNumber){if(hasMarketing){row.marketing_sms_status="opted_in";row.marketing_sms_source="sms_keyword";row.marketing_sms_note="Replied START to the deals number";row.marketing_sms_at=now}}else{row.sms_consent_status="opted_in";row.consent_source="sms_keyword";row.consent_captured_at=now;row.opted_out_at=null}}
   else if(keyword==="yes"){
    // Existing behavior: YES on the main number opts in to service texts.
    if(!marketingNumber&&body.trim().toUpperCase().startsWith("YES")&&pref?.sms_consent_status!=="opted_in"){row.sms_consent_status="opted_in";row.consent_source="sms_keyword";row.consent_captured_at=now;row.opted_out_at=null}
    // On the main number only a clear Y/YES/JOIN counts as a yes to deals: an "ok" or "sure" there is usually about a job.
    const clearYes=["Y","YES","JOIN"].includes(body.trim().toUpperCase().replace(/[.!\s]+$/g,""));
    if(hasMarketing&&((optInStillOpen(pref)&&(marketingNumber||clearYes))||(marketingNumber&&pref?.marketing_sms_status!=="opted_in"))&&pref?.sms_consent_status!=="opted_out"){row.marketing_sms_status="opted_in";row.marketing_sms_source="sms_reply_y";row.marketing_sms_note=`Replied "${body.trim().slice(0,20)}" to the deals invitation`;row.marketing_sms_at=now;reply="deals"}}
   if(Object.keys(row).length>4){const{error:prefError}=await admin.from("customer_communication_preferences").upsert(row,{onConflict:"member_id"});
    // Before the marketing SQL runs, the marketing columns don't exist: save the service-text change alone.
    if(prefError){for(const k of Object.keys(row))if(k.startsWith("marketing_"))delete row[k];if(Object.keys(row).length>4)await admin.from("customer_communication_preferences").upsert(row,{onConflict:"member_id"});reply=""}}}
  if(reply==="deals"){const[{data:org},{data:settings}]=await Promise.all([admin.from("organizations").select("name").eq("id",number.organization_id).single(),admin.from("organization_messaging_settings").select("legal_business_name").eq("organization_id",number.organization_id).maybeSingle()]);reply=optInConfirmText(org?.name||settings?.legal_business_name||"We")}}
 const{error}=await admin.from("messages").insert({organization_id:number.organization_id,conversation_id:conversation.id,member_id:member?.id||null,sender_type:member?"member":"system",body,channel:"sms",direction:"inbound",message_type:"manual",from_phone:from,to_phone:to,provider:"twilio",provider_message_sid:sid,provider_status:"received",received_at:now,segment_count:Number(form.get("NumSegments")||1)});if(error&&error.code!=="23505")throw error;
 return twiml(reply?`<Message>${xml(reply)}</Message>`:"");
 }catch(error){console.error("Inbound SMS failed",error);return twiml()}});
