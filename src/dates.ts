import { DAY, MIN, MAX, format, parse } from "./civil-date.js";
import { calendarRule, type Calendar, type Open } from "./calendar.js";

export { isBusinessDay, type Calendar, type CalendarName, type CustomCalendar } from "./calendar.js";

/** Inputs and outputs are civil dates (YYYY-MM-DD), independent of the local time zone. */
export type DayCount = "ACT/365F" | "ACT/360" | "ACT/ACT-ISDA" | "30/360" | "30/360-US" | "30E/360";

export type BusinessDayConvention =
  | "unadjusted"
  | "following"
  | "modifiedFollowing"
  | "halfMonthModifiedFollowing"
  | "preceding"
  | "modifiedPreceding"
  | "nearest";

export interface ScheduleOptions {
  start: string;
  end: string;
  tenorMonths: number;
  direction?: "forward" | "backward";
  calendar?: Calendar;
  convention?: BusinessDayConvention;
  terminationConvention?: BusinessDayConvention;
  endOfMonth?: boolean;
  firstDate?: string;
  nextToLastDate?: string;
}

export function validateDate(date: string): string {
  parse(date);
  return date;
}

function checkInteger(n: number, field: string): void {
  if (!Number.isSafeInteger(n)) throw new RangeError(`${field} must be an integer`);
}

export function addDays(date: string, days: number): string {
  checkInteger(days, "days");
  return format(new Date(+parse(date) + days * DAY));
}

function monthEnd(date: Date, offset = 0): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + offset + 1, 0));
}

function shiftMonths(date: Date, months: number, forceEnd: boolean): Date {
  const result = monthEnd(date, months);
  if (!forceEnd) result.setUTCDate(Math.min(date.getUTCDate(), result.getUTCDate()));
  return result;
}

/** Clamp to the target month. With endOfMonth, preserve a calendar month-end anchor. */
export function addMonths(date: string, months: number, endOfMonth = false): string {
  checkInteger(months, "months");
  if (typeof endOfMonth !== "boolean") throw new TypeError("endOfMonth must be a boolean");
  const start = parse(date);
  return format(shiftMonths(start, months, endOfMonth && +start === +monthEnd(start)));
}

function monthDistance(start: Date, end: Date): number {
  return 12 * (end.getUTCFullYear() - start.getUTCFullYear()) + end.getUTCMonth() - start.getUTCMonth();
}

function isFebruaryEnd(date: Date): boolean {
  return date.getUTCMonth() === 1 && +date === +monthEnd(date);
}

/** 30/360 uses Bond Basis. The US variant applies the February rules first. */
export function dayCount(start: string, end: string, basis: DayCount = "ACT/365F"): number {
  const a = parse(start);
  const b = parse(end);
  let first = a.getUTCDate();
  let last = b.getUTCDate();
  switch (basis) {
    case "ACT/365F":
    case "ACT/360":
    case "ACT/ACT-ISDA":
      return (+b - +a) / DAY;
    case "30/360":
    case "30/360-US":
      if (basis === "30/360-US" && isFebruaryEnd(a)) {
        first = 30;
        if (isFebruaryEnd(b)) last = 30;
      }
      if (first >= 30) last = Math.min(last, 30);
      break;
    case "30E/360":
      last = Math.min(last, 30);
      break;
    default:
      throw new RangeError(`Unknown day count: ${basis}`);
  }
  return 30 * monthDistance(a, b) + last - Math.min(first, 30);
}

function fractionOfYear(date: Date): number {
  const y = date.getUTCFullYear();
  const jan1 = Date.UTC(y, 0, 1);
  return (+date - jan1) / (Date.UTC(y + 1, 0, 1) - jan1);
}

export function yearFraction(start: string, end: string, basis: DayCount = "ACT/365F"): number {
  if (basis !== "ACT/ACT-ISDA") return dayCount(start, end, basis) / (basis === "ACT/365F" ? 365 : 360);
  const a = parse(start);
  const b = parse(end);
  return b.getUTCFullYear() - a.getUTCFullYear() + (fractionOfYear(b) - fractionOfYear(a));
}

function roll(date: Date, convention: BusinessDayConvention, open: Open): Date {
  if (convention === "unadjusted") return date;
  if (convention === "nearest") {
    for (let i = 0; +date + i <= MAX || +date - i >= MIN; i += DAY) {
      if (+date + i <= MAX && open(new Date(+date + i))) return new Date(+date + i);
      if (+date - i >= MIN && open(new Date(+date - i))) return new Date(+date - i);
    }
    throw new RangeError("Calendar has no business days in the supported date range");
  }
  let step: number;
  switch (convention) {
    case "following":
    case "modifiedFollowing":
    case "halfMonthModifiedFollowing":
      step = DAY;
      break;
    case "preceding":
    case "modifiedPreceding":
      step = -DAY;
      break;
    default:
      throw new RangeError(`Unknown business day convention: ${convention}`);
  }
  const result = new Date(date);
  while (!open(result)) {
    result.setTime(+result + step);
    const monthChanged = result.getUTCMonth() !== date.getUTCMonth();
    if (convention === "modifiedPreceding" && monthChanged) return roll(date, "following", open);
    if ((convention === "modifiedFollowing" || convention === "halfMonthModifiedFollowing") && monthChanged) {
      return roll(date, "preceding", open);
    }
    if (convention === "halfMonthModifiedFollowing" && date.getUTCDate() <= 15 && result.getUTCDate() > 15) {
      return roll(date, "preceding", open);
    }
    if (+result < MIN || +result > MAX) throw new RangeError("Adjustment exceeds the supported date range");
  }
  return result;
}

export function adjust(
  date: string,
  convention: BusinessDayConvention = "following",
  calendar: Calendar = "weekends",
): string {
  return format(roll(parse(date), convention, calendarRule(calendar)));
}

/** With zero days, apply the convention. Other advances exclude the starting date. */
export function advanceBusinessDays(
  date: string,
  days: number,
  calendar: Calendar = "weekends",
  convention: BusinessDayConvention = "following",
): string {
  checkInteger(days, "days");
  if (days === 0) return adjust(date, convention, calendar);
  const open = calendarRule(calendar);
  const result = parse(date);
  const step = Math.sign(days) * DAY;
  for (let left = Math.abs(days); left > 0;) {
    result.setTime(+result + step);
    if (+result < MIN || +result > MAX) throw new RangeError("Advance exceeds the supported date range");
    if (open(result)) --left;
  }
  return format(result);
}

/** Default interval includes the start and excludes the end, in either direction. */
export function businessDaysBetween(
  start: string,
  end: string,
  calendar: Calendar = "weekends",
  includeFirst = true,
  includeLast = false,
): number {
  const open = calendarRule(calendar);
  const current = parse(start);
  const target = +parse(end);
  const direction = Math.sign(target - +current);
  if (!direction) return includeFirst && includeLast && open(current) ? 1 : 0;
  let count = 0;
  if (!includeFirst) current.setTime(+current + direction * DAY);
  for (; +current !== target; current.setTime(+current + direction * DAY)) {
    if (open(current)) count += direction;
  }
  if (includeLast && open(current)) count += direction;
  return count;
}

export function endOfMonth(date: string, calendar: Calendar = "none"): string {
  return format(roll(monthEnd(parse(date)), "preceding", calendarRule(calendar)));
}

/** A holiday after a month's last business day also satisfies the month-end rule. */
export function isEndOfMonth(date: string, calendar: Calendar = "none"): boolean {
  return date >= endOfMonth(date, calendar);
}

/** Generate anchored coupon boundaries, then apply business-day conventions. */
export function schedule(options: ScheduleOptions): string[] {
  const {
    start,
    end,
    tenorMonths,
    direction = "backward",
    calendar = "weekends",
    convention = "unadjusted",
    terminationConvention = convention,
    endOfMonth: eom = false,
    firstDate,
    nextToLastDate,
  } = options;
  const begin = parse(start);
  const finish = parse(end);
  if (begin >= finish) throw new RangeError("Schedule start must precede end");
  if (!Number.isSafeInteger(tenorMonths) || tenorMonths <= 0)
    throw new RangeError("tenorMonths must be a positive integer");
  if (direction !== "forward" && direction !== "backward") throw new RangeError("Unknown schedule direction");
  if (typeof eom !== "boolean") throw new TypeError("endOfMonth must be a boolean");
  const left = firstDate === undefined ? begin : parse(firstDate);
  const right = nextToLastDate === undefined ? finish : parse(nextToLastDate);
  if (
    (firstDate !== undefined && left <= begin) ||
    (nextToLastDate !== undefined && right >= finish) ||
    left >= right
  ) {
    throw new RangeError("Stub dates must be ordered strictly inside the schedule");
  }
  const open = calendarRule(calendar);
  const forward = direction === "forward";
  const anchor = forward ? left : right;
  const calendarEnd = eom && +anchor === +monthEnd(anchor);
  const businessEnd = eom && anchor >= roll(monthEnd(anchor), "preceding", open);
  const interior: Date[] = [];
  const span = monthDistance(left, right);
  for (let m = tenorMonths; m <= span; m += tenorMonths) {
    // Always use the original anchor so a short February cannot move later coupons.
    const date = shiftMonths(anchor, forward ? m : -m, calendarEnd);
    if (date > left && date < right) interior.push(date);
  }
  if (!forward) {
    interior.reverse();
  }
  const adjustCoupon = (date: Date) => format(roll(date, convention, open));
  const startDate = adjustCoupon(begin);
  const endDate = format(roll(finish, terminationConvention, open));
  if (startDate >= endDate) {
    throw new RangeError("Schedule collapses after date adjustment");
  }
  const result = [startDate];
  function appendCoupon(value: string) {
    if (value > result[result.length - 1]! && value < endDate) {
      result.push(value);
    }
  }

  // Reserve the adjusted stubs before rolling regular coupons to month-end.
  if (firstDate !== undefined) {
    appendCoupon(adjustCoupon(left));
  }
  const regularEnd = nextToLastDate === undefined ? endDate : adjustCoupon(right);
  for (const [index, date] of interior.entries()) {
    // Check for duplicates at the outer endpoints before the month-end shift.
    if (
      forward &&
      nextToLastDate === undefined &&
      index === interior.length - 1 &&
      format(roll(date, terminationConvention, open)) === endDate
    ) {
      continue;
    }
    if (!forward && firstDate === undefined && index === 0 && adjustCoupon(date) === startDate) {
      continue;
    }
    const value = adjustCoupon(businessEnd ? monthEnd(date) : date);
    if (value < regularEnd) {
      appendCoupon(value);
    }
  }
  if (nextToLastDate !== undefined) {
    appendCoupon(regularEnd);
  }
  result.push(endDate);
  return result;
}
