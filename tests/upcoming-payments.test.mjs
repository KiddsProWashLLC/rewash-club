import { test } from "node:test";
import assert from "node:assert/strict";
import {
  cardExpiresOn,
  expiringCards,
  openInvoices,
  pastDue,
  plansWithoutCard,
  sumAmount,
  upcomingCharges,
  whenLabel,
  within,
} from "../app/upcoming-payments-math.ts";

const today = "2026-12-11";
const darrell = {
  agreement_id: "a1",
  member_id: "m1",
  status: "active",
  recurring_amount: 280,
  billing_frequency: "monthly",
  next_payment_on: "2026-12-14",
  card_exp: "04/28",
  members: { first_name: "Darrell", last_name: "Wiley" },
};

test("Darrell's $280 payment shows in 3 days, then repeats monthly", () => {
  const charges = upcomingCharges([darrell], today, 60);
  assert.deepEqual(charges.map((c) => [c.date, c.amount, c.projected]), [
    ["2026-12-14", 280, false],
    ["2027-01-14", 280, true],
    ["2027-02-14", 280, true],
  ].filter(([d]) => d <= "2027-02-09"));
  assert.equal(whenLabel(today, charges[0].date), "in 3 days");
  assert.equal(sumAmount(within(charges, today, 7)), 280);
  assert.equal(sumAmount(within(charges, today, 40)), 560);
});

test("a stale next date rolls forward by the billing period, never backward", () => {
  const charges = upcomingCharges([{ ...darrell, next_payment_on: "2026-10-31", billing_frequency: "quarterly" }], today, 120);
  assert.deepEqual(charges.map((c) => c.date), ["2027-01-31"]);
  assert.equal(charges[0].projected, true);
});

test("canceled, paused, card-needed and $0 plans don't count as money coming in", () => {
  const rows = ["canceled", "paused", "card_needed", "activating"].map((status, i) => ({ ...darrell, agreement_id: `x${i}`, status }));
  rows.push({ ...darrell, agreement_id: "zero", recurring_amount: 0 });
  assert.equal(upcomingCharges(rows, today, 60).length, 0);
  // Past due still counts: Stripe keeps retrying and bills the next period.
  assert.equal(upcomingCharges([{ ...darrell, status: "past_due" }], today, 7).length, 1);
  assert.equal(pastDue([{ ...darrell, status: "past_due" }, darrell]).length, 1);
});

test("card expiry from Stripe's MM/YY", () => {
  assert.equal(cardExpiresOn("02/27"), "2027-02-28");
  assert.equal(cardExpiresOn("12/2026"), "2026-12-31");
  assert.equal(cardExpiresOn("bad"), null);
  const soon = { ...darrell, card_exp: "12/26" };
  assert.equal(expiringCards([soon, darrell], today, 45).length, 1);
  const charges = upcomingCharges([soon], today, 60);
  assert.equal(charges[0].cardExpired, false); // Dec 14 is before Dec 31
  assert.equal(charges[1].cardExpired, true); // Jan 14 is after
});

test("signed plans with no card", () => {
  const agreements = [
    { id: "a1", status: "accepted", recurring_amount: 280 },
    { id: "a2", status: "accepted", recurring_amount: 150 },
    { id: "a3", status: "accepted", recurring_amount: 99 },
    { id: "a4", status: "sent", recurring_amount: 99 },
    { id: "a5", status: "accepted", recurring_amount: 0 },
  ];
  const billing = [darrell, { agreement_id: "a2", status: "card_needed" }];
  assert.deepEqual(plansWithoutCard(agreements, billing).map((a) => a.id), ["a2", "a3"]);
});

test("open invoices: owed amount, overdue, undated last", () => {
  const rows = openInvoices(
    [
      { id: "i1", status: "sent", total: 500, amount_paid: 100, due_date: "2026-12-20" },
      { id: "i2", status: "viewed", total: 200, amount_paid: 0, due_date: "2026-12-01" },
      { id: "i3", status: "sent", total: 90, amount_paid: 0, due_date: null },
      { id: "i4", status: "paid", total: 90, amount_paid: 90 },
      { id: "i5", status: "draft", total: 90 },
    ],
    today,
  );
  assert.deepEqual(rows.map((r) => [r.row.id, r.owed, r.overdue]), [
    ["i2", 200, true],
    ["i1", 400, false],
    ["i3", 90, false],
  ]);
});
