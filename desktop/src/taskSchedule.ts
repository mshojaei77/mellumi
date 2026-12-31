export type TaskSchedule =
  | { kind: "once"; at: string }
  | { kind: "interval"; anchor: string; interval_seconds: number; until?: string }
  | { kind: "daily"; at: string; timezone: string; until?: string }
  | { kind: "weekly"; at: string; weekday: number; timezone: string; until?: string };

export type TaskScheduleDraft =
  | { kind: "once"; atLocal: string }
  | { kind: "interval"; intervalMinutes: string; untilLocal?: string }
  | { kind: "daily"; at: string; timezone: string; untilLocal?: string }
  | {
      kind: "weekly";
      at: string;
      weekday: number;
      timezone: string;
      untilLocal?: string;
    };

function futureLocalTime(value: string, field: string, now: Date): Date {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);
  if (!match) {
    throw new Error(`${field} must be a valid local date and time.`);
  }
  const [, yearText, monthText, dayText, hourText, minuteText] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const hour = Number(hourText);
  const minute = Number(minuteText);
  const parsed = new Date(year, month - 1, day, hour, minute);
  if (
    parsed.getFullYear() !== year ||
    parsed.getMonth() !== month - 1 ||
    parsed.getDate() !== day ||
    parsed.getHours() !== hour ||
    parsed.getMinutes() !== minute
  ) {
    throw new Error(`${field} must be a valid local date and time.`);
  }
  if (parsed.getTime() <= now.getTime()) {
    throw new Error(`${field} must be a future time.`);
  }
  return parsed;
}

function localClock(value: string): string {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value);
  if (!match) throw new Error("Choose a valid local time.");
  return `${match[1]}:${match[2]}`;
}

function recurrenceEnd(value: string | undefined, now: Date): string | undefined {
  if (!value?.trim()) return undefined;
  return futureLocalTime(value, "The recurrence end", now).toISOString();
}

export function localDateTimeValue(date: Date): string {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}

export function buildTaskSchedule(
  draft: TaskScheduleDraft,
  now: Date = new Date(),
): TaskSchedule {
  if (draft.kind === "once") {
    return {
      kind: "once",
      at: futureLocalTime(draft.atLocal, "The scheduled run", now).toISOString(),
    };
  }

  if (draft.kind === "interval") {
    const intervalMinutes = Number(draft.intervalMinutes);
    if (!Number.isInteger(intervalMinutes) || intervalMinutes < 1 || intervalMinutes > 525_600) {
      throw new Error("The interval must be between 1 and 525600 minutes.");
    }
    const anchor = new Date(now.getTime() + 2_000);
    const until = recurrenceEnd(draft.untilLocal, now);
    if (until && Date.parse(until) <= anchor.getTime()) {
      throw new Error("The recurrence end must be after the first scheduled run.");
    }
    return {
      kind: "interval",
      anchor: anchor.toISOString(),
      interval_seconds: intervalMinutes * 60,
      ...(until ? { until } : {}),
    };
  }

  const at = localClock(draft.at);
  if (!draft.timezone.trim()) throw new Error("Choose a time zone for this schedule.");
  const until = recurrenceEnd(draft.untilLocal, now);

  if (draft.kind === "daily") {
    return {
      kind: "daily",
      at,
      timezone: draft.timezone,
      ...(until ? { until } : {}),
    };
  }

  if (!Number.isInteger(draft.weekday) || draft.weekday < 0 || draft.weekday > 6) {
    throw new Error("Choose a weekday from Monday through Sunday.");
  }
  return {
    kind: "weekly",
    at,
    weekday: draft.weekday,
    timezone: draft.timezone,
    ...(until ? { until } : {}),
  };
}
