import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  billingSummary,
  chunk,
  pickPhotoVisit,
  RESENDABLE_AGREEMENT,
  templateMayFillServices,
  templateMayRename,
  termsParagraphs,
} from "../app/plan-helpers.ts";
import { findAuthUserByEmail } from "../supabase/functions/_shared/find-auth-user.mjs";

const source = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

test("terms split on real and legacy literal line breaks", () => {
  assert.deepEqual(termsParagraphs("1. A — a\n\n2. B — b"), ["1. A — a", "2. B — b"]);
  assert.deepEqual(termsParagraphs("1. A — a\\n\\n2. B — b"), ["1. A — a", "2. B — b"]);
  assert.deepEqual(termsParagraphs(null), []);
});

test("default agreement terms use real line breaks", async () => {
  const admin = await source("app/agreements-admin.tsx");
  assert.ok(!admin.includes('"\\\\n\\\\n"'), "terms must not be joined with a literal backslash-n");
});

test("billing follows the agreement's frequency", () => {
  assert.deepEqual(
    billingSummary({ billing_frequency: "quarterly", recurring_amount: 300, setup_amount: 0 }),
    { cadence: "Quarterly", periodLabel: "quarter", paymentsPerYear: 4, recurring: 300, setup: 0, annual: 1200 },
  );
  assert.equal(billingSummary({ billing_frequency: "annual", recurring_amount: 900 }).annual, 900);
  assert.equal(billingSummary({ billing_frequency: "monthly", recurring_amount: 240 }).annual, 2880);
  assert.equal(
    billingSummary({ billing_frequency: "monthly", recurring_amount: 240, annual_recurring_value: 2500 }).annual,
    2500,
  );
});

test("member portal shows the agreement's own terms and billing", async () => {
  const portal = await source("app/member-agreements.tsx");
  assert.ok(portal.includes("termsParagraphs(selected.terms)"));
  assert.ok(portal.includes("billingSummary(selected)"));
  assert.ok(!portal.includes("Payment processing added next"));
  assert.ok(!portal.includes("12 payments per year"));
});

test("chunk keeps every id and caps batch size", () => {
  const ids = Array.from({ length: 250 }, (_, i) => i);
  const batches = chunk(ids, 100);
  assert.deepEqual(batches.map((b) => b.length), [100, 100, 50]);
  assert.deepEqual(batches.flat(), ids);
});

test("photos go to the active visit, else the latest completed, else the next scheduled", () => {
  const q1 = { id: "q1", status: "completed", completed_at: "2026-03-01T15:00:00Z" };
  const q2 = { id: "q2", status: "completed", completed_at: "2026-06-01T15:00:00Z" };
  const q3 = { id: "q3", status: "scheduled", scheduled_start: "2026-09-01T13:00:00Z" };
  const q4 = { id: "q4", status: "scheduled", scheduled_start: "2026-12-01T14:00:00Z" };
  assert.equal(pickPhotoVisit([q1, q2, q3, q4])?.id, "q2");
  assert.equal(pickPhotoVisit([q1, q2, { ...q3, status: "in_progress" }, q4])?.id, "q3");
  assert.equal(pickPhotoVisit([q4, q3])?.id, "q3");
  assert.equal(pickPhotoVisit([{ id: "x", status: "cancelled" }]), null);
});

test("template changes never replace an existing checklist", () => {
  assert.equal(templateMayFillServices({ status: "unscheduled" }, 0), true);
  assert.equal(templateMayFillServices({ status: "scheduled" }, 3), false);
  assert.equal(templateMayFillServices({ status: "in_progress" }, 0), false);
  assert.equal(templateMayRename({ status: "completed" }), false);
  assert.equal(templateMayRename({ status: "confirmed" }), true);
});

test("template save does not delete visit services", async () => {
  const template = await source("app/template-settings.tsx");
  assert.ok(!/from\("visit_services"\)\s*\.delete\(\)/.test(template));
});

test("viewed agreements can be resent", () => {
  assert.ok(RESENDABLE_AGREEMENT.includes("viewed"));
  assert.ok(RESENDABLE_AGREEMENT.includes("sent"));
});

test("member delete removes the record before the photo files", async () => {
  const workspace = await source("app/admin-workspace.tsx");
  const body = workspace.slice(workspace.indexOf("const deleteMember"), workspace.indexOf("const resendInvite"));
  assert.ok(body.indexOf('.from("members")') < body.indexOf('storage.from("care-photos").remove'));
});

test("auth user lookup searches past the first page", async () => {
  const pages = [
    Array.from({ length: 2 }, (_, i) => ({ id: `a${i}`, email: `a${i}@example.com` })),
    [{ id: "target", email: "Owner@Example.com" }],
  ];
  const calls = [];
  const admin = {
    auth: {
      admin: {
        listUsers: async ({ page, perPage }) => {
          calls.push(page);
          return { data: { users: (pages[page - 1] || []).slice(0, perPage) }, error: null };
        },
      },
    },
  };
  const found = await findAuthUserByEmail(admin, "owner@example.com", 2);
  assert.equal(found?.id, "target");
  assert.deepEqual(calls, [1, 2]);
  assert.equal(await findAuthUserByEmail(admin, "missing@example.com", 2), null);
});

import { portalOpen, currentMembership, closedReason, likeExact } from "../app/plan-helpers.ts";

test("portalOpen lets active members in without a membership row", () => {
  assert.equal(portalOpen({ status: "active", memberships: [] }), true);
  assert.equal(portalOpen({ status: "active" }), true);
  assert.equal(portalOpen({ status: "invited", memberships: [{ status: "pending" }] }), true);
});

test("portalOpen checks every membership, not just the first", () => {
  assert.equal(portalOpen({ status: "active", memberships: [{ status: "cancelled" }, { status: "active" }] }), true);
  assert.equal(portalOpen({ status: "active", memberships: [{ status: "pending" }] }), true);
  assert.equal(portalOpen({ status: "active", memberships: [{ status: "paused" }, { status: "cancelled" }] }), false);
  assert.equal(portalOpen({ status: "paused", memberships: [{ status: "active" }] }), false);
});

test("currentMembership prefers the active one", () => {
  const m = currentMembership([{ status: "cancelled", started_on: "2026-12-01" }, { status: "active", started_on: "2025-01-01" }]);
  assert.equal(m.status, "active");
  assert.equal(currentMembership([]), undefined);
});

test("closedReason names the real cause", () => {
  assert.equal(closedReason({ status: "active", memberships: [{ status: "paused" }] }), "paused");
  assert.equal(closedReason({ status: "on_hold" }), "on hold");
});

test("likeExact escapes wildcards", () => {
  assert.equal(likeExact(" Jo_e%x@Mail.com "), "Jo\\_e\\%x@Mail.com");
});
