import { test } from "node:test";
import assert from "node:assert/strict";
import { oneTimeStats, invoiceBalance } from "../app/one-time-stats.ts";

const dayOf = (iso) => String(iso).slice(0, 10);

test("one-time numbers for the dashboard", () => {
  const s = oneTimeStats(
    {
      estimates: [
        { status: "sent", options: [{ kind: "one_time", items: [{ unit_price: 300, quantity: 1 }] }] },
        { status: "approved", chosen_total: 500 },
        { status: "declined" },
        { status: "draft" },
      ],
      jobs: [
        { id: "a", status: "completed", completed_at: "2026-12-03T15:00:00Z", total: 400, invoices: [{ status: "paid" }] },
        { id: "b", status: "completed", completed_at: "2026-12-05T15:00:00Z", total: 200, invoices: [] },
        { id: "c", status: "completed", completed_at: "2026-11-20T15:00:00Z", total: 999 },
        { id: "d", status: "scheduled", scheduled_start: "2026-12-10T14:00:00Z" },
        { id: "e", status: "scheduled", scheduled_start: "2026-12-08T14:00:00Z" },
        { id: "f", status: "unscheduled" },
      ],
      invoices: [
        { status: "paid", total: 400, amount_paid: 400, paid_at: "2026-12-04T12:00:00Z" },
        { status: "paid", total: 50, amount_paid: 50, paid_at: "2026-11-04T12:00:00Z" },
        { status: "sent", total: 200, amount_paid: 50, due_date: "2026-12-01" },
        { status: "viewed", total: 100, amount_paid: 0, due_date: "2026-12-20" },
        { status: "draft", total: 80 },
        { status: "void", total: 70 },
      ],
    },
    "2026-12-10",
    dayOf,
  );
  assert.equal(s.openEstimates.length, 1);
  assert.equal(s.openEstimateValue, 300);
  assert.equal(s.closeRate, 50);
  assert.equal(s.unpaidTotal, 250);
  assert.equal(s.overdue.length, 1);
  assert.equal(s.revenueMonth, 400);
  assert.equal(s.jobsDoneMonth.length, 2);
  assert.equal(s.averageTicket, 300);
  assert.deepEqual(s.jobsToday.map((j) => j.id), ["d"]);
  assert.deepEqual(s.missedJobs.map((j) => j.id), ["e"]);
  assert.deepEqual(s.unscheduledJobs.map((j) => j.id), ["f"]);
  assert.deepEqual(s.toInvoice.map((j) => j.id), ["b", "c"]);
});

test("drafts, paid and void invoices owe nothing", () => {
  assert.equal(invoiceBalance({ status: "draft", total: 10 }), 0);
  assert.equal(invoiceBalance({ status: "void", total: 10 }), 0);
  assert.equal(invoiceBalance({ status: "sent", total: 10, amount_paid: 4 }), 6);
});
