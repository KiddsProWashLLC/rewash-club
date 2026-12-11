import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.57.4";
import { orgTimeZone } from "../_shared/time-zone.ts";

const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type"};
const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{...cors,"Content-Type":"application/json"}});
const escape=(value:unknown)=>String(value??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#039;"}[c]!));

Deno.serve(async(req)=>{
  if(req.method==="OPTIONS")return new Response("ok",{headers:cors});
  try{
    const token=(req.headers.get("Authorization")||"").replace("Bearer ","");
    const admin=createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const{data:{user},error:userError}=await admin.auth.getUser(token);
    if(userError||!user)return json({error:"Signed-in member required."},401);
    const body=await req.json(),agreementId=String(body.agreement_id||"");
    if(!agreementId)return json({error:"Agreement is required."},400);
    const{data:agreement,error}=await admin.from("service_agreements").select("id,title,status,accepted_at,accepted_by_name,recurring_amount,billing_frequency,members!inner(id,auth_user_id,first_name,last_name,email,organization_id,organizations!inner(name,program_name,primary_color,support_email))").eq("id",agreementId).single();
    if(error||!agreement)return json({error:"Agreement could not be found."},404);
    const member:any=agreement.members,organization:any=member.organizations;
    if(member.auth_user_id!==user.id)return json({error:"You do not have access to this agreement."},403);
    if(agreement.status!=="accepted")return json({error:"Agreement has not been accepted."},409);
    if(!organization.support_email)return json({sent:false,reason:"Company admin email is not configured."});
    const resendKey=Deno.env.get("RESEND_API_KEY");
    if(!resendKey)return json({error:"Email delivery is not configured."},503);
    const amount=new Intl.NumberFormat("en-US",{style:"currency",currency:"USD"}).format(Number(agreement.recurring_amount||0));
    const cadence=String(agreement.billing_frequency||"monthly").replace(/_/g," ");
    const acceptedAt=agreement.accepted_at?new Intl.DateTimeFormat("en-US",{dateStyle:"medium",timeStyle:"short",timeZone:await orgTimeZone(admin,member.organization_id)}).format(new Date(agreement.accepted_at)):"Just now";
    const html=`<!doctype html><html><body style="margin:0;background:#f3f7f8;font-family:Arial,sans-serif;color:#163f49"><table role="presentation" width="100%"><tr><td align="center" style="padding:34px 16px"><table role="presentation" width="100%" style="max-width:590px;background:#fff;border:1px solid #dce7e9;border-radius:20px;overflow:hidden"><tr><td style="height:8px;background:${escape(organization.primary_color||"#0797b4")}"></td></tr><tr><td style="padding:30px"><div style="font-size:12px;font-weight:800;letter-spacing:.12em;color:${escape(organization.primary_color||"#0797b4")};margin-bottom:10px">AGREEMENT ACCEPTED</div><h1 style="font-size:28px;line-height:1.2;margin:0 0 14px">${escape(member.first_name)} ${escape(member.last_name)} accepted their agreement</h1><p style="font-size:16px;line-height:1.6;color:#60777d">The member is now active and their service-plan visits are available in the admin workspace.</p><table role="presentation" width="100%" style="background:#f3f8f9;border-radius:14px"><tr><td style="padding:18px"><b>${escape(agreement.title)}</b><br><span style="color:#60777d">${escape(amount)} ${escape(cadence)} · Accepted ${escape(acceptedAt)}</span><br><span style="color:#60777d">Signed by ${escape(agreement.accepted_by_name||`${member.first_name} ${member.last_name}`)}</span></td></tr></table></td></tr></table></td></tr></table></body></html>`;
    const from=Deno.env.get("AGREEMENT_EMAIL_FROM")||Deno.env.get("VISIT_EMAIL_FROM")||"ReWash Club <info@kiddsprowash.com>";
    const response=await fetch("https://api.resend.com/emails",{method:"POST",headers:{Authorization:`Bearer ${resendKey}`,"Content-Type":"application/json"},body:JSON.stringify({from,to:[organization.support_email],reply_to:member.email,subject:`${organization.name}: ${member.first_name} ${member.last_name} accepted their agreement`,html})});
    const result=await response.json().catch(()=>({}));
    if(!response.ok)return json({error:result?.message||"Email provider rejected the notification."},502);
    await admin.from("service_agreement_events").insert({agreement_id:agreement.id,event_type:"admin_notified",actor_type:"system",note:`Acceptance email accepted for ${organization.support_email} · Delivery ${result.id||"unknown"}`});
    return json({sent:true,email_id:result.id,to:organization.support_email});
  }catch(error){return json({error:error instanceof Error?error.message:"Unexpected email error."},500)}
});
