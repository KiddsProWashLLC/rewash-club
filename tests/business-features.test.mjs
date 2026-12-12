import { test } from "node:test";
import assert from "node:assert/strict";
import {
  featuresFrom,
  menuFor,
  screenAvailable,
  tabsFor,
  quickItemsFor,
} from "../app/business-features.ts";

const routes = (items) => items.map((i) => i.route);

test("missing columns mean both kinds of work, nothing hidden", () => {
  assert.deepEqual(featuresFrom(null), { plans: true, oneTime: true, hidden: [] });
  assert.deepEqual(featuresFrom({}), { plans: true, oneTime: true, hidden: [] });
  assert.deepEqual(featuresFrom({ offers_plans: false, offers_one_time: false, hidden_screens: [] }), {
    plans: true,
    oneTime: true,
    hidden: [],
  });
});

test("menu groups members under Service plans, never under Customers", () => {
  const menu = menuFor(featuresFrom(null), true);
  const members = menu.find((i) => i.route === "Members");
  assert.equal(members.group, "Service plans");
  assert.equal(menu.find((i) => i.route === "Customers").group, "One-time jobs");
  assert.ok(!routes(menu).includes("Getting Started"));
  assert.ok(routes(menuFor(featuresFrom(null), false)).includes("Getting Started"));
});

test("one-time-only company hides plan screens and gets a Customers tab", () => {
  const f = featuresFrom({ offers_plans: false, offers_one_time: true });
  const menu = routes(menuFor(f, true));
  for (const r of ["Members", "Agreements", "Visits", "Operations", "Home Health"]) assert.ok(!menu.includes(r), r);
  for (const r of ["Customers", "Estimates", "Jobs", "Invoices", "Dashboard", "Settings"]) assert.ok(menu.includes(r), r);
  assert.deepEqual(routes(tabsFor(f)), ["Dashboard", "Schedule", "Inbox", "Customers"]);
  assert.equal(screenAvailable("Members", f), false);
});

test("plans-only company hides one-time screens", () => {
  const f = featuresFrom({ offers_plans: true, offers_one_time: false });
  const menu = routes(menuFor(f, true));
  for (const r of ["Customers", "Estimates", "Jobs", "Invoices"]) assert.ok(!menu.includes(r), r);
  assert.deepEqual(routes(tabsFor(f)), ["Dashboard", "Schedule", "Inbox", "Members"]);
});

test("hidden screens leave the menu and tab bar, but fixed screens can't be hidden", () => {
  const f = featuresFrom({ hidden_screens: ["Home Health", "Inbox", "Dashboard", "Settings"] });
  const menu = routes(menuFor(f, true));
  assert.ok(!menu.includes("Home Health"));
  assert.ok(!menu.includes("Inbox"));
  assert.ok(menu.includes("Dashboard"));
  assert.ok(menu.includes("Settings"));
  assert.deepEqual(routes(tabsFor(f)), ["Dashboard", "Schedule", "Members"]);
  assert.equal(screenAvailable("Price Book", f), true);
});

test("quick-create (+) lists only what the company sells", () => {
  const keys = (f) => quickItemsFor(f).map((i) => i.key);
  assert.deepEqual(keys(featuresFrom({})), ["touchup", "agreement", "invoice", "job", "estimate", "task", "lead", "customer", "member"]);
  assert.deepEqual(keys(featuresFrom({ offers_plans: false })), ["invoice", "job", "estimate", "task", "lead", "customer"]);
  assert.deepEqual(keys(featuresFrom({ offers_one_time: false })), ["touchup", "agreement", "task", "lead", "member"]);
  assert.deepEqual(keys(featuresFrom({ hidden_screens: ["Invoices", "Operations"] })), ["agreement", "job", "estimate", "task", "lead", "customer", "member"]);
  const touchup = quickItemsFor(featuresFrom({}))[0];
  assert.equal(touchup.pickMember, true);
  assert.equal(touchup.section, "Members");
});
