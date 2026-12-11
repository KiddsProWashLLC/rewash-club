import { test } from "node:test";
import assert from "node:assert/strict";
import { countdown, shortName, oneTimePriceCents, planValue, photoTimeline, latestPair } from "../app/member-engage-math.ts";

const now = new Date("2026-12-11T15:00:00Z"); // 10 AM Eastern

test("countdown counts Eastern calendar days", () => {
  assert.equal(countdown("2026-12-11T22:00:00Z", now).label, "Today");
  assert.equal(countdown("2026-12-12T04:30:00Z", now).label, "Today"); // 11:30 PM Eastern
  assert.equal(countdown("2026-12-12T14:00:00Z", now).label, "Tomorrow");
  assert.equal(countdown("2026-12-16T14:00:00Z", now).label, "In 5 days");
  assert.equal(countdown("2027-01-01T14:00:00Z", now).label, "In 3 weeks");
  assert.equal(countdown(null, now), null);
});

test("shortName", () => {
  assert.equal(shortName("Jonathan Richardson-Abernathy"), "Jonathan R.");
  assert.equal(shortName("Chase"), "Chase");
  assert.equal(shortName(""), "");
});

const prices = [
  { name: "House soft wash", unit: "flat", base_price_cents: 42500, minimum_cents: 0 },
  { name: "Driveway cleaning", unit: "sqft", base_price_cents: 25, minimum_cents: 15000 },
  { name: "Gutter brightening", unit: "each", base_price_cents: 12500, minimum_cents: 0 },
  { name: "Wash", unit: "flat", base_price_cents: 1, minimum_cents: 0 },
];

test("one-time price matches by name, measured services at their minimum", () => {
  assert.equal(oneTimePriceCents("House soft wash", prices), 42500);
  assert.equal(oneTimePriceCents("house SOFT wash (all elevations)", prices), 42500);
  assert.equal(oneTimePriceCents("Driveway cleaning", prices), 15000);
  assert.equal(oneTimePriceCents("Gutter brightening and downspout flush", prices), 12500);
  assert.equal(oneTimePriceCents("Window rinse", prices), 0);
});

test("plan value: last 12 months of completed services vs monthly charges", () => {
  const visits = [
    { status: "completed", scheduled_start: "2026-10-01T14:00:00Z", visit_services: [
      { service_name: "House soft wash", completed: true },
      { service_name: "Driveway cleaning", completed: true },
      { service_name: "Gutter brightening", completed: false },
    ] },
    { status: "completed", scheduled_start: "2025-06-01T14:00:00Z", visit_services: [{ service_name: "House soft wash", completed: true }] },
    { status: "scheduled", scheduled_start: "2026-12-20T14:00:00Z", visit_services: [{ service_name: "House soft wash", completed: false }] },
  ];
  const agreement = { billing_frequency: "monthly", recurring_amount: 50, starts_on: "2026-09-15", setup_amount: 0 };
  const v = planValue({ visits, prices, agreement, now });
  assert.equal(v.valueCents, 57500);
  assert.equal(v.servicesDone, 2);
  assert.equal(v.visitsDone, 1);
  // Sep 15, Oct 15, Nov 15 = 3 charges of $50
  assert.equal(v.paidCents, 15000);
  assert.equal(v.savingsCents, 42500);
  assert.equal(v.periodLabel, "month");
});

test("plan value without an agreement has no paid amount", () => {
  const v = planValue({ visits: [], prices, agreement: null, now });
  assert.equal(v.paidCents, null);
  assert.equal(v.savingsCents, 0);
});

test("photo timeline groups by visit, newest first, before/after split", () => {
  const visits = [
    { id: "v1", title: "Spring", quarter: 1, service_year: 1, scheduled_start: "2026-04-01T14:00:00Z" },
    { id: "v2", title: "Fall", quarter: 3, service_year: 1, scheduled_start: "2026-10-01T14:00:00Z" },
  ];
  const photos = [
    { id: "a", visit_id: "v1", stage: "before", created_at: "2026-04-01T15:00:00Z" },
    { id: "b", visit_id: "v1", stage: "after", created_at: "2026-04-01T16:00:00Z" },
    { id: "c", visit_id: "v2", stage: "before", created_at: "2026-10-01T15:00:00Z" },
    { id: "d", touchup_id: "t1", stage: "after", created_at: "2026-11-01T15:00:00Z" },
  ];
  const groups = photoTimeline(photos, visits, [{ id: "t1", issue_type: "Spider webs", created_at: "2026-11-01T12:00:00Z" }]);
  assert.deepEqual(groups.map((g) => g.key), ["t:t1", "v:v2", "v:v1"]);
  assert.equal(groups[0].title, "Touch-up: Spider webs");
  assert.equal(latestPair(groups).key, "v:v1");
});
