import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { adminClient, cors, json, normalizePhone } from "../_shared/messaging.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const admin = adminClient();
    const token = (req.headers.get("Authorization") || "").replace("Bearer ", "");
    const { data: { user } } = await admin.auth.getUser(token);
    if (!user) return json({ error: "Member sign-in required." }, 401);
    const input = await req.json();
    const body = String(input.body || "").trim();
    if (!body || body.length > 1600) return json({ error: "Message must contain 1–1600 characters." }, 400);
    // One email can be a customer of two companies: the portal says which one.
    let memberQuery = admin.from("members").select("id,organization_id,first_name,last_name,phone").eq("auth_user_id", user.id);
    if (input.member_id) memberQuery = memberQuery.eq("id", String(input.member_id));
    const { data: member } = await memberQuery.order("created_at").limit(1).maybeSingle();
    if (!member) return json({ error: "Member account not found." }, 404);
    const phone = normalizePhone(member.phone || "");
    if (!phone) return json({ error: "Add a valid mobile number in Settings before texting your service team." }, 409);
    const { data: conversation, error: conversationError } = await admin.from("conversations").upsert({ organization_id: member.organization_id, member_id: member.id, channel: "sms", normalized_phone: phone, contact_name: `${member.first_name} ${member.last_name}`, status: "open", updated_at: new Date().toISOString() }, { onConflict: "organization_id,channel,normalized_phone" }).select().single();
    if (conversationError) throw conversationError;
    const { data: message, error } = await admin.from("messages").insert({ organization_id: member.organization_id, conversation_id: conversation.id, member_id: member.id, sender_type: "member", sender_auth_user_id: user.id, body, channel: "sms", direction: "inbound", message_type: "manual", from_phone: phone, received_at: new Date().toISOString() }).select().single();
    if (error) throw error;
    return json({ ok: true, message });
  } catch (error) {
    return json({ error: error instanceof Error ? error.message : "Message could not be sent." }, 500);
  }
});
