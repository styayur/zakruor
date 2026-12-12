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

export interface ParsedTime {
  ok: boolean;
  time?: CalendarTime;
  error?: string;
}

export function daysInMonth(year: number, month: number): number {
  if (month === 2) return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28;
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
}

export function parseUtcOffset(value: string): number | undefined {
  const match = /^([+-])(\d{2})(\d{2})(\d{2})?$/.exec(value);
  if (!match) return undefined;
  const hour = Number(match[2]), minute = Number(match[3]), second = Number(match[4] ?? 0);
  if (hour > 23 || minute > 59 || second > 59) return undefined;
  const seconds = hour * 3600 + minute * 60 + second;
  if (match[1] === "-" && seconds === 0) return undefined;
  return match[1] === "-" ? -seconds : seconds;
}

export function parseTime(value: string, tzid?: string): ParsedTime {
  const match = /^(\d{4})(\d{2})(\d{2})(?:[Tt](\d{2})(\d{2})(\d{2})([Zz]|[+-]\d{4})?)?$/.exec(value);
  if (!match) return { ok: false, error: "Expected a basic DATE or DATE-TIME including seconds." };
  const year = Number(match[1]), month = Number(match[2]), day = Number(match[3]);
  if (year === 0 || month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) {
    return { ok: false, error: "Invalid calendar date." };
  }
  const hour = Number(match[4] ?? 0), minute = Number(match[5] ?? 0), second = Number(match[6] ?? 0);
  if (hour > 23 || minute > 59 || second > 60) return { ok: false, error: "Invalid time of day." };
  const suffix = match[7]?.toUpperCase();
  if (suffix === "Z" && second === 60 && (hour !== 23 || minute !== 59 || day !== daysInMonth(year, month))) {
    return { ok: false, error: "A UTC leap second can occur only at the end of a month." };
  }
  if (tzid !== undefined && (!match[4] || suffix || !tzid.trim() || /[\u0000-\u001f\u007f]/.test(tzid))) {
    return { ok: false, error: "TZID must identify a zone and only applies to local DATE-TIME values." };
  }
  const fields = { raw: value, year, month, day, hour, minute, second };
  if (!match[4]) return { ok: true, time: { kind: "date", ...fields } };
  if (suffix === "Z") return { ok: true, time: { kind: "utc", ...fields } };
  if (suffix) {
    const offset = parseUtcOffset(suffix);
    if (offset === undefined) return { ok: false, error: "Invalid numeric UTC offset." };
    return { ok: true, time: { kind: "offset", ...fields, offsetMinutes: offset / 60 } };
  }
  if (tzid) return { ok: true, time: { kind: "zoned", ...fields, tzid } };
  return { ok: true, time: { kind: "floating", ...fields } };
}

export function pad(value: number, length = 2): string {
  return String(value).padStart(length, "0");
}

export function formatTime(time: Omit<CalendarTime, "raw">): string {
  const date = pad(time.year, 4) + pad(time.month) + pad(time.day);
  if (time.kind === "date") return date;
  const stamp = date + "T" + pad(time.hour) + pad(time.minute) + pad(time.second);
  if (time.kind === "utc") return stamp + "Z";
  if (time.kind === "offset" && time.offsetMinutes !== undefined) {
    const minutes = Math.abs(time.offsetMinutes);
    return stamp + (time.offsetMinutes < 0 ? "-" : "+") + pad(Math.floor(minutes / 60)) + pad(minutes % 60);
  }
  return stamp;
}

export function wallKey(time: CalendarTime): string {
  return formatTime({ ...time, kind: time.kind === "date" ? "date" : "floating" });
}

export function utcInstantKey(time: CalendarTime): string | null {
  if (time.kind === "utc") return formatTime(time);
  if (time.kind !== "offset" || time.offsetMinutes === undefined) return null;
  const instant = addSeconds(time, -time.offsetMinutes * 60);
  if (!inCalendarRange(instant)) return null;
  return formatTime({ ...instant, kind: "utc", second: time.second });
}

export function inCalendarRange(time: CalendarTime): boolean {
  return time.year >= 1 && time.year <= 9999;
}

export function dayNumber(time: Pick<CalendarTime, "year" | "month" | "day">): number {
  const date = new Date(0);
  date.setUTCFullYear(time.year, time.month - 1, time.day);
  return date.getTime() / 86400000;
}

export function fromDayNumber(value: number): { year: number; month: number; day: number } {
  const date = new Date(value * 86400000);
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() };
}

export function yearDay(time: Pick<CalendarTime, "year" | "month" | "day">): number {
  let day = time.day;
  for (let month = 1; month < time.month; month++) day += daysInMonth(time.year, month);
  return day;
}

export function daysInYear(year: number): number {
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 366 : 365;
}

// UTC setters give calendar arithmetic independent of the host zone. Date.UTC maps 0001..0099 to 1901..1999.
function civilDate(time: CalendarTime, days = 0): Date {
  const date = new Date(0);
  date.setUTCFullYear(time.year, time.month - 1, time.day + days);
  return date;
}

export function civilSeconds(time: CalendarTime): number {
  return civilDate(time).getTime() / 1000 + time.hour * 3600 + time.minute * 60 + Math.min(59, time.second);
}

function withDate(time: CalendarTime, date: Date): CalendarTime {
  return { ...time, raw: "", year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() };
}

export function addDays(time: CalendarTime, days: number): CalendarTime {
  return withDate(time, civilDate(time, days));
}

export function addSeconds(time: CalendarTime, seconds: number): CalendarTime {
  const date = new Date((civilSeconds(time) + seconds) * 1000);
  return { ...withDate(time, date), hour: date.getUTCHours(), minute: date.getUTCMinutes(), second: date.getUTCSeconds() };
}

export type ParsedDuration =
  | { ok: true; nominalDays: number; exactSeconds: number; seconds: number; error?: undefined }
  | { ok: false; error: string; seconds?: undefined };

export function parseDuration(value: string): ParsedDuration {
  const match = /^([+-])?P(?:(\d+)W|(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?)$/i.exec(value);
  if (!match || !match.slice(2).some(Boolean) || /T$/i.test(value) || (match[4] && match[6] && !match[5])) {
    return { ok: false, error: "Invalid DURATION grammar." };
  }
  const sign = match[1] === "-" ? -1 : 1;
  const nominalDays = sign * (Number(match[2] ?? 0) * 7 + Number(match[3] ?? 0));
  const exactSeconds = sign * (Number(match[4] ?? 0) * 3600 + Number(match[5] ?? 0) * 60 + Number(match[6] ?? 0));
  // The scalar is a civil-day projection for existing callers, never elapsed zoned time.
  const seconds = nominalDays * 86400 + exactSeconds;
  if (!Number.isSafeInteger(seconds)) return { ok: false, error: "DURATION exceeds safe integer precision." };
  return { ok: true, seconds, nominalDays, exactSeconds };
}

export function formatDuration(seconds: number): string {
  const sign = seconds < 0 ? "-" : "";
  let remaining = Math.abs(seconds);
  const days = Math.floor(remaining / 86400);
  remaining -= days * 86400;
  const hours = Math.floor(remaining / 3600);
  remaining -= hours * 3600;
  const minutes = Math.floor(remaining / 60);
  const secs = remaining - minutes * 60;
  let result = sign + "P";
  if (days > 0) result += days + "D";
  if (hours > 0 || minutes > 0 || secs > 0) {
    result += "T";
    if (hours > 0) result += hours + "H";
    if (minutes > 0 || hours > 0 && secs > 0) result += minutes + "M";
    if (secs > 0) result += secs + "S";
  }
  if (result === sign + "P") result += "T0S";
  return result;
}

export function weekday(time: CalendarTime): number {
  return civilDate(time).getUTCDay();
}
