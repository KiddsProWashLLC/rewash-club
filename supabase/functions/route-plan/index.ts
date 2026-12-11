// Route order for a day's stops (Today and a technician's My day).
//
// POST { action, organization_id?, day: "YYYY-MM-DD", route_key?, stops?, start? }
//   get       -> { stops: [keys], source }   the saved order for that route
//   optimize  -> { stops: [keys], missing: [keys], miles }  shortest order, saved
//   save      -> { ok: true }                 a hand-made order, saved
//
// Office staff (owner, admin, staff) may work on any route of their company.
// A technician may only work on their own route (their name), and only on
// stops assigned to them. Booked times are never changed.
//
// Houses without a saved map spot are looked up once with the server key
// (GOOGLE_MAPS_API_KEY, the one address autofill uses) and the spot is saved
// on the property, so a day is only ever looked up once. The Geocoding API is
// used when it is on for that key, otherwise Places Text Search (already on
// for address autofill). Distances are straight-line, which orders nearby
// residential stops well without paying for driving directions.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { adminClient, cors, json } from "../_shared/messaging.ts";
import { companyUser } from "../_shared/stripe.ts";
import {
  milesBetween,
  optimizeOrder,
  routeKeyOf,
  routeMiles,
  UNASSIGNED,
  validStopKey,
} from "../_shared/route-order.mjs";

const STAFF = ["owner", "admin", "staff"];
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MAX_STOPS = 60;

type Point = { lat: number; lng: number };
type Stop = { key: string; propertyId: string | null; who: string };

async function geocode(key: string, address: string): Promise<Point | null> {
  try {
    const res = await fetch(
      `https://maps.googleapis.com/maps/api/geocode/json?region=us&address=${encodeURIComponent(address)}&key=${key}`,
    );
    const data = await res.json();
    const loc = data?.results?.[0]?.geometry?.location;
    if (data?.status === "OK" && Number.isFinite(loc?.lat)) return { lat: loc.lat, lng: loc.lng };
    if (data?.status !== "REQUEST_DENIED") return null;
  } catch {
    /* fall through to Places */
  }
  try {
    const res = await fetch("https://places.googleapis.com/v1/places:searchText", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Goog-Api-Key": key, "X-Goog-FieldMask": "places.location" },
      body: JSON.stringify({ textQuery: address, regionCode: "us", pageSize: 1 }),
    });
    const data = await res.json();
    const loc = data?.places?.[0]?.location;
    if (Number.isFinite(loc?.latitude)) return { lat: loc.latitude, lng: loc.longitude };
  } catch {
    /* no spot */
  }
  return null;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed." }, 405);
  try {
    const body = await req.json().catch(() => ({}));
    const admin = adminClient();
    const action = String(body?.action || "get"),
      day = String(body?.day || "");
    if (!DAY.test(day)) return json({ error: "Pick a day." }, 400);

    // Who is asking: office staff, or a technician (who only gets their own route).
    const token = (req.headers.get("Authorization") || "").replace("Bearer ", "");
    if (!token) return json({ error: "Sign in again." }, 401);
    const {
      data: { user },
    } = await admin.auth.getUser(token);
    if (!user) return json({ error: "Sign in again." }, 401);
    let organizationId = "",
      routeKey = "",
      techName = "";
    if (user.app_metadata?.role === "technician") {
      const { data: tech } = await admin
        .from("technicians")
        .select("organization_id, full_name, active")
        .eq("auth_user_id", user.id)
        .maybeSingle();
      if (!tech?.active) return json({ error: "This technician login is turned off." }, 403);
      organizationId = tech.organization_id;
      techName = tech.full_name;
      routeKey = routeKeyOf(tech.full_name);
    } else {
      const who = await companyUser(admin, req, String(body?.organization_id || ""));
      if (!who) return json({ error: "Sign in again." }, 401);
      if (!STAFF.includes(who.role)) return json({ error: "Only company staff can plan routes." }, 403);
      organizationId = who.organizationId;
      routeKey = routeKeyOf(String(body?.route_key || UNASSIGNED));
    }

    const routeRow = { organization_id: organizationId, route_day: day, route_key: routeKey };

    if (action === "get") {
      const { data } = await admin.from("route_orders").select("stops, source, updated_at").match(routeRow).maybeSingle();
      return json({ stops: data?.stops || [], source: data?.source || null, updated_at: data?.updated_at || null });
    }

    const keys: string[] = Array.from(new Set((Array.isArray(body?.stops) ? body.stops : []).map(String))).filter(validStopKey) as string[];
    if (keys.length > MAX_STOPS) return json({ error: `A route can hold up to ${MAX_STOPS} stops.` }, 400);

    // Every stop must belong to this company (and, for a technician, to them).
    const ids = (kind: string) => keys.filter((k) => k.startsWith(`${kind}:`)).map((k) => k.slice(kind.length + 1));
    const stops = new Map<string, Stop>();
    const [visits, touchups, jobs] = await Promise.all([
      ids("visit").length
        ? admin.from("visits").select("id, property_id, technician_name, members!inner(organization_id)").in("id", ids("visit"))
        : { data: [] },
      ids("touchup").length
        ? admin.from("touchup_requests").select("id, property_id, assigned_staff_name, members!inner(organization_id)").in("id", ids("touchup"))
        : { data: [] },
      ids("job").length
        ? admin.from("jobs").select("id, property_id, technician_name, organization_id").in("id", ids("job"))
        : { data: [] },
    ]);
    for (const v of (visits.data || []) as any[])
      if (v.members?.organization_id === organizationId)
        stops.set(`visit:${v.id}`, { key: `visit:${v.id}`, propertyId: v.property_id, who: v.technician_name });
    for (const t of (touchups.data || []) as any[])
      if (t.members?.organization_id === organizationId)
        stops.set(`touchup:${t.id}`, { key: `touchup:${t.id}`, propertyId: t.property_id, who: t.assigned_staff_name });
    for (const j of (jobs.data || []) as any[])
      if (j.organization_id === organizationId)
        stops.set(`job:${j.id}`, { key: `job:${j.id}`, propertyId: j.property_id, who: j.technician_name });
    const mine = keys.filter((k) => stops.has(k) && (!techName || routeKeyOf(stops.get(k)!.who) === routeKey));
    if (mine.length !== keys.length) return json({ error: "Some of these stops aren't on this route any more. Refresh and try again." }, 409);

    const save = async (order: string[], source: "optimized" | "manual") => {
      const { error } = await admin
        .from("route_orders")
        .upsert({ ...routeRow, stops: order, source, updated_by: user.id, updated_at: new Date().toISOString() });
      if (error) throw new Error(error.message.includes("route_orders") ? "Route order isn't set up yet: run the route_orders SQL." : error.message);
    };

    if (action === "save") {
      await save(keys, "manual");
      return json({ ok: true });
    }
    if (action !== "optimize") return json({ error: "Unknown action." }, 400);

    // Where each house is. Look up and save the ones we don't know yet.
    const propertyIds = Array.from(new Set(keys.map((k) => stops.get(k)!.propertyId).filter(Boolean))) as string[];
    const { data: props } = propertyIds.length
      ? await admin.from("properties").select("id, address_line1, city, state, postal_code, latitude, longitude").in("id", propertyIds)
      : { data: [] as any[] };
    const spot = new Map<string, Point>();
    const googleKey = Deno.env.get("GOOGLE_MAPS_API_KEY") || "";
    let lookedUp = 0;
    for (const p of (props || []) as any[]) {
      if (p.latitude != null && p.longitude != null && Number.isFinite(Number(p.latitude))) {
        spot.set(p.id, { lat: Number(p.latitude), lng: Number(p.longitude) });
        continue;
      }
      const address = [p.address_line1, p.city, p.state, p.postal_code].filter(Boolean).join(", ");
      if (!googleKey || !p.address_line1) continue;
      const found = await geocode(googleKey, address);
      if (!found) continue;
      lookedUp++;
      spot.set(p.id, found);
      await admin.from("properties").update({ latitude: found.lat, longitude: found.lng }).eq("id", p.id);
    }

    // The first keep_first stops (done or under way) stay where they are; the
    // rest are ordered from the technician's spot, or from the last kept stop.
    const keepFirst = Math.max(0, Math.min(keys.length, Number(body?.keep_first) || 0)),
      kept = keys.slice(0, keepFirst),
      rest = keys.slice(keepFirst);
    const spotOf = (k: string) => spot.get(String(stops.get(k)!.propertyId));
    const located = rest.filter((k) => spotOf(k)),
      missing = rest.filter((k) => !spotOf(k));
    const points = located.map((k) => spotOf(k)!);
    const device = body?.start && Number.isFinite(Number(body.start.lat)) && Number.isFinite(Number(body.start.lng))
      ? { lat: Number(body.start.lat), lng: Number(body.start.lng) }
      : null;
    // Ignore a device spot more than 60 miles from every stop (an office computer far away).
    const lastKept = [...kept].reverse().map(spotOf).find(Boolean) || null;
    const start = device && points.some((p) => milesBetween(device, p) < 60) ? device : lastKept;
    const order = optimizeOrder(points, start);
    const ordered = kept.concat(order.map((i: number) => located[i]), missing);
    await save(ordered, "optimized");
    return json({
      stops: ordered,
      missing,
      looked_up: lookedUp,
      no_key: !googleKey,
      from: start === device && device ? "device" : start ? "last_stop" : "best_end",
      miles: Math.round(routeMiles(order.map((i: number) => points[i]), start) * 10) / 10,
      before_miles: Math.round(routeMiles(points, start) * 10) / 10,
    });
  } catch (error) {
    return json({ error: error instanceof Error ? error.message : String(error) }, 500);
  }
});
