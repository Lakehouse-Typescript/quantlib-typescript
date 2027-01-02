import { DAY, parse } from "./civil-date.js";

export type CalendarName = "none" | "weekends" | "TARGET" | "US-Settlement";
export interface CustomCalendar {
  base?: CalendarName;
  holidays?: readonly string[];
  businessDays?: readonly string[];
}
export type Calendar = CalendarName | CustomCalendar;

// Gregorian computus. Holidays are offset from Easter Sunday at UTC midnight.
function easter(year: number): number {
  const cycle = year % 19;
  const century = Math.floor(year / 100);
  const y = year % 100;
  const correction = Math.floor((century - Math.floor((century + 8) / 25) + 1) / 3);
  const epact = (19 * cycle + century - Math.floor(century / 4) - correction + 15) % 30;
  const offset = (32 + 2 * (century % 4) + 2 * Math.floor(y / 4) - epact - (y % 4)) % 7;
  const adjust = Math.floor((cycle + 11 * epact + 22 * offset) / 451);
  const total = epact + offset - 7 * adjust + 114;
  return Date.UTC(year, Math.floor(total / 31) - 1, (total % 31) + 1);
}

function targetHoliday(date: Date): boolean {
  const y = date.getUTCFullYear();
  const md = (date.getUTCMonth() + 1) * 100 + date.getUTCDate();
  if (md === 101 || md === 1225) return true;
  if (md === 1231) return y === 1998 || y === 1999 || y === 2001;
  if (y < 2000) return false;
  if (md === 501 || md === 1226) return true;
  const daysFromEaster = (+date - easter(y)) / DAY;
  return daysFromEaster === -2 || daysFromEaster === 1;
}

function usSettlementHoliday(date: Date): boolean {
  const year = date.getUTCFullYear();
  const day = date.getUTCDate();
  const weekday = date.getUTCDay();
  const monday = weekday === 1;
  const friday = weekday === 5;
  const week = Math.ceil(day / 7);
  const observed = (d: number) => day === d || (friday && day === d - 1) || (monday && day === d + 1);
  switch (date.getUTCMonth() + 1) {
    case 1:
      return observed(1) || (year >= 1983 && monday && week === 3);
    case 2:
      return year >= 1971 ? monday && week === 3 : observed(22);
    case 5:
      return year >= 1971 ? monday && day >= 25 : observed(30);
    case 6:
      return year >= 2022 && observed(19);
    case 7:
      return observed(4);
    case 9:
      return monday && week === 1;
    case 10:
      return year >= 1971 && monday && (week === 2 || (year <= 1977 && week === 4));
    case 11:
      return (weekday === 4 && week === 4) || ((year < 1971 || year >= 1978) && observed(11));
    case 12:
      return observed(25) || (friday && day === 31);
    default:
      return false;
  }
}

export type Open = (date: Date) => boolean;

function weekdays(date: Date): boolean {
  return date.getUTCDay() !== 0 && date.getUTCDay() !== 6;
}

function builtIn(name: CalendarName): Open {
  switch (name) {
    case "none":
      return () => true;
    case "weekends":
      return weekdays;
    case "TARGET":
      return (date) => weekdays(date) && !targetHoliday(date);
    case "US-Settlement":
      return (date) => weekdays(date) && !usSettlementHoliday(date);
    default:
      throw new RangeError(`Unknown calendar: ${name}`);
  }
}

function dateSet(dates: readonly string[] = []): Set<number> {
  if (!Array.isArray(dates)) throw new TypeError("Calendar overrides must be arrays of dates");
  return new Set(dates.map((date) => +parse(date)));
}

export function calendarRule(calendar: Calendar): Open {
  if (typeof calendar === "string") return builtIn(calendar);
  if (!calendar || typeof calendar !== "object" || Array.isArray(calendar)) {
    throw new TypeError("Expected a calendar name or a custom calendar");
  }
  const base = builtIn(calendar.base ?? "weekends");
  const closed = dateSet(calendar.holidays);
  const open = dateSet(calendar.businessDays);
  for (const day of open) {
    if (closed.has(day)) throw new RangeError("A calendar date cannot be both open and closed");
  }
  return (date) => open.has(+date) || (!closed.has(+date) && base(date));
}

export function isBusinessDay(date: string, calendar: Calendar = "weekends"): boolean {
  return calendarRule(calendar)(parse(date));
}
