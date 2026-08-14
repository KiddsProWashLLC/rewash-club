import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import {createClient} from "npm:@supabase/supabase-js@2.57.4";

const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type"};
const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{...cors,"Content-Type":"application/json"}});
const escape=(value:unknown)=>String(value??"").replace(/[&<>"']/g,character=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#039;"}[character]!));

Deno.serve(async(req)=>{
 if(req.method==="OPTIONS")return new Response("ok",{headers:cors});
 try{
  const auth=req.headers.get("Authorization")||"",token=auth.replace("Bearer ","");
  const admin=createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const{data:{user},error:userError}=await admin.auth.getUser(token);
  if(userError||!user||user.app_metadata?.role!=="admin")return json({error:"Admin access required."},403);
  const body=await req.json(),visitId=String(body.visit_id||""),status=String(body.status||"");
  if(!visitId||!["on_the_way","in_progress"].includes(status))return json({error:"A supported visit status is required."},400);
  const{data:visit,error:visitError}=await admin.from("visits").select("id,title,scheduled_start,technician_name,members!inner(id,organization_id,first_name,last_name,email,notification_email,organizations!inner(name,slug,program_name,logo_url,primary_color,accent_color,support_email)),properties(address_line1)").eq("id",visitId).single();
  if(visitError||!visit)return json({error:"Visit could not be found."},404);
  let organizationId=String(user.app_metadata?.organization_id||"");
  if(!organizationId){const{data:staff}=await admin.from("organization_users").select("organization_id").eq("auth_user_id",user.id).limit(1).maybeSingle();organizationId=staff?.organization_id||""}
  const member:any=visit.members,organization:any=member.organizations;
  if(!organizationId||member.organization_id!==organizationId)return json({error:"You do not have access to this company visit."},403);
  if(member.notification_email===false)return json({skipped:true,reason:"member_preference"});
  const resendKey=Deno.env.get("RESEND_API_KEY");
  if(!resendKey)return json({error:"Email delivery is not configured."},503);
  const isOnWay=status==="on_the_way",subject=isOnWay?`${organization.name}: your technician is on the way`:`${organization.name}: work has started`,headline=isOnWay?"Your technician is on the way":"Work has started at your property",message=isOnWay?`${visit.technician_name||"Your service technician"} is heading to your property for today’s ${organization.program_name} visit.`:`${visit.technician_name||"Your service technician"} has begun today’s ${organization.program_name} visit.`,origin=String(body.origin||"").replace(/\/$/,""),portalUrl=`${origin}/portal/${organization.slug}`;
  const html=`<!doctype html><html><body style="margin:0;background:#f3f7f8;font-family:Arial,sans-serif;color:#163f49"><table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td align="center" style="padding:34px 16px"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:590px;background:#fff;border-radius:20px;overflow:hidden;border:1px solid #dce7e9"><tr><td style="height:8px;background:${escape(organization.primary_color||"#0797b4")}"></td></tr><tr><td style="padding:30px">${organization.logo_url?`<img src="${escape(organization.logo_url)}" alt="${escape(organization.name)}" style="display:block;max-width:150px;max-height:76px;margin-bottom:24px">`:`<div style="font-size:19px;font-weight:800;margin-bottom:24px">${escape(organization.name)}</div>`}<div style="font-size:12px;font-weight:800;letter-spacing:.12em;color:${escape(organization.primary_color||"#0797b4")};margin-bottom:10px">SERVICE UPDATE</div><h1 style="font-size:30px;line-height:1.15;margin:0 0 14px;color:#123e49">${escape(headline)}</h1><p style="font-size:16px;line-height:1.6;color:#60777d;margin:0 0 22px">Hi ${escape(member.first_name)}, ${escape(message)}</p><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f3f8f9;border-radius:14px;margin-bottom:24px"><tr><td style="padding:18px"><b style="display:block;font-size:15px;color:#244f59">${escape(visit.title)}</b><span style="display:block;font-size:13px;color:#72868c;margin-top:6px">${escape(visit.properties?.address_line1||"Your property")}</span></td></tr></table>${origin?`<a href="${escape(portalUrl)}" style="display:inline-block;background:${escape(organization.primary_color||"#0797b4")};color:#fff;text-decoration:none;border-radius:11px;padding:14px 20px;font-size:14px;font-weight:800">Open member portal</a>`:""}<p style="font-size:12px;line-height:1.5;color:#91a0a5;margin:28px 0 0">This operational email was sent by ${escape(organization.name)}. You can manage email notifications from your member profile.</p></td></tr></table></td></tr></table></body></html>`;
  const from=Deno.env.get("VISIT_EMAIL_FROM")||"Kidd's ProWash <info@kiddsprowash.com>";
  const response=await fetch("https://api.resend.com/emails",{method:"POST",headers:{Authorization:`Bearer ${resendKey}`,"Content-Type":"application/json"},body:JSON.stringify({from,to:[member.email],reply_to:organization.support_email||undefined,subject,html})});
  const result=await response.json().catch(()=>({}));
  if(!response.ok)return json({error:result?.message||"Email provider rejected the message."},502);
  return json({sent:true,email_id:result.id,to:member.email});
 }catch(error){return json({error:error instanceof Error?error.message:"Unexpected email error."},500)}
});
