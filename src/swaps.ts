import { accrualPeriods, type AccrualPeriod, type CashFlow, type YieldCurve } from "./curves.js";
import { validateDate, type BusinessDayConvention, type Calendar, type DayCount } from "./dates.js";
import { CompensatedSum, finite, positive } from "./math.js";

export interface SwapTerms {
  /** A payer pays the fixed leg and receives the floating leg. */
  type: "payer" | "receiver";
  notional: number;
  fixedRate: number;
  fixedSchedule: readonly string[];
  floatingSchedule: readonly string[];
  fixedDayCount?: DayCount;
  floatingDayCount?: DayCount;
  spread?: number;
  /** Observed index rates, before spread, keyed by accrual start date. */
  fixings?: Readonly<Record<string, number>>;
  calendar?: Calendar;
  paymentConvention?: BusinessDayConvention;
}

export interface SwapCashFlow extends AccrualPeriod, CashFlow {
  /** Coupon rate including any spread. Amount and present value carry the leg sign. */
  rate: number;
  presentValue: number;
}

export interface SwapPrice {
  npv: number;
  fairRate: number;
  fairSpread: number;
  fixedLegNPV: number;
  floatingLegNPV: number;
  fixedLegBPS: number;
  floatingLegBPS: number;
  fixedLeg: SwapCashFlow[];
  floatingLeg: SwapCashFlow[];
}

/** Resolve an observed start-date fixing, or project the index as a simple forward. */
export function indexRate(
  { start, end }: Pick<AccrualPeriod, "start" | "end">,
  valuation: string,
  forecastCurve: YieldCurve,
  dayCount: DayCount,
  fixings?: Readonly<Record<string, number>>,
): number {
  validateDate(valuation);
  if (validateDate(start) >= validateDate(end)) throw new RangeError("Index period must end after it starts");
  if (start <= valuation && fixings && Object.hasOwn(fixings, start)) {
    return finite(fixings[start]!, "fixing");
  }
  if (start < valuation) throw new RangeError("Missing fixing for accrual start " + start);
  return forecastCurve.forwardRate(start, end, dayCount, "simple");
}

export function priceSwap(
  terms: SwapTerms,
  discountCurve: YieldCurve,
  forecastCurve: YieldCurve = discountCurve,
): SwapPrice {
  const { type, paymentConvention, calendar, fixings } = terms;
  if (type !== "payer" && type !== "receiver") throw new RangeError("Expected payer or receiver swap");
  const notional = positive(terms.notional, "notional");
  const fixedRate = finite(terms.fixedRate, "fixed rate");
  const spread = finite(terms.spread ?? 0, "spread");
  const sign = type === "payer" ? 1 : -1;
  const valuation = discountCurve.referenceDate;
  if (forecastCurve.referenceDate !== valuation) {
    throw new RangeError("Curves must share a reference date");
  }
  const floatingDayCount = terms.floatingDayCount ?? "ACT/360";

  function leg(periods: AccrualPeriod[], direction: number, coupon: (p: AccrualPeriod) => number) {
    const npv = new CompensatedSum();
    let annuity = 0;
    const flows: SwapCashFlow[] = [];
    for (const period of periods) {
      if (period.date <= valuation) continue;
      const rate = coupon(period);
      const df = discountCurve.discount(period.date);
      const scale = direction * notional * period.accrual;
      const amount = finite(scale * rate, "swap coupon");
      const presentValue = finite(amount * df, "swap coupon present value");
      npv.add(presentValue);
      annuity += scale * df;
      flows.push({ ...period, rate, amount, presentValue });
    }
    if (!annuity) throw new RangeError("Both swap legs need an outstanding payment");
    return { npv: finite(npv.value, "leg NPV"), annuity: finite(annuity, "leg annuity"), flows };
  }

  const fixed = leg(
    accrualPeriods(terms.fixedSchedule, terms.fixedDayCount ?? "30/360", paymentConvention, calendar),
    -sign,
    () => fixedRate,
  );
  const floating = leg(
    accrualPeriods(terms.floatingSchedule, floatingDayCount, paymentConvention, calendar),
    sign,
    (period) => indexRate(period, valuation, forecastCurve, floatingDayCount, fixings) + spread,
  );
  const npv = finite(fixed.npv + floating.npv, "swap NPV");
  return {
    npv,
    fairRate: -floating.npv / fixed.annuity,
    fairSpread: spread - npv / floating.annuity,
    fixedLegNPV: fixed.npv,
    floatingLegNPV: floating.npv,
    fixedLegBPS: fixed.annuity * 1e-4,
    floatingLegBPS: floating.annuity * 1e-4,
    fixedLeg: fixed.flows,
    floatingLeg: floating.flows,
  };
}
