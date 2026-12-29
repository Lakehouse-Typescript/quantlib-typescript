import {
  adjust,
  validateDate,
  yearFraction,
  type BusinessDayConvention,
  type Calendar,
  type DayCount,
} from "./dates.js";
import { CompensatedSum, finite, nonNegative, positive, solveRoot } from "./math.js";

/** A positive integer denotes the number of compounding periods per year. */
export type Compounding = "continuous" | "simple" | number;

function frequency(value: number): number {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new RangeError("Compounding frequency must be a positive integer");
  }
  return value;
}

function logGrowth(rate: number, time: number, compounding: Compounding): number {
  finite(rate, "rate");
  nonNegative(time, "time");
  if (compounding === "continuous") return rate * time;
  if (compounding === "simple") {
    positive(1 + rate * time, "simple compound factor");
    return Math.log1p(rate * time);
  }
  const m = frequency(compounding);
  positive(1 + rate / m, "period compound factor");
  return Math.log1p(rate / m) * m * time;
}

function annualize(logFactor: number, time: number, compounding: Compounding): number {
  positive(time, "time");
  if (compounding === "continuous") return finite(logFactor / time, "rate");
  if (compounding === "simple") return finite(Math.expm1(logFactor) / time, "rate");
  const m = frequency(compounding);
  return finite(m * Math.expm1(logFactor / (m * time)), "rate");
}

export function compoundFactor(rate: number, time: number, compounding: Compounding = "continuous"): number {
  return positive(Math.exp(logGrowth(rate, time, compounding)), "compound factor");
}

export function discountFactor(rate: number, time: number, compounding: Compounding = "continuous"): number {
  return positive(Math.exp(-logGrowth(rate, time, compounding)), "discount factor");
}

export function impliedRate(factor: number, time: number, compounding: Compounding = "continuous"): number {
  return annualize(Math.log(positive(factor, "compound factor")), time, compounding);
}

export function equivalentRate(rate: number, time: number, from: Compounding, to: Compounding): number {
  return annualize(logGrowth(rate, time, from), time, to);
}

export interface YieldCurve {
  readonly referenceDate: string;
  readonly dayCount: DayCount;
  discount(date: string): number;
  zeroRate(date: string, compounding?: Compounding, dayCount?: DayCount): number;
  forwardRate(start: string, end: string, dayCount?: DayCount, compounding?: Compounding): number;
}

export interface DiscountNode {
  readonly date: string;
  readonly discount: number;
}

export interface DiscountCurve extends YieldCurve {
  readonly nodes: readonly DiscountNode[];
}

function curveTime(referenceDate: string, date: string, dayCount: DayCount): number {
  const t = yearFraction(referenceDate, date, dayCount);
  if (date < referenceDate) throw new RangeError("Date precedes curve reference date");
  return t;
}

function curve(referenceDate: string, dayCount: DayCount, discount: (date: string) => number): YieldCurve {
  return {
    referenceDate,
    dayCount,
    discount,
    zeroRate(date, compounding = "continuous", basis = dayCount) {
      return annualize(-Math.log(discount(date)), yearFraction(referenceDate, date, basis), compounding);
    },
    forwardRate(start, end, basis = dayCount, compounding = "simple") {
      const growth = Math.log(discount(start)) - Math.log(discount(end));
      return annualize(growth, yearFraction(start, end, basis), compounding);
    },
  };
}

export function flatCurve(
  referenceDate: string,
  rate: number,
  dayCount: DayCount = "ACT/365F",
  compounding: Compounding = "continuous",
): YieldCurve {
  discountFactor(rate, curveTime(referenceDate, referenceDate, dayCount), compounding);
  return curve(referenceDate, dayCount, (date) =>
    discountFactor(rate, curveTime(referenceDate, date, dayCount), compounding),
  );
}

interface Pillar extends DiscountNode {
  time: number;
  logDiscount: number;
}

function anchor(referenceDate: string): Pillar {
  return { date: validateDate(referenceDate), discount: 1, time: 0, logDiscount: 0 };
}

function interpolate(pillars: readonly Pillar[], t: number): number {
  let left = 0;
  let right = pillars.length - 1;
  while (right - left > 1) {
    const mid = (left + right) >>> 1;
    if (t < pillars[mid]!.time) right = mid;
    else left = mid;
  }
  const a = pillars[left]!;
  const b = pillars[right]!;
  if (t === a.time) return a.discount;
  if (t === b.time) return b.discount;
  const weight = (t - a.time) / (b.time - a.time);
  return positive(Math.exp(a.logDiscount + weight * (b.logDiscount - a.logDiscount)), "discount factor");
}

function interpolatedCurve(
  pillars: readonly Pillar[],
  dayCount: DayCount,
  extrapolate: boolean,
): DiscountCurve {
  if (typeof extrapolate !== "boolean") throw new TypeError("extrapolate must be a boolean");
  const referenceDate = pillars[0]!.date;
  const nodes = pillars.map(({ date, discount }) => Object.freeze({ date, discount }));
  const discount = (date: string): number => {
    const time = curveTime(referenceDate, date, dayCount);
    if (!extrapolate && date > nodes.at(-1)!.date) throw new RangeError("Date exceeds final curve node");
    return interpolate(pillars, time);
  };
  return { ...curve(referenceDate, dayCount, discount), nodes: Object.freeze(nodes) };
}

/** Log-linear interpolation of positive discount factors. The reference node is implicit. */
export function discountCurve(
  referenceDate: string,
  input: readonly DiscountNode[],
  dayCount: DayCount = "ACT/365F",
  extrapolate = false,
): DiscountCurve {
  if (!Array.isArray(input)) throw new TypeError("Expected an array of discount nodes");
  const pillars: Pillar[] = [anchor(referenceDate)];
  for (const [index, { date, discount }] of input.entries()) {
    if (index === 0 && date === referenceDate && discount === 1) continue;
    const time = curveTime(referenceDate, date, dayCount);
    if (date <= pillars.at(-1)!.date || time <= pillars.at(-1)!.time) {
      throw new RangeError("Discount node dates and times must increase from the reference date");
    }
    pillars.push({ date, time, discount, logDiscount: Math.log(positive(discount, "discount factor")) });
  }
  if (pillars.length < 2) throw new RangeError("Expected at least one future discount node");
  return interpolatedCurve(pillars, dayCount, extrapolate);
}

export interface AccrualPeriod {
  start: string;
  end: string;
  /** Adjusted payment date. */
  date: string;
  accrual: number;
}

/** Keep payment adjustment separate from the accrual boundaries in the schedule. */
export function accrualPeriods(
  schedule: readonly string[],
  dayCount: DayCount,
  paymentConvention: BusinessDayConvention = "unadjusted",
  calendar: Calendar = "weekends",
): AccrualPeriod[] {
  if (!Array.isArray(schedule) || schedule.length < 2) {
    throw new RangeError("A schedule needs at least two dates");
  }
  const periods: AccrualPeriod[] = [];
  for (let i = 1; i < schedule.length; i++) {
    const start = schedule[i - 1]!;
    const end = schedule[i]!;
    const accrual = positive(yearFraction(start, end, dayCount), "accrual period");
    const date = adjust(end, paymentConvention, calendar);
    if (date <= start || (periods.length && date < periods.at(-1)!.date)) {
      throw new RangeError("Payment dates must be ordered and after their accrual starts");
    }
    periods.push({ start, end, date, accrual });
  }
  return periods;
}

export type CurveQuote =
  | { type: "deposit"; rate: number; maturity: string; start?: string; dayCount?: DayCount }
  | { type: "swap"; rate: number; schedule: readonly string[]; dayCount?: DayCount };

/**
 * Calibrate consecutive log-linear curve segments to deposits and single-curve par swaps.
 * Schedule dates are both accrual boundaries and payment dates.
 */
export function bootstrapCurve(
  referenceDate: string,
  quotes: readonly CurveQuote[],
  dayCount: DayCount = "ACT/365F",
  extrapolate = false,
): DiscountCurve {
  const pillars: Pillar[] = [anchor(referenceDate)];
  if (!Array.isArray(quotes) || !quotes.length) throw new RangeError("Expected at least one curve quote");
  const instruments = quotes.map((quote: CurveQuote) => {
    const rate = finite(quote.rate, "quote rate");
    let periods: AccrualPeriod[];
    if (quote.type === "deposit") {
      periods = accrualPeriods([quote.start ?? referenceDate, quote.maturity], quote.dayCount ?? "ACT/360");
    } else if (quote.type === "swap") {
      periods = accrualPeriods(quote.schedule, quote.dayCount ?? "30/360");
    } else {
      throw new RangeError("Unknown curve quote type");
    }
    if (periods[0]!.start < referenceDate) throw new RangeError("Quote starts before curve reference date");
    const last = periods.at(-1)!;
    positive(1 + rate * last.accrual, "final coupon and principal");
    return { rate, periods, maturity: last.end };
  });
  instruments.sort((a, b) => a.maturity.localeCompare(b.maturity));

  for (const { rate, periods, maturity } of instruments) {
    const previous = pillars.at(-1)!;
    const time = curveTime(referenceDate, maturity, dayCount);
    const span = positive(time - previous.time, "time between curve pillars");
    if (curveTime(referenceDate, periods[0]!.start, dayCount) >= time) {
      throw new RangeError("Quote must span a positive curve time");
    }
    // Only the last segment changes during this solve. Express all earlier
    // cashflows in units of the previous discount so every residual is scaled.
    const factor = (date: string) => {
      const t = curveTime(referenceDate, date, dayCount);
      if (t <= previous.time) {
        const known = interpolate(pillars, t) / previous.discount;
        return (_shift: number) => known;
      }
      const weight = (t - previous.time) / span;
      return (shift: number) => Math.exp(weight * shift);
    };
    const start = factor(periods[0]!.start);
    const payments = periods.map((p) => ({ accrual: p.accrual, df: factor(p.end) }));
    // Floating coupons telescope to the difference in start and end discounts.
    const residual = (shift: number) => {
      let annuity = 0;
      for (const payment of payments) annuity += payment.accrual * payment.df(shift);
      return start(shift) - Math.exp(shift) - rate * annuity;
    };
    let width = 1;
    while (width < 512 && (residual(-width) < 0 || residual(width) > 0)) width *= 2;
    const shift = solveRoot(residual, -width, width, { tolerance: 1e-15 });
    const discount = positive(previous.discount * Math.exp(shift), "calibrated discount");
    pillars.push({ date: maturity, time, discount, logDiscount: Math.log(discount) });
  }
  return interpolatedCurve(pillars, dayCount, extrapolate);
}

export interface CashFlow {
  date: string;
  amount: number;
}

/** Value, at settlement, of payments strictly after settlement. */
export function presentValue(
  cashflows: readonly CashFlow[],
  curve: YieldCurve,
  settlement: string = curve.referenceDate,
): number {
  if (validateDate(settlement) < curve.referenceDate)
    throw new RangeError("Settlement precedes curve reference date");
  const discounts = new Map<string, number>();
  const sum = new CompensatedSum();
  for (const { date, amount } of cashflows) {
    finite(amount, "cash flow");
    let discount = discounts.get(date);
    if (discount === undefined) {
      discount = validateDate(date) > settlement ? curve.discount(date) : 0;
      discounts.set(date, discount);
    }
    sum.add(amount * discount);
  }
  const value = sum.value;
  return value === 0 ? 0 : finite(value / curve.discount(settlement), "present value");
}
