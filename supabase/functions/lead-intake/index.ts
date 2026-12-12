// Leads coming in from outside: Facebook Lead Ads (direct, no Zapier) and a
// private lead link for a company's own website or any other app.
//
// Facebook (Meta) calls this:
//   GET  ?hub.mode=subscribe&hub.verify_token=...&hub.challenge=...  (setup check)
//   POST with X-Hub-Signature-256, body {object:"page", entry:[{changes:[{field:"leadgen", value:{leadgen_id, page_id, form_id}}]}]}
//        Each lead is read from the Graph API with the company's Page token
//        and saved as a lead (origin facebook). The leads table's triggers
//        alert the company and start its automations.
//
// Websites and apps post a lead to:
//   POST ?key=<lead link key>   JSON or form fields: name / first_name, last_name,
//        phone, email, address, city, state, zip, services, message, source,
//        sms_consent (true only when the person ticked a text consent box).
//        A form may add redirect=<https url> to send the visitor to a thank-you page.
//
// Company staff (signed in, owner/admin) call it with {action}:
//   facebook_status                 -> { configured, pages }
//   facebook_start                  -> { url }  Facebook sign-in for this company
//   facebook_pages {code, state}    -> { pages: [{id, name}] }  after Facebook sends them back
//   facebook_connect {state, page_id}
//   facebook_disconnect {page_id}
//   lead_link                       -> { url }  makes a new lead link (the old one stops working)
//
// Secrets (Supabase > Edge Functions > Secrets): META_APP_ID, META_APP_SECRET,
// META_VERIFY_TOKEN, META_LOGIN_CONFIG_ID (the Facebook Login for Business
// configuration; without it the sign-in asks for a scope list), optional
// META_GRAPH_VERSION (default v24.0).
//
// Deployed with --no-verify-jwt: Facebook and websites call it without a
// login. Facebook calls are checked by signature, lead links by key, staff
// actions by login.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { adminClient, cors } from "../_shared/messaging.ts";
import { companyUser } from "../_shared/stripe.ts";
import { hashToken, newToken } from "../_shared/sales.ts";
import { leadFromFacebook, leadFromWebhook, leadProblem } from "../_shared/automations.mjs";

type Admin = ReturnType<typeof adminClient>;
const GRAPH = () => `https://graph.facebook.com/${Deno.env.get("META_GRAPH_VERSION") || "v24.0"}`;
const APP_ID = () => Deno.env.get("META_APP_ID") || "";
const APP_SECRET = () => Deno.env.get("META_APP_SECRET") || "";
const VERIFY_TOKEN = () => Deno.env.get("META_VERIFY_TOKEN") || "";
const APP_BASE = () => String(Deno.env.get("APP_BASE_URL") || "https://app.rewashclub.com").replace(/\/$/, "");
const SELF_URL = () => `${String(Deno.env.get("SUPABASE_URL") || "").replace(/\/$/, "")}/functions/v1/lead-intake`;
const REDIRECT_URI = () => `${APP_BASE()}/facebook-connect`;
// What a company grants: list its Pages, subscribe one to lead webhooks, read the leads.
const SCOPES = ["pages_show_list", "pages_read_engagement", "pages_manage_metadata", "pages_manage_ads", "leads_retrieval", "business_management"];

const out = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Access-Control-Allow-Methods": "GET,POST,OPTIONS", "Content-Type": "application/json" } });
const err = (message: string, status = 400) => out({ error: message }, status);
const metaConfigured = () => Boolean(APP_ID() && APP_SECRET() && VERIFY_TOKEN());

async function graph(path: string, params: Record<string, string> = {}, method = "GET") {
  const url = new URL(`${GRAPH()}/${path.replace(/^\//, "")}`);
  const init: RequestInit = { method };
  if (method === "GET" || method === "DELETE") for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  else init.body = new URLSearchParams(params);
  const response = await fetch(url, init);
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data?.error) throw new Error(data?.error?.message || `Facebook error ${response.status}`);
  return data;
}

async function hmacHex(secret: string, body: string) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body));
  return Array.from(new Uint8Array(sig)).map((b) => b.toString(16).padStart(2, "0")).join("");
}
function sameText(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** Saves a lead unless it's a repeat (same Facebook id, or same phone/email in the last 10 minutes). */
async function saveLead(admin: Admin, organizationId: string, lead: any, origin: "facebook" | "webhook", extra: Record<string, unknown>) {
  const digits = String(lead.phone || "").replace(/\D/g, "");
  const since = new Date(Date.now() - 10 * 60000).toISOString();
  const { data: recent } = await admin
    .from("leads")
    .select("id,email,phone")
    .eq("organization_id", organizationId)
    .eq("origin", origin)
    .gte("created_at", since)
    .limit(200);
  const repeat = (recent || []).find(
    (r: any) => (lead.email && String(r.email || "").toLowerCase() === lead.email) || (digits.length >= 10 && String(r.phone || "").replace(/\D/g, "") === digits),
  );
  if (repeat && origin === "webhook") return { id: repeat.id, repeat: true };
  const { data, error } = await admin
    .from("leads")
    .insert({
      organization_id: organizationId,
      status: "new",
      first_name: lead.first_name || "",
      last_name: lead.last_name || "",
      email: lead.email || null,
      phone: lead.phone || null,
      address_line1: lead.address_line1 || null,
      city: lead.city || null,
      state: lead.state || null,
      postal_code: lead.postal_code || null,
      services: lead.services || [],
      message: lead.message || null,
      sms_consent: Boolean(lead.sms_consent),
      sms_consent_at: lead.sms_consent ? new Date().toISOString() : null,
      origin,
      created_by: null,
      ...extra,
    })
    .select("id")
    .single();
  if (error) {
    if (error.code === "23505") return { id: null, repeat: true };
    throw error;
  }
  return { id: data.id, repeat: false };
}

// ---------------------------------------------------------------------------
// Facebook webhook

async function facebookLead(admin: Admin, change: any) {
  const value = change?.value || {};
  const leadgenId = String(value.leadgen_id || "");
  const pageId = String(value.page_id || "");
  if (!leadgenId || !pageId) return "missing ids";
  const { data: page } = await admin.from("organization_facebook_pages").select("*").eq("page_id", pageId).maybeSingle();
  if (!page?.page_token) return "page not connected";
  try {
    const fb = await graph(leadgenId, {
      fields: "field_data,created_time,form_id,ad_name,campaign_name,custom_disclaimer_responses,is_organic",
      access_token: page.page_token,
    });
    let formName = "";
    if (fb.form_id)
      formName = await graph(String(fb.form_id), { fields: "name", access_token: page.page_token })
        .then((f) => String(f?.name || ""))
        .catch(() => "");
    const lead = leadFromFacebook(fb);
    const source = fb.campaign_name ? `Facebook: ${String(fb.campaign_name).slice(0, 28)}` : "Facebook";
    const note = [formName && `Form: ${formName}`, fb.ad_name && `Ad: ${fb.ad_name}`, fb.is_organic ? "Organic (not from an ad)" : ""].filter(Boolean).join(" · ");
    if (note) lead.message = [lead.message, note].filter(Boolean).join("\n");
    if (!lead.first_name && !lead.last_name) lead.first_name = "Facebook lead";
    const saved = await saveLead(admin, page.organization_id, lead, "facebook", {
      lead_source: source.slice(0, 40),
      external_id: leadgenId,
      external_form: formName || String(fb.form_id || "") || null,
    });
    await admin
      .from("organization_facebook_pages")
      .update({
        status: "active",
        last_error: null,
        last_lead_at: new Date().toISOString(),
        leads_count: (page.leads_count || 0) + (saved.repeat ? 0 : 1),
        updated_at: new Date().toISOString(),
      })
      .eq("id", page.id);
    return saved.repeat ? "repeat" : "saved";
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("facebook lead not saved", pageId, leadgenId, message);
    await admin
      .from("organization_facebook_pages")
      .update({ status: "error", last_error: message.slice(0, 300), updated_at: new Date().toISOString() })
      .eq("id", page.id);
    // Tell the company so a lead is never lost quietly.
    await admin.from("admin_notifications").insert({
      organization_id: page.organization_id,
      event_type: "lead_received",
      title: "A Facebook lead couldn't be read",
      body: `Facebook said: ${message.slice(0, 200)}. Open Automations > Lead sources and reconnect Facebook, then check the lead in Facebook's Leads Center.`,
      section: "Automations",
      dedupe_key: `fb_lead_error:${leadgenId}`,
    });
    return "error";
  }
}

// ---------------------------------------------------------------------------
// Staff actions

async function facebookStart(admin: Admin, organizationId: string, userId: string) {
  if (!metaConfigured()) throw new Error("Facebook isn't set up for ReWash Club yet. The ReWash Club owner needs to add the Meta app keys.");
  const state = newToken();
  const { error } = await admin.from("facebook_connect_states").insert({ state_hash: await hashToken(state), organization_id: organizationId, auth_user_id: userId });
  if (error) throw error;
  const url = new URL(`https://www.facebook.com/${Deno.env.get("META_GRAPH_VERSION") || "v24.0"}/dialog/oauth`);
  url.searchParams.set("client_id", APP_ID());
  url.searchParams.set("redirect_uri", REDIRECT_URI());
  url.searchParams.set("state", state);
  // Apps set up with "Facebook Login for Business" must name a Configuration
  // (META_LOGIN_CONFIG_ID) instead of listing permissions; asking with a scope
  // list there gives "Feature Unavailable". Plain Facebook Login apps use scope.
  const configId = Deno.env.get("META_LOGIN_CONFIG_ID") || "";
  if (configId) {
    url.searchParams.set("config_id", configId);
    url.searchParams.set("override_default_response_type", "true");
  } else url.searchParams.set("scope", SCOPES.join(","));
  url.searchParams.set("response_type", "code");
  return { url: url.toString() };
}

async function readState(admin: Admin, state: string, userId: string) {
  const { data } = await admin.from("facebook_connect_states").select("*").eq("state_hash", await hashToken(String(state || ""))).maybeSingle();
  if (!data || data.auth_user_id !== userId || new Date(data.expires_at).getTime() < Date.now())
    throw new Error("That Facebook sign-in expired. Tap Connect Facebook again.");
  return data;
}

async function facebookPages(admin: Admin, userId: string, code: string, state: string) {
  const row = await readState(admin, state, userId);
  const short = await graph("oauth/access_token", { client_id: APP_ID(), client_secret: APP_SECRET(), redirect_uri: REDIRECT_URI(), code: String(code || "") });
  // A long-lived user token gives Page tokens that don't expire.
  const long = await graph("oauth/access_token", {
    grant_type: "fb_exchange_token",
    client_id: APP_ID(),
    client_secret: APP_SECRET(),
    fb_exchange_token: short.access_token,
  }).catch(() => short);
  const pages: any[] = [];
  let next: string | null = "me/accounts";
  let params: Record<string, string> = { fields: "id,name,access_token,tasks", limit: "100", access_token: long.access_token };
  for (let i = 0; next && i < 5; i++) {
    const page: any = await graph(next, params);
    pages.push(...(page.data || []));
    const after = page.paging?.cursors?.after;
    next = page.paging?.next && after ? "me/accounts" : null;
    params = { ...params, after };
  }
  const usable = pages.filter((p) => p.access_token);
  await admin
    .from("facebook_connect_states")
    .update({ pages: usable.map((p) => ({ id: p.id, name: p.name, token: p.access_token })) })
    .eq("state_hash", row.state_hash);
  const { data: taken } = await admin.from("organization_facebook_pages").select("page_id,organization_id").in("page_id", usable.map((p) => String(p.id)));
  const takenBy = new Map((taken || []).map((t: any) => [t.page_id, t.organization_id]));
  return {
    pages: usable.map((p) => ({
      id: String(p.id),
      name: String(p.name || "Page"),
      connected_here: takenBy.get(String(p.id)) === row.organization_id,
      connected_elsewhere: takenBy.has(String(p.id)) && takenBy.get(String(p.id)) !== row.organization_id,
    })),
  };
}

async function facebookConnect(admin: Admin, userId: string, organizationId: string, state: string, pageId: string) {
  const row = await readState(admin, state, userId);
  if (row.organization_id !== organizationId) throw new Error("That Facebook sign-in was for another company.");
  const page = (row.pages || []).find((p: any) => String(p.id) === String(pageId));
  if (!page) throw new Error("Pick one of your Pages.");
  const { data: existing } = await admin.from("organization_facebook_pages").select("organization_id").eq("page_id", page.id).maybeSingle();
  if (existing && existing.organization_id !== organizationId)
    throw new Error("That Page is already connected to another company in ReWash Club.");
  // Make sure the app itself listens for leads (once per app; harmless to repeat).
  await graph(
    `${APP_ID()}/subscriptions`,
    { object: "page", callback_url: SELF_URL(), fields: "leadgen", verify_token: VERIFY_TOKEN(), include_values: "true", access_token: `${APP_ID()}|${APP_SECRET()}` },
    "POST",
  ).catch((e) => console.warn("app subscription not updated", e instanceof Error ? e.message : e));
  await graph(`${page.id}/subscribed_apps`, { subscribed_fields: "leadgen", access_token: page.token }, "POST");
  const { error } = await admin.from("organization_facebook_pages").upsert(
    {
      organization_id: organizationId,
      page_id: String(page.id),
      page_name: page.name,
      page_token: page.token,
      status: "active",
      last_error: null,
      connected_by: userId,
      connected_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    },
    { onConflict: "page_id" },
  );
  if (error) throw error;
  await admin.from("facebook_connect_states").delete().eq("state_hash", row.state_hash);
  return { ok: true, page: { id: page.id, name: page.name } };
}

async function facebookDisconnect(admin: Admin, organizationId: string, pageId: string) {
  const { data: page } = await admin.from("organization_facebook_pages").select("*").eq("organization_id", organizationId).eq("page_id", String(pageId || "")).maybeSingle();
  if (!page) return { ok: true };
  if (page.page_token) await graph(`${page.page_id}/subscribed_apps`, { access_token: page.page_token }, "DELETE").catch(() => null);
  await admin.from("organization_facebook_pages").delete().eq("id", page.id);
  return { ok: true };
}

async function newLeadLink(admin: Admin, organizationId: string) {
  const key = `rwl_${newToken().slice(0, 40)}`;
  const { error } = await admin
    .from("organization_lead_webhooks")
    .upsert({ organization_id: organizationId, key_hash: await hashToken(key), key_hint: key.slice(-4), created_at: new Date().toISOString(), leads_count: 0, last_used_at: null }, { onConflict: "organization_id" });
  if (error) throw error;
  return { url: `${SELF_URL()}?key=${key}` };
}

// ---------------------------------------------------------------------------
// Website / app lead link

async function readBody(req: Request, raw: string) {
  const type = req.headers.get("content-type") || "";
  if (type.includes("application/json")) {
    try {
      return JSON.parse(raw || "{}");
    } catch {
      return {};
    }
  }
  const form = new URLSearchParams(raw);
  const body: Record<string, unknown> = {};
  for (const [k, v] of form.entries()) {
    if (k === "services" || k === "services[]") body.services = [...((body.services as string[]) || []), v];
    else body[k] = v;
  }
  return body;
}

async function leadLink(admin: Admin, req: Request, key: string, raw: string) {
  const { data: hook } = await admin.from("organization_lead_webhooks").select("*").eq("key_hash", await hashToken(key)).maybeSingle();
  if (!hook) return err("This lead link isn't valid. Copy a new one from Automations > Lead sources.", 404);
  const body = await readBody(req, raw);
  const redirect = String((body as any).redirect || "");
  const done = (payload: Record<string, unknown>, status = 200) =>
    /^https:\/\//.test(redirect) && status < 400 ? new Response(null, { status: 303, headers: { ...cors, Location: redirect } }) : out(payload, status);
  // Bots fill the hidden "website" box.
  if (String((body as any).website || "").trim()) return done({ ok: true });
  const lead = leadFromWebhook(body);
  const problem = leadProblem(lead);
  if (problem) return done({ error: problem }, 400);
  const hourAgo = new Date(Date.now() - 3600000).toISOString();
  const { count } = await admin.from("leads").select("id", { count: "exact", head: true }).eq("organization_id", hook.organization_id).eq("origin", "webhook").gte("created_at", hourAgo);
  if ((count || 0) >= 120) return done({ error: "Too many leads in the last hour. Try again later." }, 429);
  const saved = await saveLead(admin, hook.organization_id, lead, "webhook", { lead_source: (lead.source || "Website").slice(0, 40) });
  await admin
    .from("organization_lead_webhooks")
    .update({ last_used_at: new Date().toISOString(), leads_count: (hook.leads_count || 0) + (saved.repeat ? 0 : 1) })
    .eq("organization_id", hook.organization_id);
  return done({ ok: true, lead_id: saved.id, repeat: saved.repeat });
}

// ---------------------------------------------------------------------------

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: { ...cors, "Access-Control-Allow-Methods": "GET,POST,OPTIONS" } });
  const url = new URL(req.url);
  const admin = adminClient();
  try {
    // Facebook's setup check.
    if (req.method === "GET") {
      if (url.searchParams.get("hub.mode") === "subscribe" && VERIFY_TOKEN() && url.searchParams.get("hub.verify_token") === VERIFY_TOKEN())
        return new Response(url.searchParams.get("hub.challenge") || "", { status: 200 });
      return new Response("Not allowed", { status: 403 });
    }
    if (req.method !== "POST") return err("Method not allowed.", 405);
    const raw = await req.text();

    // Facebook lead webhook.
    const signature = req.headers.get("x-hub-signature-256") || "";
    if (signature) {
      if (!APP_SECRET()) return new Response("Not configured", { status: 503 });
      const expected = `sha256=${await hmacHex(APP_SECRET(), raw)}`;
      if (!sameText(signature, expected)) return new Response("Bad signature", { status: 403 });
      const body = JSON.parse(raw || "{}");
      const results: string[] = [];
      for (const entry of body.entry || [])
        for (const change of entry.changes || []) if (change.field === "leadgen") results.push(await facebookLead(admin, change));
      return out({ ok: true, results });
    }

    // Website / app lead link.
    const key = url.searchParams.get("key") || req.headers.get("x-rewash-key") || "";
    if (key) return await leadLink(admin, req, key, raw);

    // Staff actions.
    const body = JSON.parse(raw || "{}");
    const action = String(body.action || "");
    const who = await companyUser(admin, req);
    if (!who || !["owner", "admin"].includes(who.role) || !who.organizationId) return err("Only the company owner or an admin can manage lead sources.", 403);
    const org = who.organizationId;
    if (action === "facebook_status") {
      const { data: pages } = await admin
        .from("organization_facebook_pages")
        .select("page_id,page_name,status,connected_at,last_lead_at,leads_count,last_error")
        .eq("organization_id", org);
      return out({ configured: metaConfigured(), pages: pages || [], redirect_uri: REDIRECT_URI(), webhook_url: SELF_URL() });
    }
    if (action === "facebook_start") return out(await facebookStart(admin, org, who.user.id));
    if (action === "facebook_pages") return out(await facebookPages(admin, who.user.id, body.code, body.state));
    if (action === "facebook_connect") return out(await facebookConnect(admin, who.user.id, org, body.state, body.page_id));
    if (action === "facebook_disconnect") return out(await facebookDisconnect(admin, org, body.page_id));
    if (action === "lead_link") return out(await newLeadLink(admin, org));
    return err("Unknown action.");
  } catch (e) {
    console.error(e);
    return err(e instanceof Error ? e.message : "Request failed.", 500);
  }
});
