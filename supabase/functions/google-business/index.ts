// Google reviews for one company: finding its Google listing, its review
// link and rating, and (with Google Business Profile connected) pulling in
// its reviews and replying to them from the app.
//
// Staff actions (owner or admin, signed in):
//   status                         what's set up
//   find_place {query}             search Google for the business (Places API)
//   use_place {place_id}           save that listing's review link and rating
//   connect_start                  Google sign-in link (Business Profile)
//   connect_finish {code, state}   back from Google: pick the location
//   choose_location {location}     the location to pull reviews from
//   sync                           pull new reviews now
//   reply {review_id, text}        answer a Google review (shows on Google)
//   delete_reply {review_id}
//   disconnect
// Database job (x-rewash-cron-secret, key google_reviews): {action:"tick"}
// pulls reviews for every connected company and refreshes Places ratings.
//
// Needs, set by the ReWash Club owner as Supabase secrets:
//   GOOGLE_MAPS_API_KEY            already used for address autofill (Places API New)
//   GOOGLE_OAUTH_CLIENT_ID / GOOGLE_OAUTH_CLIENT_SECRET
//                                  Google Cloud OAuth client (web) whose project
//                                  has Business Profile API access approved.
// The redirect address https://app.rewashclub.com/google-connect is
// registered on that OAuth client.
//
// Deployed with --no-verify-jwt so the database job can call it; staff
// calls are checked here.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { adminClient, cors, json } from "../_shared/messaging.ts";
import { companyUser, fail } from "../_shared/stripe.ts";
import { hashToken, newToken } from "../_shared/sales.ts";
import { nameMatches, shortName, starNumber, writeReviewUrl } from "../_shared/reviews.mjs";

type Admin = ReturnType<typeof adminClient>;
const PLACES = "https://places.googleapis.com/v1";
const MAPS_KEY = () => Deno.env.get("GOOGLE_MAPS_API_KEY") || "";
const CLIENT_ID = () => Deno.env.get("GOOGLE_OAUTH_CLIENT_ID") || "";
const CLIENT_SECRET = () => Deno.env.get("GOOGLE_OAUTH_CLIENT_SECRET") || "";
const APP_BASE = () => String(Deno.env.get("APP_BASE_URL") || "https://app.rewashclub.com").replace(/\/$/, "");
const REDIRECT_URI = () => `${APP_BASE()}/google-connect`;
const SCOPE = "https://www.googleapis.com/auth/business.manage";
const oauthConfigured = () => Boolean(CLIENT_ID() && CLIENT_SECRET());

class Plain extends Error {}

// ---------------------------------------------------------------------------
// Places (no Business Profile approval needed)

async function places(path: string, init: RequestInit, mask: string) {
  if (!MAPS_KEY()) throw new Plain("Google search isn't set up yet. Paste your review link instead.");
  const res = await fetch(`${PLACES}/${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", "X-Goog-Api-Key": MAPS_KEY(), "X-Goog-FieldMask": mask, ...(init.headers || {}) },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    console.error("google-business places", res.status, JSON.stringify(data).slice(0, 500));
    throw new Plain(
      /not been used|disabled|PERMISSION_DENIED/i.test(JSON.stringify(data))
        ? "Google search is turned off for this key. Paste your review link instead."
        : "Google search didn't answer. Try again, or paste your review link.",
    );
  }
  return data;
}

async function findPlace(query: string) {
  const q = String(query || "").trim().slice(0, 200);
  if (q.length < 3) throw new Plain("Type your business name and city.");
  const data = await places(
    "places:searchText",
    { method: "POST", body: JSON.stringify({ textQuery: q, pageSize: 6, regionCode: "us" }) },
    "places.id,places.displayName,places.formattedAddress,places.rating,places.userRatingCount",
  );
  return (data.places || []).map((p: any) => ({
    place_id: p.id,
    name: p.displayName?.text || "",
    address: p.formattedAddress || "",
    rating: p.rating ?? null,
    review_count: p.userRatingCount ?? 0,
  }));
}

async function placeDetails(placeId: string) {
  if (!/^[A-Za-z0-9_-]{10,300}$/.test(placeId)) throw new Plain("Unknown Google listing.");
  const p = await places(`places/${placeId}`, { method: "GET" }, "id,displayName,formattedAddress,rating,userRatingCount");
  return { place_id: p.id || placeId, name: p.displayName?.text || "", address: p.formattedAddress || "", rating: p.rating ?? null, review_count: p.userRatingCount ?? 0 };
}

async function usePlace(admin: Admin, org: string, placeId: string) {
  const p = await placeDetails(String(placeId || ""));
  const row = {
    organization_id: org,
    google_place_id: p.place_id,
    google_place_name: p.name,
    google_place_address: p.address,
    google_review_url: writeReviewUrl(p.place_id),
    google_rating: p.rating,
    google_review_count: p.review_count,
    rating_checked_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
  const { error } = await admin.from("organization_review_settings").upsert(row, { onConflict: "organization_id" });
  if (error) throw error;
  return row;
}

// ---------------------------------------------------------------------------
// Business Profile (needs Google's API approval for the ReWash Club project)

async function tokenFrom(params: Record<string, string>) {
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: CLIENT_ID(), client_secret: CLIENT_SECRET(), ...params }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    console.error("google-business token", res.status, JSON.stringify(data).slice(0, 300));
    if (data.error === "invalid_grant") throw new Plain("Google's sign-in expired. Tap Reconnect Google.");
    throw new Plain("Google sign-in didn't finish. Try connecting again.");
  }
  return data as { access_token: string; refresh_token?: string };
}

async function gbp(token: string, url: string, init: RequestInit = {}) {
  const res = await fetch(url, { ...init, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...(init.headers || {}) } });
  if (res.status === 204) return {};
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const text = JSON.stringify(data);
    console.error("google-business api", res.status, url.replace(/\?.*/, ""), text.slice(0, 500));
    if (res.status === 401) throw new Plain("Google's sign-in expired. Tap Reconnect Google.");
    if (res.status === 429 || /quota|rate/i.test(text))
      throw new Plain("Google hasn't turned on Business Profile access for ReWash Club yet (or it's busy). Reviews will start syncing once it does.");
    if (res.status === 403 || /SERVICE_DISABLED|has not been used|PERMISSION_DENIED/i.test(text))
      throw new Plain("Google hasn't approved ReWash Club's Business Profile access yet. Your review link and requests still work.");
    if (res.status === 404) throw new Plain("Google couldn't find that location. Reconnect Google and pick it again.");
    throw new Plain(data?.error?.message || "Google didn't answer. Try again in a minute.");
  }
  return data;
}

async function listLocations(token: string) {
  const accounts = await gbp(token, "https://mybusinessaccountmanagement.googleapis.com/v1/accounts?pageSize=20");
  const out: any[] = [];
  for (const account of accounts.accounts || []) {
    let pageToken = "";
    for (let page = 0; page < 5; page++) {
      const url = new URL(`https://mybusinessbusinessinformation.googleapis.com/v1/${account.name}/locations`);
      url.searchParams.set("readMask", "name,title,storefrontAddress,metadata");
      url.searchParams.set("pageSize", "100");
      if (pageToken) url.searchParams.set("pageToken", pageToken);
      const data = await gbp(token, url.toString());
      for (const l of data.locations || []) {
        const a = l.storefrontAddress || {};
        out.push({
          account: account.name,
          location: l.name,
          title: l.title || "",
          address: [...(a.addressLines || []), a.locality, a.administrativeArea].filter(Boolean).join(", "),
          place_id: l.metadata?.placeId || "",
          review_url: l.metadata?.newReviewUri || "",
        });
      }
      pageToken = data.nextPageToken || "";
      if (!pageToken) break;
    }
  }
  return out;
}

async function connectStart(admin: Admin, org: string, userId: string) {
  if (!oauthConfigured()) throw new Plain("Google Business Profile isn't set up for ReWash Club yet. Your review link and requests work without it.");
  const state = newToken();
  const { error } = await admin.from("google_connect_states").insert({ state_hash: await hashToken(state), organization_id: org, auth_user_id: userId });
  if (error) throw error;
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.searchParams.set("client_id", CLIENT_ID());
  url.searchParams.set("redirect_uri", REDIRECT_URI());
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", SCOPE);
  url.searchParams.set("access_type", "offline");
  url.searchParams.set("prompt", "consent");
  url.searchParams.set("include_granted_scopes", "true");
  url.searchParams.set("state", state);
  return { url: url.toString() };
}

async function connectFinish(admin: Admin, userId: string, code: string, state: string) {
  const { data: st } = await admin.from("google_connect_states").select("*").eq("state_hash", await hashToken(String(state || ""))).maybeSingle();
  if (!st || st.auth_user_id !== userId || new Date(st.expires_at).getTime() < Date.now())
    throw new Plain("This Google sign-in expired. Start again from Reviews.");
  await admin.from("google_connect_states").delete().eq("state_hash", st.state_hash);
  const tokens = await tokenFrom({ code: String(code || ""), grant_type: "authorization_code", redirect_uri: REDIRECT_URI() });
  if (!tokens.refresh_token) throw new Plain("Google didn't give lasting access. Remove ReWash Club from your Google account's third-party access, then connect again.");
  const locations = await listLocations(tokens.access_token);
  if (!locations.length) throw new Plain("That Google account doesn't manage any Business Profile. Sign in with the account that owns your listing.");
  const { error } = await admin.from("organization_google_business").upsert(
    {
      organization_id: st.organization_id,
      refresh_token: tokens.refresh_token,
      status: "choose_location",
      locations,
      connected_by: userId,
      connected_at: new Date().toISOString(),
      last_error: null,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "organization_id" },
  );
  if (error) throw error;
  if (locations.length === 1) return { ...(await chooseLocation(admin, st.organization_id, locations[0].location)), locations };
  return { locations: locations.map(({ location, title, address }) => ({ location, title, address })) };
}

async function chooseLocation(admin: Admin, org: string, location: string) {
  const { data: row } = await admin.from("organization_google_business").select("*").eq("organization_id", org).maybeSingle();
  const pick = (row?.locations || []).find((l: any) => l.location === location);
  if (!row || !pick) throw new Plain("Pick one of your Google locations.");
  await admin
    .from("organization_google_business")
    .update({
      account_name: pick.account,
      location_name: pick.location,
      location_title: pick.title,
      location_address: pick.address,
      place_id: pick.place_id || null,
      status: "active",
      locations: null,
      last_error: null,
      updated_at: new Date().toISOString(),
    })
    .eq("organization_id", org);
  // Fill in the review link from Google when the company hasn't saved one.
  const { data: settings } = await admin.from("organization_review_settings").select("google_review_url").eq("organization_id", org).maybeSingle();
  const url = pick.review_url || writeReviewUrl(pick.place_id);
  const patch: Record<string, unknown> = { organization_id: org, updated_at: new Date().toISOString() };
  if (!settings?.google_review_url && url) patch.google_review_url = url;
  if (pick.place_id) {
    patch.google_place_id = pick.place_id;
    patch.google_place_name = pick.title;
    patch.google_place_address = pick.address;
  }
  await admin.from("organization_review_settings").upsert(patch, { onConflict: "organization_id" });
  let synced: any = null;
  try {
    synced = await syncOrg(admin, org);
  } catch (e) {
    synced = { error: e instanceof Error ? e.message : String(e) };
  }
  return { connected: pick.title, synced };
}

async function accessFor(admin: Admin, row: any) {
  try {
    return (await tokenFrom({ refresh_token: row.refresh_token, grant_type: "refresh_token" })).access_token;
  } catch (e) {
    await admin
      .from("organization_google_business")
      .update({ status: "error", last_error: e instanceof Error ? e.message : String(e), updated_at: new Date().toISOString() })
      .eq("organization_id", row.organization_id);
    throw e;
  }
}

/** Stops review asking for this person and marks their request reviewed. */
async function markReviewed(admin: Admin, org: string, request: any, reviewId: string) {
  await admin.from("review_requests").update({ reviewed_at: new Date().toISOString(), review_id: reviewId }).eq("id", request.id).is("reviewed_at", null);
  await admin.from("reviews").update({ request_id: request.id, member_id: request.member_id }).eq("id", reviewId);
  const { data: autos } = await admin.from("automations").select("id").eq("organization_id", org).eq("stop_on_review", true);
  const ids = (autos || []).map((a: any) => a.id);
  if (!ids.length) return;
  const who = [request.member_id && `member_id.eq.${request.member_id}`, request.lead_id && `lead_id.eq.${request.lead_id}`, request.run_id && `id.eq.${request.run_id}`]
    .filter(Boolean)
    .join(",");
  if (!who) return;
  await admin
    .from("automation_runs")
    .update({ status: "stopped", stop_reason: "reviewed", finished_at: new Date().toISOString(), next_run_at: null, updated_at: new Date().toISOString() })
    .eq("organization_id", org)
    .in("automation_id", ids)
    .in("status", ["waiting", "running"])
    .or(who);
}

async function syncOrg(admin: Admin, org: string) {
  const { data: row } = await admin.from("organization_google_business").select("*").eq("organization_id", org).maybeSingle();
  if (!row || row.status === "choose_location" || !row.location_name) throw new Plain("Connect Google Business Profile first.");
  const token = await accessFor(admin, row);
  const first = !row.last_sync_at;
  const base = `https://mybusiness.googleapis.com/v4/${row.account_name}/${row.location_name}/reviews`;
  const all: any[] = [];
  let pageToken = "";
  let summary: any = {};
  try {
    for (let page = 0; page < (first ? 6 : 1); page++) {
      const url = new URL(base);
      url.searchParams.set("pageSize", "50");
      url.searchParams.set("orderBy", "updateTime desc");
      if (pageToken) url.searchParams.set("pageToken", pageToken);
      const data = await gbp(token, url.toString());
      summary = data;
      all.push(...(data.reviews || []));
      pageToken = data.nextPageToken || "";
      if (!pageToken) break;
    }
  } catch (e) {
    await admin
      .from("organization_google_business")
      .update({ last_error: e instanceof Error ? e.message : String(e), updated_at: new Date().toISOString() })
      .eq("organization_id", org);
    throw e;
  }
  const ids = all.map((r) => r.reviewId).filter(Boolean);
  const { data: existing } = ids.length
    ? await admin.from("reviews").select("id,external_id").eq("organization_id", org).in("external_id", ids)
    : { data: [] as any[] };
  const known = new Map((existing || []).map((r: any) => [r.external_id, r.id]));
  const rows = all
    .filter((r) => r.reviewId)
    .map((r) => ({
      organization_id: org,
      source: "google",
      external_id: r.reviewId,
      author_name: String(r.reviewer?.isAnonymous ? "A Google user" : r.reviewer?.displayName || "A Google user").slice(0, 120),
      author_photo_url: r.reviewer?.profilePhotoUrl || null,
      rating: starNumber(r.starRating) || null,
      comment: r.comment ? String(r.comment).slice(0, 5000) : null,
      reviewed_at: r.createTime || new Date().toISOString(),
      reply_text: r.reviewReply?.comment || null,
      replied_at: r.reviewReply?.updateTime || null,
    }));
  if (rows.length) {
    const { error } = await admin.from("reviews").upsert(rows, { onConflict: "organization_id,external_id", ignoreDuplicates: false });
    if (error) throw error;
  }
  const fresh = rows.filter((r) => !known.has(r.external_id));
  let matched = 0;
  if (fresh.length) {
    const { data: saved } = await admin.from("reviews").select("id,external_id,author_name,rating").eq("organization_id", org).in("external_id", fresh.map((r) => r.external_id));
    const since = new Date(Date.now() - 120 * 86400000).toISOString();
    const { data: open } = await admin
      .from("review_requests")
      .select("id,member_id,lead_id,run_id,created_at,members(first_name,last_name),leads(first_name,last_name)")
      .eq("organization_id", org)
      .is("reviewed_at", null)
      .gte("created_at", since)
      .order("created_at", { ascending: false })
      .limit(500);
    for (const review of saved || []) {
      const request = (open || []).find((q: any) => nameMatches(review.author_name, q.members || q.leads));
      if (request) {
        await markReviewed(admin, org, request, review.id);
        open!.splice(open!.indexOf(request), 1);
        matched++;
      }
      // The first pull brings in old reviews: only alert about ones that are new since.
      if (!first)
        await admin.from("admin_notifications").insert({
          organization_id: org,
          event_type: "review_received",
          title: `New ${review.rating ? `${review.rating}-star ` : ""}Google review from ${shortName(review.author_name)}`,
          body: (rows.find((r) => r.external_id === review.external_id)?.comment || "No comment, just stars.").slice(0, 500),
          section: "Reviews",
          member_id: request?.member_id || null,
          dedupe_key: `google_review:${review.external_id}`,
        });
    }
  }
  const total = Number(summary.totalReviewCount) || null;
  const avg = Number(summary.averageRating) || null;
  const now = new Date().toISOString();
  await admin.from("organization_google_business").update({ last_sync_at: now, last_error: null, status: "active", updated_at: now }).eq("organization_id", org);
  if (total || avg)
    await admin
      .from("organization_review_settings")
      .upsert({ organization_id: org, google_rating: avg ? Math.round(avg * 10) / 10 : null, google_review_count: total, rating_checked_at: now, updated_at: now }, { onConflict: "organization_id" });
  return { pulled: rows.length, new: fresh.length, matched };
}

async function replyTo(admin: Admin, org: string, reviewId: string, text: string | null) {
  const { data: review } = await admin.from("reviews").select("*").eq("id", reviewId).eq("organization_id", org).maybeSingle();
  if (!review || review.source !== "google") throw new Plain("Only Google reviews can be answered here.");
  const { data: row } = await admin.from("organization_google_business").select("*").eq("organization_id", org).maybeSingle();
  if (!row || row.status !== "active") throw new Plain("Connect Google Business Profile to reply from here.");
  const token = await accessFor(admin, row);
  const url = `https://mybusiness.googleapis.com/v4/${row.account_name}/${row.location_name}/reviews/${encodeURIComponent(review.external_id)}/reply`;
  if (text === null) {
    await gbp(token, url, { method: "DELETE" });
    await admin.from("reviews").update({ reply_text: null, replied_at: null }).eq("id", reviewId);
    return { removed: true };
  }
  const comment = String(text || "").trim().slice(0, 4000);
  if (comment.length < 2) throw new Plain("Write your reply first.");
  const data = await gbp(token, url, { method: "PUT", body: JSON.stringify({ comment }) });
  await admin.from("reviews").update({ reply_text: data.comment || comment, replied_at: data.updateTime || new Date().toISOString() }).eq("id", reviewId);
  return { replied: true };
}

async function disconnect(admin: Admin, org: string) {
  const { data: row } = await admin.from("organization_google_business").select("refresh_token").eq("organization_id", org).maybeSingle();
  if (row?.refresh_token)
    await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(row.refresh_token)}`, { method: "POST" }).catch(() => null);
  await admin.from("organization_google_business").delete().eq("organization_id", org);
  return { disconnected: true };
}

async function tick(admin: Admin) {
  const report: Record<string, unknown>[] = [];
  const { data: connected } = await admin.from("organization_google_business").select("organization_id").eq("status", "active");
  for (const r of connected || []) {
    try {
      report.push({ org: r.organization_id, ...(await syncOrg(admin, r.organization_id)) });
    } catch (e) {
      report.push({ org: r.organization_id, error: e instanceof Error ? e.message : String(e) });
    }
  }
  // Companies without Business Profile: refresh the Places rating once a day.
  if (MAPS_KEY()) {
    const skip = new Set((connected || []).map((r: any) => r.organization_id));
    const { data: rows } = await admin
      .from("organization_review_settings")
      .select("organization_id,google_place_id,rating_checked_at")
      .not("google_place_id", "is", null)
      .or(`rating_checked_at.is.null,rating_checked_at.lt.${new Date(Date.now() - 20 * 3600000).toISOString()}`)
      .limit(100);
    for (const r of rows || []) {
      if (skip.has(r.organization_id)) continue;
      try {
        const p = await placeDetails(r.google_place_id);
        await admin
          .from("organization_review_settings")
          .update({ google_rating: p.rating, google_review_count: p.review_count, rating_checked_at: new Date().toISOString() })
          .eq("organization_id", r.organization_id);
      } catch (e) {
        report.push({ org: r.organization_id, places_error: e instanceof Error ? e.message : String(e) });
      }
    }
  }
  return report;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const admin = adminClient();
  try {
    const body = await req.json().catch(() => ({}));
    const action = String(body.action || "");
    if (action === "tick") {
      const supplied = req.headers.get("x-rewash-cron-secret") || "";
      const { data: secret } = await admin.from("internal_cron_secrets").select("secret").eq("key", "google_reviews").maybeSingle();
      if (!supplied || !secret?.secret || supplied !== secret.secret) return fail("Not allowed.", 403);
      return json({ ok: true, report: await tick(admin) });
    }
    const who = await companyUser(admin, req, body.organization_id ? String(body.organization_id) : undefined);
    if (!who || !who.organizationId || !["owner", "admin", "staff"].includes(who.role)) return fail("Sign in again.", 401);
    const org = who.organizationId;
    const manager = ["owner", "admin"].includes(who.role);
    if (action === "status") {
      const { data: connection } = await admin
        .from("organization_google_business")
        .select("account_name,location_name,location_title,location_address,place_id,status,locations,connected_at,last_sync_at,last_error")
        .eq("organization_id", org)
        .maybeSingle();
      if (connection?.locations) connection.locations = connection.locations.map(({ location, title, address }: any) => ({ location, title, address }));
      return json({ oauth_configured: oauthConfigured(), places_configured: Boolean(MAPS_KEY()), connection, redirect_uri: REDIRECT_URI() });
    }
    if (action === "reply" || action === "delete_reply")
      return json(await replyTo(admin, org, String(body.review_id || ""), action === "reply" ? String(body.text || "") : null));
    if (action === "sync") return json(await syncOrg(admin, org));
    if (!manager) return fail("Only the company owner or an admin can change Google settings.", 403);
    if (action === "find_place") return json({ places: await findPlace(body.query) });
    if (action === "use_place") return json(await usePlace(admin, org, body.place_id));
    if (action === "connect_start") return json(await connectStart(admin, org, who.user.id));
    if (action === "connect_finish") return json(await connectFinish(admin, who.user.id, body.code, body.state));
    if (action === "choose_location") return json(await chooseLocation(admin, org, String(body.location || "")));
    if (action === "disconnect") return json(await disconnect(admin, org));
    return fail("Unknown action.");
  } catch (e) {
    if (e instanceof Plain) return fail(e.message, 400);
    console.error("google-business", e);
    return fail(e instanceof Error ? e.message : "Request failed.", 500);
  }
});
