export type TimeKind = "date" | "floating" | "zoned" | "utc" | "offset" | "unknown";

export interface CalendarTime {
  kind: TimeKind;
  raw: string;
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  tzid?: string;
  offsetMinutes?: number;
}

const DATE_RE = /^(\d{4})(\d{2})(\d{2})$/;
const DATE_TIME_RE = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})?(Z)?$/;
const OFFSET_RE = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})?([+-])(\d{2})(\d{2})$/;

export interface ParsedTime {
  ok: boolean;
  time?: CalendarTime;
  error?: string;
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function parseTime(value: string, tzid?: string): ParsedTime {
  const date = DATE_RE.exec(value);
  if (date) {
    const year = Number(date[1]);
    const month = Number(date[2]);
    const day = Number(date[3]);
    if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) {
      return { ok: false, error: `Invalid calendar date "${value}".` };
    }
    if (tzid) {
      return { ok: false, error: `DATE value "${value}" must not carry a TZID parameter.` };
    }
    return {
      ok: true,
      time: { kind: "date", raw: value, year, month, day, hour: 0, minute: 0, second: 0 },
    };
  }

  const offset = OFFSET_RE.exec(value);
  if (offset) {
    const year = Number(offset[1]);
    const month = Number(offset[2]);
    const day = Number(offset[3]);
    const hour = Number(offset[4]);
    const minute = Number(offset[5]);
    const second = Number(offset[6] ?? "0");
    if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) {
      return { ok: false, error: `Invalid calendar date "${value}".` };
    }
    if (hour > 23 || minute > 59 || second > 60) {
      return { ok: false, error: `Invalid time of day "${value}".` };
    }
    const sign = offset[7] === "-" ? -1 : 1;
    const offsetMinutes = sign * (Number(offset[8]) * 60 + Number(offset[9]));
    return {
      ok: true,
      time: { kind: "offset", raw: value, year, month, day, hour, minute, second, offsetMinutes },
    };
  }

  const dateTime = DATE_TIME_RE.exec(value);
  if (!dateTime) {
    return { ok: false, error: `Unrecognized DATE or DATE-TIME value "${value}".` };
  }
  const year = Number(dateTime[1]);
  const month = Number(dateTime[2]);
  const day = Number(dateTime[3]);
  const hour = Number(dateTime[4]);
  const minute = Number(dateTime[5]);
  const second = Number(dateTime[6] ?? "0");
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) {
    return { ok: false, error: `Invalid calendar date "${value}".` };
  }
  if (hour > 23 || minute > 59 || second > 60) {
    return { ok: false, error: `Invalid time of day "${value}".` };
  }
  if (dateTime[7] === "Z") {
    if (tzid) {
      return { ok: false, error: `UTC value "${value}" must not carry a TZID parameter.` };
    }
    return {
      ok: true,
      time: { kind: "utc", raw: value, year, month, day, hour, minute, second },
    };
  }
  if (tzid) {
    return {
      ok: true,
      time: { kind: "zoned", raw: value, year, month, day, hour, minute, second, tzid },
    };
  }
  return {
    ok: true,
    time: { kind: "floating", raw: value, year, month, day, hour, minute, second },
  };
}

export function pad(value: number, length = 2): string {
  return String(value).padStart(length, "0");
}

export function formatTime(time: Pick<CalendarTime, "kind" | "year" | "month" | "day" | "hour" | "minute" | "second" | "tzid" | "offsetMinutes">): string {
  const datePart = `${pad(time.year, 4)}${pad(time.month)}${pad(time.day)}`;
  if (time.kind === "date") return datePart;
  let result = `${datePart}T${pad(time.hour)}${pad(time.minute)}${pad(time.second)}`;
  if (time.kind === "utc") result += "Z";
  return result;
}

export function wallKey(time: CalendarTime): string {
  return formatTime({ ...time, kind: time.kind === "date" ? "date" : "floating" });
}

export function utcInstantKey(time: CalendarTime): string | null {
  if (time.kind === "utc") return formatTime(time);
  if (time.kind === "offset") {
    const instant = toUtcParts(time);
    return `${pad(instant.year, 4)}${pad(instant.month)}${pad(instant.day)}T${pad(instant.hour)}${pad(instant.minute)}${pad(instant.second)}Z`;
  }
  return null;
}

function toUtcParts(time: CalendarTime): { year: number; month: number; day: number; hour: number; minute: number; second: number } {
  const ms = Date.UTC(time.year, time.month - 1, time.day, time.hour, time.minute, time.second) - (time.offsetMinutes ?? 0) * 60_000;
  const date = new Date(ms);
  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate(),
    hour: date.getUTCHours(),
    minute: date.getUTCMinutes(),
    second: date.getUTCSeconds(),
  };
}

export function civilSeconds(time: CalendarTime): number {
  return Date.UTC(time.year, time.month - 1, time.day, time.hour, time.minute, time.second) / 1000;
}

export function addDays(time: CalendarTime, days: number): CalendarTime {
  const ms = Date.UTC(time.year, time.month - 1, time.day + days, 0, 0, 0);
  const date = new Date(ms);
  return {
    ...time,
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate(),
    raw: "",
  };
}

export function addSeconds(time: CalendarTime, seconds: number): CalendarTime {
  const ms = Date.UTC(time.year, time.month - 1, time.day, time.hour, time.minute, time.second) + seconds * 1000;
  const date = new Date(ms);
  return {
    ...time,
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate(),
    hour: date.getUTCHours(),
    minute: date.getUTCMinutes(),
    second: date.getUTCSeconds(),
    raw: "",
  };
}

export interface ParsedDuration {
  ok: boolean;
  seconds?: number;
  error?: string;
}

export function parseDuration(value: string): ParsedDuration {
  const match = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(value.trim());
  if (!match || value.trim() === "P" || value.trim() === "-P" || value.trim() === "+P" || /T$/.test(value.trim())) {
    return { ok: false, error: `Unrecognized DURATION value "${value}".` };
  }
  const sign = match[1] === "-" ? -1 : 1;
  const seconds =
    (Number(match[2] ?? "0") * 7 * 86_400 + Number(match[3] ?? "0") * 86_400 + Number(match[4] ?? "0") * 3_600 + Number(match[5] ?? "0") * 60 + Number(match[6] ?? "0")) * sign;
  return { ok: true, seconds };
}

export function formatDuration(seconds: number): string {
  const sign = seconds < 0 ? "-" : "";
  let remaining = Math.abs(seconds);
  const days = Math.floor(remaining / 86_400);
  remaining -= days * 86_400;
  const hours = Math.floor(remaining / 3_600);
  remaining -= hours * 3_600;
  const minutes = Math.floor(remaining / 60);
  const secs = remaining - minutes * 60;
  let result = `${sign}P`;
  if (days > 0) result += `${days}D`;
  if (hours > 0 || minutes > 0 || secs > 0) {
    result += "T";
    if (hours > 0) result += `${hours}H`;
    if (minutes > 0) result += `${minutes}M`;
    if (secs > 0) result += `${secs}S`;
  }
  if (result === `${sign}P`) result += "T0S";
  return result;
}

export function weekday(time: CalendarTime): number {
  return new Date(Date.UTC(time.year, time.month - 1, time.day)).getUTCDay();
}
