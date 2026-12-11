"use client";
// Route order for a day's stops, shared by Today (office) and My day (technician).
//
// useRoutePlan keeps the saved order for one route (one technician's day),
// puts stops added later in by booked time, and saves a best route or a
// hand-made order. RouteTools is the bar with Best route, Reorder and Open
// route in Maps. Booked times never change: only the order stops are driven.
import { useEffect, useMemo, useState } from "react";
import { supabase as db } from "./supabase";
import { Icon } from "./theme/icons";
import "./route-plan.css";
import {
  applyRouteOrder,
  mapsRouteLinks,
  stopKey,
} from "../supabase/functions/_shared/route-order.mjs";

export { routeKeyOf, stopKey, UNASSIGNED } from "../supabase/functions/_shared/route-order.mjs";

const DONE = ["completed", "cancelled", "declined"];
const UNDER_WAY = ["on_the_way", "in_progress"];

type Stop = { kind?: string; id: string; status: string; scheduled_start: string | null; address: string };

const isPhone = () =>
  typeof window !== "undefined" && window.matchMedia("(pointer: coarse), (max-width: 860px)").matches;

// Where the phone is, if the person lets us know. Never waits more than 6 s.
const deviceSpot = () =>
  new Promise<{ lat: number; lng: number } | null>((resolve) => {
    if (typeof navigator === "undefined" || !navigator.geolocation) return resolve(null);
    const timer = setTimeout(() => resolve(null), 6000);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        clearTimeout(timer);
        resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude });
      },
      () => {
        clearTimeout(timer);
        resolve(null);
      },
      { enableHighAccuracy: false, timeout: 5500, maximumAge: 5 * 60 * 1000 },
    );
  });

async function callRoute(body: Record<string, unknown>) {
  const { data, error } = await db.functions.invoke("route-plan", { body });
  if (error) {
    const details = await (error as any)?.context?.json?.().catch(() => null);
    throw new Error(details?.error || data?.error || "The route service isn't reachable right now.");
  }
  if (data?.error) throw new Error(data.error);
  return data;
}

export function useRoutePlan<T extends Stop>({
  day,
  routeKey,
  stops,
  organizationId,
  tech = false,
}: {
  day: string;
  routeKey: string | null; // null: no single route picked (everyone)
  stops: T[];
  organizationId?: string;
  tech?: boolean;
}) {
  const [saved, setSaved] = useState<string[]>([]),
    [source, setSource] = useState<string | null>(null),
    [draft, setDraft] = useState<string[] | null>(null),
    [busy, setBusy] = useState(false),
    [note, setNote] = useState("");

  useEffect(() => {
    setSaved([]);
    setSource(null);
    setDraft(null);
    setNote("");
    if (!routeKey || !day) return;
    let live = true;
    (async () => {
      try {
        if (tech) {
          const data = await callRoute({ action: "get", day });
          if (live) {
            setSaved(data?.stops || []);
            setSource(data?.source || null);
          }
        } else {
          const { data } = await db
            .from("route_orders")
            .select("stops, source")
            .eq("organization_id", organizationId)
            .eq("route_day", day)
            .eq("route_key", routeKey)
            .maybeSingle();
          if (live) {
            setSaved((data?.stops as string[]) || []);
            setSource(data?.source || null);
          }
        }
      } catch {
        /* No saved order (or not set up yet): booked-time order. */
      }
    })();
    return () => {
      live = false;
    };
  }, [day, routeKey, organizationId, tech]);

  const ordered = useMemo(
    () => (routeKey ? applyRouteOrder(stops, draft || saved) : applyRouteOrder(stops, [])) as T[],
    [stops, saved, draft, routeKey],
  );

  const keys = ordered.map(stopKey);
  const request = (extra: Record<string, unknown>) =>
    callRoute({ day, route_key: routeKey, organization_id: organizationId, ...extra });

  // Best route: done stops first, then the ones under way, then the rest in
  // the shortest order from where the phone is (or the last stop worked).
  const optimize = async () => {
    if (!routeKey) return;
    setBusy(true);
    setNote("");
    try {
      const done = ordered.filter((s) => DONE.includes(s.status)),
        active = ordered.filter((s) => UNDER_WAY.includes(s.status)),
        rest = ordered.filter((s) => !DONE.includes(s.status) && !UNDER_WAY.includes(s.status));
      const start = rest.length > 1 && isPhone() ? await deviceSpot() : null;
      const data = await request({
        action: "optimize",
        stops: [...done, ...active, ...rest].map(stopKey),
        keep_first: done.length + active.length,
        start,
      });
      setSaved(data.stops || []);
      setSource("optimized");
      setDraft(null);
      const parts: string[] = [];
      if (data.no_key) parts.push("Address lookups aren't set up, so only houses with a saved map spot could be placed.");
      if (data.missing?.length)
        parts.push(`${data.missing.length} stop${data.missing.length === 1 ? "" : "s"} without a findable address ${data.missing.length === 1 ? "is" : "are"} at the end.`);
      if (Number(data.before_miles) > Number(data.miles) + 0.05)
        parts.unshift(`About ${data.miles} mi between stops, down from ${data.before_miles} mi.`);
      else if (data.miles != null && rest.length > 1) parts.unshift("This was already the shortest order we could find.");
      if (data.from === "device") parts.push("Starts from where you are now.");
      setNote(parts.join(" "));
    } catch (e) {
      setNote(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const startReorder = () => setDraft(keys);
  const cancelReorder = () => setDraft(null);
  const move = (key: string, by: number) =>
    setDraft((current) => {
      const list = [...(current || keys)],
        from = list.indexOf(key),
        to = from + by;
      if (from < 0 || to < 0 || to >= list.length) return current;
      [list[from], list[to]] = [list[to], list[from]];
      return list;
    });
  const saveReorder = async () => {
    if (!draft) return;
    setBusy(true);
    setNote("");
    try {
      if (tech) await request({ action: "save", stops: draft });
      else {
        const { error } = await db.from("route_orders").upsert({
          organization_id: organizationId,
          route_day: day,
          route_key: routeKey,
          stops: draft,
          source: "manual",
          updated_at: new Date().toISOString(),
        });
        if (error)
          throw new Error(
            /route_orders/.test(error.message) ? "Route order isn't set up yet: run the route_orders SQL." : error.message,
          );
      }
      setSaved(draft);
      setSource("manual");
      setDraft(null);
      setNote("Route order saved.");
    } catch (e) {
      setNote(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return {
    ordered,
    source,
    busy,
    note,
    reordering: draft !== null,
    startReorder,
    cancelReorder,
    saveReorder,
    move,
    optimize,
  };
}

type Plan = ReturnType<typeof useRoutePlan>;

// Best route / Reorder / Open route in Maps.
export function RouteTools({ plan, label }: { plan: Plan; label?: string }) {
  const [legsOpen, setLegsOpen] = useState(false);
  const left = plan.ordered.filter((s: Stop) => !DONE.includes(s.status) && s.address);
  const legs = mapsRouteLinks(
    left.map((s: Stop) => s.address),
    { phone: isPhone() },
  );
  const canPlan = plan.ordered.filter((s: Stop) => !DONE.includes(s.status)).length > 1;
  if (plan.reordering)
    return (
      <div className="route-tools is-reordering">
        <span className="route-tools-hint">Use the arrows to move stops, then save.</span>
        <div className="route-tools-actions">
          <button className="ds-btn ds-btn-sm" disabled={plan.busy} onClick={plan.cancelReorder}>
            Cancel
          </button>
          <button className="ds-btn ds-btn-sm ds-btn-primary" disabled={plan.busy} onClick={() => void plan.saveReorder()}>
            {plan.busy ? "Saving…" : "Save order"}
          </button>
        </div>
      </div>
    );
  return (
    <div className="route-tools">
      <span className="route-tools-hint">
        {label ? `${label}: ` : ""}
        {plan.source === "optimized" ? "Best route order" : plan.source === "manual" ? "Your route order" : "Booked-time order"}
      </span>
      <div className="route-tools-actions">
        {canPlan && (
          <button className="ds-btn ds-btn-sm ds-btn-primary" disabled={plan.busy} onClick={() => void plan.optimize()}>
            <Icon name="route" size={15} /> {plan.busy ? "Finding route…" : "Best route"}
          </button>
        )}
        {plan.ordered.length > 1 && (
          <button className="ds-btn ds-btn-sm" disabled={plan.busy} onClick={plan.startReorder}>
            Reorder
          </button>
        )}
        {legs.length === 1 && (
          <a className="ds-btn ds-btn-sm" href={legs[0].url} target="_blank" rel="noreferrer">
            Open route in Maps
          </a>
        )}
        {legs.length > 1 && (
          <button className="ds-btn ds-btn-sm" aria-expanded={legsOpen} onClick={() => setLegsOpen((o) => !o)}>
            Open route in Maps
          </button>
        )}
      </div>
      {legsOpen && legs.length > 1 && (
        <div className="route-legs">
          <small>Google Maps only takes {isPhone() ? "a few stops at a time on a phone" : "10 stops at a time"}. Open each part in turn:</small>
          {legs.map((leg) => (
            <a key={leg.first} className="ds-btn ds-btn-sm" href={leg.url} target="_blank" rel="noreferrer">
              Stops {leg.first}–{leg.last} of {left.length}
            </a>
          ))}
        </div>
      )}
      {plan.note && (
        <p className="route-tools-note" role="status">
          {plan.note}
        </p>
      )}
    </div>
  );
}

// Up / down arrows for one stop while reordering.
export function RouteMove({ plan, stop, index, count }: { plan: Plan; stop: Stop; index: number; count: number }) {
  const key = stopKey(stop);
  return (
    <span className="route-move">
      <button type="button" className="ds-btn ds-btn-sm" aria-label="Move up" disabled={index === 0} onClick={() => plan.move(key, -1)}>
        <Icon name="up" size={16} />
      </button>
      <button type="button" className="ds-btn ds-btn-sm" aria-label="Move down" disabled={index === count - 1} onClick={() => plan.move(key, 1)}>
        <Icon name="down" size={16} />
      </button>
    </span>
  );
}
