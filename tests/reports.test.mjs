import { test } from "node:test";
import assert from "node:assert/strict";
import { REPORTS, EMPTY_DATA, bucketsFor, cardFeeOf, rangeFor, refundOf, reportsFor, toCsv } from "../app/reports-math.ts";

const ctx = { todayKey: "2026-12-12", dayKey: (v) => (v ? String(v instanceof Date ? v.toISOString() : v).slice(0, 10) : ""), estimateValue: (e) => Number(e.chosen_total || 0) };
const run = (id, data, range = rangeFor("month", ctx.todayKey)) => REPORTS.find((r) => r.id === id).run({ ...EMPTY_DATA, ...data }, range, ctx);

test("this month compares with the same days of last month", () => {
  assert.deepEqual(rangeFor("month", "2026-12-12"), { start: "2026-12-01", end: "2026-12-12", prevStart: "2026-11-01", prevEnd: "2026-11-12" });
  assert.deepEqual(rangeFor("month", "2026-03-31"), { start: "2026-03-01", end: "2026-03-31", prevStart: "2026-02-01", prevEnd: "2026-02-28" });
  assert.deepEqual(rangeFor("last_month", "2026-01-05"), { start: "2025-12-01", end: "2025-12-31", prevStart: "2025-11-01", prevEnd: "2025-11-30" });
  assert.deepEqual(rangeFor("ytd", "2026-12-12"), { start: "2026-01-01", end: "2026-12-12", prevStart: "2025-01-01", prevEnd: "2025-12-12" });
  assert.deepEqual(rangeFor("custom", "2026-12-12", { start: "2026-11-10", end: "2026-11-19" }), { start: "2026-11-10", end: "2026-11-19", prevStart: "2026-10-31", prevEnd: "2026-11-09" });
});

test("chart columns are days, then weeks, then months", () => {
  assert.equal(bucketsFor("2026-12-01", "2026-12-12").length, 12);
  assert.equal(bucketsFor("2026-09-01", "2026-11-30").length, 13);
  const months = bucketsFor("2026-01-01", "2026-12-12");
  assert.equal(months.length, 12);
  assert.equal(months.at(-1).end, "2026-12-12");
});

test("money collected counts cash and check and splits by method", () => {
  const payments = [
    { id: 1, status: "paid", amount: 100, method: "card", paid_at: "2026-12-02T15:00:00Z", member_id: "m1" },
    { id: 2, status: "paid", amount: 50, method: "cash", paid_at: "2026-12-03T15:00:00Z", member_id: "m1", invoice_id: "i1" },
    { id: 3, status: "paid", amount: 25, method: "check", paid_at: "2026-11-05T15:00:00Z", member_id: "m1" },
    { id: 4, status: "failed", amount: 999, paid_at: "2026-12-03T15:00:00Z" },
  ];
  const r = run("collected", { payments, members: [{ id: "m1", first_name: "Sam", last_name: "Lee" }] });
  assert.equal(r.stats[0].value, 150);
  assert.equal(r.stats[0].prev, 25);
  assert.equal(r.rows.length, 2);
  assert.deepEqual(r.rows[0]._open, { section: "Invoices", recordId: "i1" });
  const m = run("methods", { payments });
  assert.deepEqual(m.stats.map((s) => s.value), [100, 50, 0]);
});

test("card fees and refunds are read from the payment description", () => {
  assert.equal(cardFeeOf({ description: "Invoice #1002 · includes $11.40 card fee" }), 11.4);
  assert.equal(refundOf({ description: "Invoice #1 (refunded $1,050.00)", status: "paid", amount: 10 }), 1050);
  assert.equal(refundOf({ description: "Plan", status: "refunded", amount: 80 }), 80);
});

test("unpaid invoices group by how late they are", () => {
  const invoices = [
    { id: "a", status: "sent", total: 100, amount_paid: 0, due_date: "2026-12-20", member_id: "m1" },
    { id: "b", status: "viewed", total: 300, amount_paid: 100, due_date: "2026-11-01", member_id: "m1" },
    { id: "c", status: "paid", total: 50, amount_paid: 50, due_date: "2026-11-01" },
  ];
  const r = run("unpaid", { invoices });
  assert.equal(r.stats[0].value, 300);
  assert.equal(r.stats[1].value, 200);
  assert.deepEqual(r.chart.values, [100, 0, 200, 0, 0]);
});

test("new vs cancelled and churn", () => {
  const r = run("growth", {
    members: [{ id: "m1", status: "active" }, { id: "m2", status: "cancelled" }],
    agreements: [{ id: "a1", member_id: "m1", status: "accepted", accepted_at: "2026-12-04T10:00:00Z" }],
    history: [{ member_id: "m2", new_status: "cancelled", changed_at: "2026-12-06T10:00:00Z" }],
  });
  assert.deepEqual(r.stats.map((s) => s.value), [1, 1, 0, 0.5]);
});

test("leads by source falls back to the quote form", () => {
  const r = run("lead_sources", { leads: [
    { id: 1, origin: "form", status: "won", created_at: "2026-12-02T00:00:00Z" },
    { id: 2, lead_source: "Facebook", status: "new", created_at: "2026-12-03T00:00:00Z" },
    { id: 3, lead_source: "Facebook", status: "lost", created_at: "2026-12-04T00:00:00Z" },
  ] });
  assert.deepEqual(r.rows.map((x) => [x.source, x.leads, x.won]), [["Facebook", 2, 0], ["Quote form", 1, 1]]);
});

test("plan reports are hidden from one-time-only companies and the other way round", () => {
  const ids = (f) => reportsFor(f).map((r) => r.id);
  assert.ok(!ids({ plans: false, oneTime: true }).includes("mrr"));
  assert.ok(!ids({ plans: true, oneTime: false }).includes("unpaid"));
  assert.ok(ids({ plans: true, oneTime: true }).includes("collected"));
});

test("every report runs on empty data", () => {
  for (const r of REPORTS) if (r.run) {
    const out = r.run(EMPTY_DATA, rangeFor("ytd", ctx.todayKey), ctx);
    assert.ok(Array.isArray(out.rows), r.id);
  }
});

test("CSV quotes commas and blocks spreadsheet formulas", () => {
  const csv = toCsv([{ key: "a", label: "Name" }, { key: "b", label: "Amount", fmt: "money" }], [{ a: 'Lee, "Sam"', b: 5 }, { a: "=HYPERLINK()", b: 1.5 }]);
  assert.equal(csv, 'Name,Amount\r\n"Lee, ""Sam""",5.00\r\n\'=HYPERLINK(),1.50');
});
