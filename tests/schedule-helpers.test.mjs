import { test } from "node:test";
import assert from "node:assert/strict";
import {
  addDays,
  dayKeyOf,
  isMissed,
  moveToDay,
  quickPicks,
  statusAfterMove,
  timeOf,
  weekdayOf,
  zonedIso,
} from "../app/schedule-helpers.ts";

test("day keys and times are Eastern, in winter and summer", () => {
  assert.equal(dayKeyOf("2026-12-10T03:30:00Z"), "2026-12-09");
  assert.equal(timeOf("2026-12-10T14:00:00Z"), "09:00");
  assert.equal(timeOf("2026-07-10T13:00:00Z"), "09:00");
  assert.equal(zonedIso("2026-12-10", "09:00"), "2026-12-10T14:00:00.000Z");
  assert.equal(zonedIso("2026-07-10", "09:00"), "2026-07-10T13:00:00.000Z");
});

test("addDays crosses months and DST without drifting", () => {
  assert.equal(addDays("2026-10-31", 1), "2026-11-01");
  assert.equal(addDays("2026-11-01", 7), "2026-11-08");
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(weekdayOf("2026-12-09"), 3);
});

test("moving to another day keeps the arrival time and window length", () => {
  const moved = moveToDay("2026-12-02T15:30:00Z", "2026-12-02T17:30:00Z", "2026-12-10");
  assert.equal(moved.scheduled_start, "2026-12-10T15:30:00.000Z");
  assert.equal(moved.scheduled_end, "2026-12-10T17:30:00.000Z");
  // Across the DST change the local time stays 10:30 AM.
  const summer = moveToDay("2026-10-30T14:30:00Z", null, "2026-11-03");
  assert.equal(summer.scheduled_start, "2026-11-03T15:30:00.000Z");
  assert.equal(summer.scheduled_end, null);
  const undated = moveToDay(null, null, "2026-12-10");
  assert.equal(undated.scheduled_start, "2026-12-10T14:00:00.000Z");
  assert.equal(undated.scheduled_end, "2026-12-10T16:00:00.000Z");
});

test("missed means a past day and not finished", () => {
  assert.equal(isMissed({ scheduled_start: "2026-12-01T15:00:00Z", status: "scheduled" }, "2026-12-09"), true);
  assert.equal(isMissed({ scheduled_start: "2026-12-01T15:00:00Z", status: "completed" }, "2026-12-09"), false);
  assert.equal(isMissed({ scheduled_start: "2026-12-09T15:00:00Z", status: "scheduled" }, "2026-12-09"), false);
  assert.equal(isMissed({ scheduled_start: null, status: "unscheduled" }, "2026-12-09"), false);
});

test("a moved job goes back to scheduled unless it is finished", () => {
  assert.equal(statusAfterMove("visit", "confirmed"), "scheduled");
  assert.equal(statusAfterMove("visit", "on_the_way"), "scheduled");
  assert.equal(statusAfterMove("visit", "unscheduled"), "scheduled");
  assert.equal(statusAfterMove("visit", "completed"), "completed");
  assert.equal(statusAfterMove("touchup", "approved"), "scheduled");
  assert.equal(statusAfterMove("touchup", "paid_service_recommended"), "paid_service_recommended");
});

test("quick picks skip Sundays and the current day, and find the lightest day", () => {
  // 2026-12-12 is a Saturday, so "tomorrow" from it is Monday the 14th.
  const sat = quickPicks({ today: "2026-12-12" });
  assert.equal(sat[0].day, "2026-12-14");
  assert.notEqual(sat[0].label, "Tomorrow");
  const counts = { "2026-12-10": 4, "2026-12-11": 3, "2026-12-12": 2, "2026-12-14": 0 };
  const picks = quickPicks({ today: "2026-12-09", current: "2026-12-02", counts });
  assert.equal(picks[0].label, "Tomorrow");
  assert.equal(picks[0].day, "2026-12-10");
  assert.equal(picks[0].hint, "4 jobs booked");
  const quiet = picks.find((p) => p.label.startsWith("Lightest"));
  assert.equal(quiet.day, "2026-12-14");
  assert.ok(picks.every((p) => weekdayOf(p.day) !== 0));
  assert.ok(picks.every((p) => p.day !== "2026-12-02"));
});
