import { test } from "node:test";
import assert from "node:assert/strict";
import {
  applyRouteOrder,
  mapsRouteLinks,
  milesBetween,
  optimizeOrder,
  routeKeyOf,
  routeMiles,
  stopKey,
  validStopKey,
} from "../supabase/functions/_shared/route-order.mjs";

const id = (n) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;

test("route keys match technician names loosely", () => {
  assert.equal(routeKeyOf("  Jake   Smith "), "jake smith");
  assert.equal(routeKeyOf(""), "unassigned");
  assert.equal(routeKeyOf(null), "unassigned");
});

test("stop keys", () => {
  assert.equal(stopKey({ kind: "touchup", id: id(1) }), `touchup:${id(1)}`);
  assert.equal(stopKey({ id: id(1) }), `visit:${id(1)}`);
  assert.ok(validStopKey(`job:${id(2)}`));
  assert.ok(!validStopKey(`job:abc`));
  assert.ok(!validStopKey(`member:${id(2)}`));
});

test("saved order wins and new stops slot in by time", () => {
  const stops = [
    { kind: "visit", id: id(1), scheduled_start: "2026-12-11T14:00:00Z" },
    { kind: "visit", id: id(2), scheduled_start: "2026-12-11T14:00:00Z" },
    { kind: "visit", id: id(3), scheduled_start: "2026-12-11T19:00:00Z" },
    { kind: "job", id: id(4), scheduled_start: "2026-12-11T16:00:00Z" },
  ];
  // No saved order: booked time.
  assert.deepEqual(applyRouteOrder(stops, []).map((s) => s.id), [id(1), id(2), id(4), id(3)]);
  // Saved: 3, 2, 1. Stop 4 (11 AM) wasn't saved: goes after the last placed stop booked before it.
  const out = applyRouteOrder(stops, [`visit:${id(3)}`, `visit:${id(2)}`, `visit:${id(1)}`, `visit:${id(99)}`]);
  assert.deepEqual(out.map((s) => s.id), [id(3), id(2), id(1), id(4)]);
});

test("optimized order is never longer than booked order", () => {
  // Four houses on a line, booked out of order.
  const pts = [
    { lat: 35.0, lng: -80.0 },
    { lat: 35.0, lng: -80.3 },
    { lat: 35.0, lng: -80.1 },
    { lat: 35.0, lng: -80.2 },
  ];
  const order = optimizeOrder(pts);
  const sorted = order.map((i) => pts[i].lng);
  assert.ok(
    JSON.stringify(sorted) === JSON.stringify([-80.0, -80.1, -80.2, -80.3]) ||
      JSON.stringify(sorted) === JSON.stringify([-80.3, -80.2, -80.1, -80.0]),
  );
  // From a start at the west end, the route heads east.
  const fromWest = optimizeOrder(pts, { lat: 35.0, lng: -80.4 }).map((i) => pts[i].lng);
  assert.deepEqual(fromWest, [-80.3, -80.2, -80.1, -80.0]);
});

test("random days: optimized beats or ties booked order", () => {
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let day = 0; day < 20; day++) {
    const pts = Array.from({ length: 3 + Math.floor(rnd() * 25) }, () => ({ lat: 35 + rnd() * 0.3, lng: -80 - rnd() * 0.3 }));
    const order = optimizeOrder(pts);
    assert.equal(new Set(order).size, pts.length);
    assert.ok(routeMiles(order.map((i) => pts[i])) <= routeMiles(pts) + 1e-9);
  }
});

test("miles between", () => {
  const m = milesBetween({ lat: 35.2271, lng: -80.8431 }, { lat: 35.7796, lng: -78.6382 });
  assert.ok(m > 125 && m < 135, String(m)); // Charlotte to Raleigh
});

test("maps links split into legs on phones", () => {
  const addrs = ["A", "B", "C", "D", "E", "F"];
  const phone = mapsRouteLinks(addrs, { phone: true });
  assert.equal(phone.length, 2);
  assert.deepEqual([phone[0].first, phone[0].last, phone[1].first, phone[1].last], [1, 4, 5, 6]);
  const first = new URL(phone[0].url);
  assert.equal(first.searchParams.get("origin"), null);
  assert.equal(first.searchParams.get("destination"), "D");
  assert.equal(first.searchParams.get("waypoints"), "A|B|C");
  const second = new URL(phone[1].url);
  assert.equal(second.searchParams.get("origin"), "D");
  assert.equal(second.searchParams.get("destination"), "F");
  const desk = mapsRouteLinks(addrs);
  assert.equal(desk.length, 1);
  assert.equal(new URL(desk[0].url).searchParams.get("waypoints"), "A|B|C|D|E");
  assert.deepEqual(mapsRouteLinks([]), []);
});
