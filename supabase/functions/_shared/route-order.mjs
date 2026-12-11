// Route order for a day's stops. Plain JavaScript so the app, the route-plan
// edge function and the tests share one copy.
//
// A stop key is "<kind>:<id>" (kind is visit, touchup or job). A route key
// names whose route it is: the technician's name, lower-cased with single
// spaces (the same match technician logins use), or "unassigned".

export const stopKey = (stop) => `${stop.kind || "visit"}:${stop.id}`;

export const UNASSIGNED = "unassigned";
export const routeKeyOf = (name) => {
  const key = String(name || "").trim().replace(/\s+/g, " ").toLowerCase();
  return key || UNASSIGNED;
};

const STOP_KEY = /^(visit|touchup|job):[0-9a-f-]{36}$/i;
export const validStopKey = (key) => STOP_KEY.test(String(key || ""));

// Saved keys first, in their saved order. Stops the saved order doesn't know
// (added or moved here after it was saved) keep their booked-time order and go
// in after the saved stop booked just before them, so a new 2 PM stop lands
// among the afternoon stops, not at the very end.
export function applyRouteOrder(stops, savedKeys) {
  const byTime = [...stops].sort((a, b) => String(a.scheduled_start || "").localeCompare(String(b.scheduled_start || "")));
  const saved = (savedKeys || []).filter((k) => byTime.some((s) => stopKey(s) === k));
  if (!saved.length) return byTime;
  const result = saved.map((k) => byTime.find((s) => stopKey(s) === k));
  for (const stop of byTime) {
    if (saved.includes(stopKey(stop))) continue;
    // Last stop already placed that is booked no later than this one.
    let at = -1;
    result.forEach((placed, i) => {
      if (String(placed.scheduled_start || "") <= String(stop.scheduled_start || "")) at = i;
    });
    result.splice(at + 1, 0, stop);
  }
  return result;
}

// Straight-line distance in miles.
export function milesBetween(a, b) {
  const rad = (d) => (d * Math.PI) / 180,
    dLat = rad(b.lat - a.lat),
    dLng = rad(b.lng - a.lng),
    h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 3958.8 * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}

const pathMiles = (points, order, start) => {
  let total = 0,
    prev = start || null;
  for (const i of order) {
    if (prev) total += milesBetween(prev, points[i]);
    prev = points[i];
  }
  return total;
};

const nearestFrom = (points, first, start) => {
  const left = new Set(points.map((_, i) => i)),
    order = [];
  let here = start;
  if (first != null) {
    order.push(first);
    left.delete(first);
    here = points[first];
  }
  while (left.size) {
    let best = -1,
      bestMiles = Infinity;
    for (const i of left) {
      const m = milesBetween(here, points[i]);
      if (m < bestMiles) {
        best = i;
        bestMiles = m;
      }
    }
    order.push(best);
    left.delete(best);
    here = points[best];
  }
  return order;
};

// Untangles crossings: reverses any stretch of the route that makes it shorter.
const twoOpt = (points, order, start) => {
  let best = order.slice(),
    bestMiles = pathMiles(points, best, start),
    better = true;
  while (better) {
    better = false;
    for (let i = 0; i < best.length - 1; i++) {
      for (let k = i + 1; k < best.length; k++) {
        const next = best.slice(0, i).concat(best.slice(i, k + 1).reverse(), best.slice(k + 1)),
          miles = pathMiles(points, next, start);
        if (miles < bestMiles - 1e-9) {
          best = next;
          bestMiles = miles;
          better = true;
        }
      }
    }
  }
  return best;
};

// The shortest order we can find through points ({lat, lng}), as indexes.
// With a start (where the technician is now) the route leaves from there;
// without one it may begin at whichever end makes the whole drive shortest.
// Ends where it ends: nobody has to drive back to the first stop.
export function optimizeOrder(points, start) {
  if (points.length < 2) return points.map((_, i) => i);
  if (start) return twoOpt(points, nearestFrom(points, null, start), start);
  // A route with no start begins at an edge of the area, so on a long day
  // only the stops farthest from the middle are tried as the first stop.
  const mid = {
      lat: points.reduce((t, p) => t + p.lat, 0) / points.length,
      lng: points.reduce((t, p) => t + p.lng, 0) / points.length,
    },
    firsts = points
      .map((p, i) => [i, milesBetween(mid, p)])
      .sort((a, b) => b[1] - a[1])
      .slice(0, points.length <= 10 ? points.length : 6)
      .map(([i]) => i);
  let best = null,
    bestMiles = Infinity;
  for (const first of firsts) {
    const order = twoOpt(points, nearestFrom(points, first, null), null),
      miles = pathMiles(points, order, null);
    if (miles < bestMiles) {
      best = order;
      bestMiles = miles;
    }
  }
  return best;
}

export const routeMiles = (points, start) => pathMiles(points, points.map((_, i) => i), start);

// Google Maps driving links through the stops in order. Google allows 9 stops
// between start and finish on a computer but only 3 on a phone, so a long
// route comes back as several legs, each starting where the last one ended.
// The first leg leaves from wherever the phone is (no origin given).
export function mapsRouteLinks(addresses, { phone = false } = {}) {
  const list = addresses.filter(Boolean),
    perLeg = (phone ? 3 : 9) + 1, // waypoints + destination
    legs = [];
  let from = null,
    i = 0;
  while (i < list.length) {
    const chunk = list.slice(i, i + perLeg),
      params = new URLSearchParams({ api: "1" });
    if (from) params.set("origin", from);
    params.set("destination", chunk[chunk.length - 1]);
    if (chunk.length > 1) params.set("waypoints", chunk.slice(0, -1).join("|"));
    params.set("travelmode", "driving");
    legs.push({ first: i + 1, last: i + chunk.length, url: `https://www.google.com/maps/dir/?${params.toString()}` });
    from = chunk[chunk.length - 1];
    i += chunk.length;
  }
  return legs;
}
