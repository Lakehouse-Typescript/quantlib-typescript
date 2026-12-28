import {
  accrualPeriods,
  presentValue,
  type AccrualPeriod,
  type CashFlow,
  type YieldCurve,
} from "./curves.js";
import {
  validateDate,
  yearFraction,
  type BusinessDayConvention,
  type Calendar,
  type DayCount,
} from "./dates.js";
import { finite, nonNegative, positive, solveRoot } from "./math.js";

export interface BondTerms {
  /** Accrual boundaries, including the issue date and maturity. */
  schedule: readonly string[];
  couponRate: number;
  /** Currency units. Defaults to 100. */
  faceAmount?: number;
  /** Redemption amount per 100 of face. Defaults to 100. */
  redemption?: number;
  dayCount?: DayCount;
  paymentConvention?: BusinessDayConvention;
  calendar?: Calendar;
  /** Compounding periods per year for yield quotes. Defaults to two. */
  frequency?: number;
}

export type BondCashFlow =
  (CashFlow & AccrualPeriod & { type: "coupon" }) | (CashFlow & { type: "redemption" });

export function bondCashflows(terms: BondTerms): BondCashFlow[] {
  const face = positive(terms.faceAmount ?? 100, "face amount");
  const rate = nonNegative(terms.couponRate, "coupon rate");
  const redemption = positive(terms.redemption ?? 100, "redemption");
  const periods = accrualPeriods(
    terms.schedule,
    terms.dayCount ?? "30/360",
    terms.paymentConvention,
    terms.calendar,
  );
  const cashflows: BondCashFlow[] = periods.map((period) => ({
    ...period,
    type: "coupon",
    amount: finite(face * rate * period.accrual, "coupon amount"),
  }));
  cashflows.push({
    type: "redemption",
    date: periods.at(-1)!.date,
    amount: positive(face * (redemption / 100), "redemption amount"),
  });
  return cashflows;
}

function accrued(terms: BondTerms, cashflows: readonly BondCashFlow[], settlement: string): number {
  validateDate(settlement);
  const next = cashflows.find((flow) => flow.date > settlement);
  if (next?.type !== "coupon" || next.start >= settlement) return 0;
  const until = settlement < next.end ? settlement : next.end;
  return 100 * terms.couponRate * yearFraction(next.start, until, terms.dayCount ?? "30/360");
}

/** Accrued coupon per 100 of face, evaluated at settlement. */
export function accruedInterest(terms: BondTerms, settlement: string): number {
  return accrued(terms, bondCashflows(terms), settlement);
}

export interface BondPrice {
  /** Value in currency units at the reference date of the curve. */
  npv: number;
  /** Value in currency units at settlement, excluding payments on settlement. */
  settlementValue: number;
  cleanPrice: number;
  dirtyPrice: number;
  accruedInterest: number;
  cashflows: BondCashFlow[];
}

export function priceBond(
  terms: BondTerms,
  curve: YieldCurve,
  settlement: string = curve.referenceDate,
): BondPrice {
  const cashflows = bondCashflows(terms);
  const npv = presentValue(cashflows, curve);
  const settlementValue =
    settlement === curve.referenceDate ? npv : presentValue(cashflows, curve, settlement);
  const dirtyPrice = (settlementValue / (terms.faceAmount ?? 100)) * 100;
  const accruedInterest = accrued(terms, cashflows, settlement);
  return {
    npv,
    settlementValue,
    dirtyPrice,
    accruedInterest,
    cleanPrice: dirtyPrice - accruedInterest,
    cashflows,
  };
}

function yieldInputs(terms: BondTerms, settlement: string) {
  const frequency = terms.frequency ?? 2;
  if (!Number.isSafeInteger(frequency) || frequency <= 0) {
    throw new RangeError("Yield frequency must be a positive integer");
  }
  const dayCount = terms.dayCount ?? "30/360";
  const cashflows = bondCashflows(terms);
  const accruedInterest = accrued(terms, cashflows, settlement);
  const payments: { amount: number; time: number }[] = [];
  let last = settlement;
  let time = 0;
  for (const flow of cashflows) {
    if (flow.date <= settlement) continue;
    // Step from each payment to the next. Subtract the elapsed part of the
    // first coupon using the same anchor for non-additive 30/360 conventions.
    if (flow.type === "coupon") {
      time += yearFraction(flow.start, flow.date, dayCount) - yearFraction(flow.start, last, dayCount);
      last = flow.date;
    }
    const amount = (flow.amount / (terms.faceAmount ?? 100)) * 100;
    if (amount > 0) payments.push({ amount, time: nonNegative(time, "payment time") });
  }
  if (!payments.length || payments.at(-1)!.time <= 0) {
    throw new RangeError("Bond yield needs a payment at a positive time after settlement");
  }
  return { payments, frequency, accruedInterest };
}

export interface BondYieldPrice {
  dirtyPrice: number;
  cleanPrice: number;
  accruedInterest: number;
  macaulayDuration: number;
  modifiedDuration: number;
  convexity: number;
  /** First-order price decline per 100 face for a one-basis-point yield increase. */
  dv01: number;
}

export function priceBondFromYield(terms: BondTerms, yieldRate: number, settlement: string): BondYieldPrice {
  const { payments, frequency, accruedInterest } = yieldInputs(terms, settlement);
  const periodRate = finite(yieldRate, "yield") / frequency;
  const growth = positive(1 + periodRate, "period compound factor");
  const continuousRate = frequency * Math.log1p(periodRate);
  let dirtyPrice = 0;
  let weightedTime = 0;
  let curvature = 0;
  for (const { time, amount } of payments) {
    const pv = amount * Math.exp(-time * continuousRate);
    dirtyPrice += pv;
    weightedTime += time * pv;
    curvature += time * (time + 1 / frequency) * pv;
  }
  positive(dirtyPrice, "dirty price");
  const macaulayDuration = weightedTime / dirtyPrice;
  const modifiedDuration = macaulayDuration / growth;
  const convexity = curvature / dirtyPrice / growth ** 2;
  return {
    dirtyPrice,
    cleanPrice: dirtyPrice - accruedInterest,
    accruedInterest,
    macaulayDuration,
    modifiedDuration,
    convexity,
    dv01: modifiedDuration * dirtyPrice * 1e-4,
  };
}

/** Solve for the nominal annual yield from a clean price per 100 of face. */
export function bondYield(terms: BondTerms, cleanPrice: number, settlement: string): number {
  const { payments, frequency, accruedInterest } = yieldInputs(terms, settlement);
  let target = finite(cleanPrice, "clean price") + accruedInterest;
  const timed: { time: number; logAmount: number }[] = [];
  for (const { time, amount } of payments) {
    if (time === 0) target -= amount;
    else timed.push({ time, logAmount: Math.log(amount) });
  }
  const logTarget = Math.log(positive(target, "discountable dirty price"));
  // Solve in continuous rates so even negative yields remain in the domain.
  // Summing relative to the largest payment avoids overflow for long maturities.
  const residual = (rate: number) => {
    let largest = -Infinity;
    for (const p of timed) largest = Math.max(largest, p.logAmount - p.time * rate);
    let sum = 0;
    for (const p of timed) sum += Math.exp(p.logAmount - p.time * rate - largest);
    return largest + Math.log(sum) - logTarget;
  };
  let width = 1;
  while (residual(-width) < 0 || residual(width) > 0) width *= 2;
  const rate = solveRoot(residual, -width, width, { tolerance: 1e-14 });
  const result = finite(frequency * Math.expm1(rate / frequency), "yield");
  positive(1 + result / frequency, "period compound factor");
  return result;
}
