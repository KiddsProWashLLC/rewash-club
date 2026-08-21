import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { adminClient, cors, json } from "../_shared/messaging.ts";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed." }, 405);
  try {
    const admin = adminClient();
    const token = (req.headers.get("Authorization") || "").replace("Bearer ", "");
    const { data: { user }, error: userError } = await admin.auth.getUser(token);
    if (userError || !user || user.app_metadata?.role !== "admin") return json({ error: "Admin access required." }, 403);

    const body = await req.json();
    const memberId = String(body.member_id || "");
    const email = String(body.email || "").trim().toLowerCase();
    if (!memberId || !EMAIL.test(email)) return json({ error: "Enter a valid member email address." }, 400);

    let organizationId = String(user.app_metadata?.organization_id || "");
    const { data: staff } = await admin.from("organization_users").select("organization_id,role").eq("auth_user_id", user.id).maybeSingle();
    if (staff?.organization_id) organizationId = staff.organization_id;
    if (!organizationId || (staff && !["owner", "admin"].includes(staff.role))) return json({ error: "You do not have permission to edit this member." }, 403);

    const { data: member, error: memberError } = await admin.from("members").select("id,email,auth_user_id,organization_id").eq("id", memberId).eq("organization_id", organizationId).single();
    if (memberError || !member) return json({ error: "Member not found." }, 404);
    if (member.email.toLowerCase() === email) return json({ ok: true, member });

    const { data: duplicate } = await admin.from("members").select("id").eq("organization_id", organizationId).ilike("email", email).neq("id", memberId).limit(1).maybeSingle();
    if (duplicate) return json({ error: "That email already belongs to another member." }, 409);

    if (member.auth_user_id) {
      const { error: authError } = await admin.auth.admin.updateUserById(member.auth_user_id, { email, email_confirm: true });
      if (authError) return json({ error: authError.message }, 409);
    }
    const { data: updated, error: updateError } = await admin.from("members").update({ email, updated_at: new Date().toISOString() }).eq("id", memberId).eq("organization_id", organizationId).select("id,email").single();
    if (updateError) {
      if (member.auth_user_id) await admin.auth.admin.updateUserById(member.auth_user_id, { email: member.email, email_confirm: true });
      return json({ error: updateError.message }, 409);
    }
    return json({ ok: true, member: updated });
  } catch (error) {
    return json({ error: error instanceof Error ? error.message : "Email could not be updated." }, 500);
  }
});
