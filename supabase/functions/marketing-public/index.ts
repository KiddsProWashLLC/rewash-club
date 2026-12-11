import "jsr:@supabase/functions-js/edge-runtime.d.ts";
// Email unsubscribe for marketing emails. No login: the private token in the
// link is the key. Handles the app's /unsubscribe page (JSON) and mail apps'
// one-click unsubscribe (POST to the List-Unsubscribe link).
import { adminClient, cors, json } from "../_shared/messaging.ts";

const TOKEN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function find(admin: ReturnType<typeof adminClient>, token: string) {
  if (!TOKEN.test(token)) return null;
  const { data } = await admin
    .from("customer_communication_preferences")
    .select("member_id,organization_id,marketing_email_status,organizations(name)")
    .eq("email_unsubscribe_token", token)
    .maybeSingle();
  return data as any;
}

async function setStatus(admin: ReturnType<typeof adminClient>, row: any, subscribed: boolean) {
  const now = new Date().toISOString();
  await admin
    .from("customer_communication_preferences")
    .update({ marketing_email_status: subscribed ? "subscribed" : "unsubscribed", marketing_email_source: "unsubscribe_link", marketing_email_at: now, updated_at: now })
    .eq("member_id", row.member_id);
  await admin.from("messaging_audit_events").insert({
    organization_id: row.organization_id,
    event_type: subscribed ? "marketing_email_resubscribed" : "marketing_email_unsubscribed",
    target_type: "member",
    target_id: row.member_id,
    metadata: { via: "unsubscribe_link" },
  });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const admin = adminClient();
    const url = new URL(req.url);
    const queryToken = url.searchParams.get("t") || "";
    const type = req.headers.get("content-type") || "";
    // One-click unsubscribe from Gmail, Apple Mail and others.
    if (queryToken && (req.method === "POST" && !type.includes("application/json"))) {
      const row = await find(admin, queryToken);
      if (row) await setStatus(admin, row, false);
      return new Response("Unsubscribed", { status: 200, headers: cors });
    }
    if (req.method === "GET" && queryToken) {
      const app = (Deno.env.get("APP_BASE_URL") || "https://app.rewashclub.com").replace(/\/$/, "");
      return Response.redirect(`${app}/unsubscribe?t=${encodeURIComponent(queryToken)}`, 302);
    }
    const body = await req.json().catch(() => ({}));
    const row = await find(admin, String(body.token || ""));
    if (!row) return json({ ok: false, error: "This unsubscribe link isn't valid anymore." }, 404);
    if (body.action === "unsubscribe") await setStatus(admin, row, false);
    if (body.action === "resubscribe") await setStatus(admin, row, true);
    const status = body.action === "unsubscribe" ? "unsubscribed" : body.action === "resubscribe" ? "subscribed" : row.marketing_email_status;
    return json({ ok: true, company: row.organizations?.name || "this company", status });
  } catch (error) {
    console.error("marketing-public", error);
    return json({ ok: false, error: "Something went wrong. Please try again." }, 500);
  }
});
