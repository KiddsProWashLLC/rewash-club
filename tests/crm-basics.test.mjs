// CRM basics: list sorting and CSV export, global search terms, task due
// dates, duplicate matching for Merge, and the activity timeline.
import { test } from "node:test";
import assert from "node:assert/strict";
import { sortRows, toCsvText } from "../app/list-math.ts";
import { cleanTerm, digitsPattern } from "../app/search-math.ts";
import { dueBucket, dueLabel } from "../app/task-math.ts";
import { sameness, suggestKeep } from "../app/people-math.ts";
import { buildActivity, dayHeading } from "../app/activity-math.ts";

test("sortRows sorts both ways, keeps blanks last and leaves order alone with no sort", () => {
  const rows = [{ n: "bob", v: 3 }, { n: "Al", v: null }, { n: "cy", v: 10 }, { n: "al", v: 2 }];
  const get = { name: (r) => r.n, v: (r) => r.v };
  assert.deepEqual(sortRows(rows, null, get), rows);
  assert.deepEqual(sortRows(rows, { key: "v", dir: "asc" }, get).map((r) => r.v), [2, 3, 10, null]);
  assert.deepEqual(sortRows(rows, { key: "v", dir: "desc" }, get).map((r) => r.v), [10, 3, 2, null]);
  // Case-insensitive, stable for ties ("Al" was before "al").
  assert.deepEqual(sortRows(rows, { key: "name", dir: "asc" }, get).map((r) => r.n), ["Al", "al", "bob", "cy"]);
  // Numbers inside text sort like numbers.
  assert.deepEqual(sortRows([{ n: "#10" }, { n: "#9" }], { key: "name", dir: "asc" }, get).map((r) => r.n), ["#9", "#10"]);
  // Unknown key: unchanged.
  assert.deepEqual(sortRows(rows, { key: "nope", dir: "asc" }, get), rows);
});

test("CSV export quotes commas and quotes, joins lists, and defuses spreadsheet formulas", () => {
  const csv = toCsvText(
    [
      ["Name", (r) => r.name],
      ["Tags", (r) => r.tags],
      ["Note", (r) => r.note],
    ],
    [{ name: 'Lee, "Sam"', tags: ["vip", "roof"], note: "=HYPERLINK(\"x\")" }, { name: "Ann", tags: [], note: null }],
  );
  const lines = csv.split("\r\n");
  assert.equal(lines[0], "Name,Tags,Note");
  assert.equal(lines[1], '"Lee, ""Sam""",vip; roof,"\'=HYPERLINK(""x"")"');
  assert.equal(lines[2], "Ann,,");
});

test("search terms are safe for the database filter and phone digits match any format", () => {
  assert.equal(cleanTerm("  Lee, (Sam)* "), "Lee Sam");
  assert.equal(cleanTerm("a%b_c"), "a b c");
  assert.equal(digitsPattern("919-555"), "%9%1%9%5%5%5%");
  assert.equal(digitsPattern("sam"), "");
  assert.equal(digitsPattern("12"), "");
});

test("task due buckets and labels", () => {
  const today = "2026-12-12";
  assert.equal(dueBucket(null, today), "none");
  assert.equal(dueBucket("2026-12-11", today), "overdue");
  assert.equal(dueBucket("2026-12-12", today), "today");
  assert.equal(dueBucket("2026-12-13", today), "tomorrow");
  assert.equal(dueBucket("2026-12-19", today), "week");
  assert.equal(dueBucket("2026-12-20", today), "later");
  assert.equal(dueLabel({ due_on: "2026-12-12", due_time: "14:30:00" }, today), "Today at 2:30 PM");
  assert.equal(dueLabel({ due_on: "2026-12-13" }, today), "Tomorrow");
  assert.match(dueLabel({ due_on: "2026-12-01" }, today), /^Overdue · /);
  assert.equal(dueLabel({}, today), "No due date");
});

test("merge suggestions: same email or phone is a strong match; plan member with a login is kept", () => {
  const a = { id: "a", first_name: "Sam", last_name: "Lee", email: "SAM@x.com", phone: "(919) 555-0142", customer_type: "one_time", created_at: "2026-01-01" };
  const b = { id: "b", first_name: "Samuel", last_name: "Lee", email: "sam@x.com", phone: "+1 919 555 0142", customer_type: "member", auth_user_id: "u1", created_at: "2026-06-01" };
  const c = { id: "c", first_name: "Pat", last_name: "Kim", email: "pat@x.com" };
  assert.ok(sameness(a, b) >= 10);
  assert.equal(sameness(a, c), 0);
  assert.equal(suggestKeep(a, b)[0].id, "b");
  // Otherwise the older record is kept.
  assert.equal(suggestKeep({ ...a, id: "x", created_at: "2025-01-01" }, a)[0].id, "x");
});

test("activity timeline merges every source newest first with links", () => {
  const events = buildActivity(
    {
      notes: [{ id: "n1", body: "Gate code 1234", created_by_name: "Chase", created_at: "2026-12-01T10:00:00Z" }],
      estimates: [{ id: "e1", number: 1004, title: "Roof", created_at: "2026-12-02T10:00:00Z", sent_at: "2026-12-02T11:00:00Z", viewed_at: "2026-12-03T09:00:00Z", approved_at: "2026-12-04T09:00:00Z", chosen_total: 650, signer_name: "Sam Lee" }],
      payments: [{ id: "p1", amount: 650, status: "paid", paid_at: "2026-12-05T09:00:00Z", invoice_id: "i1" }],
      messages: [{ id: "m1", body: "On our way!", channel: "sms", direction: "outbound", message_type: "automated", created_at: "2026-12-05T08:00:00Z" }],
      tasks: [{ id: "t1", title: "Call back", created_at: "2026-12-01T09:00:00Z", done_at: "2026-12-06T09:00:00Z", done_by_name: "Chase" }],
      statuses: [{ id: "s1", old_status: "active", new_status: "cancelled", changed_at: "2026-12-07T09:00:00Z" }],
    },
    "m1",
  );
  assert.equal(events[0].title, "Status changed from active to cancelled");
  assert.equal(events[0].tone, "bad");
  const titles = events.map((e) => e.title);
  assert.ok(titles.includes("Estimate #1004 · Roof approved"));
  assert.ok(titles.includes("Payment received $650.00"));
  assert.ok(titles.includes("Text sent (automatic)"));
  assert.ok(titles.includes("Task done: Call back"));
  assert.equal(events.find((e) => e.id === "est:e1:a").open.recordId, "e1");
  assert.equal(events.find((e) => e.id === "pay:p1").open.section, "Invoices");
  // Newest first.
  const times = events.map((e) => e.at);
  assert.deepEqual(times, [...times].sort().reverse());
  assert.deepEqual(buildActivity({}), []);
});

test("day headings say Today and Yesterday", () => {
  const now = new Date("2026-12-12T15:00:00");
  assert.equal(dayHeading("2026-12-12T09:00:00", now), "Today");
  assert.equal(dayHeading("2026-12-11T09:00:00", now), "Yesterday");
  assert.match(dayHeading("2026-12-01T09:00:00", now), /Dec 1/);
});
