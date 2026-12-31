import assert from "node:assert/strict";
import test from "node:test";
import { buildTaskSchedule } from "../src/taskSchedule.ts";

const now = new Date(2026, 11, 27, 10, 0, 0);

test("converts a local one-time schedule into a future UTC instant", () => {
  const schedule = buildTaskSchedule(
    { kind: "once", atLocal: "2026-12-27T11:30" },
    now,
  );

  assert.equal(schedule.kind, "once");
  assert.equal(schedule.at, new Date(2026, 11, 27, 11, 30).toISOString());
});

test("rejects one-time schedules in the past", () => {
  assert.throws(
    () => buildTaskSchedule({ kind: "once", atLocal: "2026-12-27T09:59" }, now),
    /future time/,
  );
});

test("rejects normalized-invalid dates and timezone-qualified local times", () => {
  assert.throws(
    () => buildTaskSchedule({ kind: "once", atLocal: "2026-02-31T11:30" }, now),
    /valid local date and time/,
  );
  assert.throws(
    () => buildTaskSchedule({ kind: "once", atLocal: "2026-12-27T11:30Z" }, now),
    /valid local date and time/,
  );
});

test("builds a bounded interval and rejects invalid intervals", () => {
  const schedule = buildTaskSchedule(
    { kind: "interval", intervalMinutes: "15", untilLocal: "2026-12-28T10:00" },
    now,
  );

  assert.equal(schedule.kind, "interval");
  assert.equal(schedule.interval_seconds, 900);
  assert.equal(schedule.anchor, new Date(now.getTime() + 2_000).toISOString());
  assert.equal(schedule.until, new Date(2026, 11, 28, 10, 0).toISOString());
  assert.throws(
    () => buildTaskSchedule({ kind: "interval", intervalMinutes: "0" }, now),
    /between 1 and 525600/,
  );
});

test("builds daily and weekly local-time schedules with explicit time zones", () => {
  const daily = buildTaskSchedule(
    { kind: "daily", at: "08:45", timezone: "America/Los_Angeles" },
    now,
  );
  const weekly = buildTaskSchedule(
    { kind: "weekly", at: "09:15", weekday: 0, timezone: "UTC" },
    now,
  );

  assert.deepEqual(daily, {
    kind: "daily",
    at: "08:45",
    timezone: "America/Los_Angeles",
  });
  assert.deepEqual(weekly, {
    kind: "weekly",
    at: "09:15",
    weekday: 0,
    timezone: "UTC",
  });
});

test("rejects malformed recurring times, weekdays, and recurrence ends", () => {
  assert.throws(
    () =>
      buildTaskSchedule(
        { kind: "daily", at: "25:90", timezone: "UTC" },
        now,
      ),
    /valid local time/,
  );
  assert.throws(
    () =>
      buildTaskSchedule(
        { kind: "weekly", at: "09:15", weekday: 7, timezone: "UTC" },
        now,
      ),
    /weekday/,
  );
  assert.throws(
    () =>
      buildTaskSchedule(
        { kind: "daily", at: "09:15", timezone: "UTC", untilLocal: "2026-12-27T09:00" },
        now,
      ),
    /future time/,
  );
});
