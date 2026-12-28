import { accrualPeriods, type YieldCurve } from "./curves.js";
import { yearFraction, type DayCount, type Calendar, type BusinessDayConvention } from "./dates.js";
import { finite, nonNegative, positive } from "./math.js";
import { bachelier, black76, blackScholes, type OptionType } from "./options.js";
import { indexRate, priceSwap, type SwapTerms } from "./swaps.js";
import type { BlackVarianceSurface } from "./volatility.js";

function checkDates(curve: YieldCurve, other?: YieldCurve) {
  if (other && curve.referenceDate !== other.referenceDate)
    throw new RangeError("curves must share a reference date");
}

function exerciseTime(today: string, expiry: string, basis: DayCount) {
  const time = yearFraction(today, expiry, basis);
  if (expiry < today) throw new RangeError("time to exercise must be nonnegative");
  if (time === 0 && expiry !== today) throw new RangeError("day count collapses time to expiry");
  return time;
}

export interface DatedTerms {
  spot: number;
  strike: number;
  expiry: string;
}

function carryFactors(terms: DatedTerms, curve: YieldCurve, dividends?: YieldCurve) {
  checkDates(curve, dividends);
  positive(terms.spot, "spot");
  nonNegative(terms.strike, "strike");
  const discount = positive(curve.discount(terms.expiry), "discount");
  const income = positive(dividends?.discount(terms.expiry) ?? 1, "dividend discount");
  return { discount, income, forward: positive((terms.spot * income) / discount, "forward") };
}

/** Long quantity is positive. For FX, supply the foreign yield curve as dividends. */
export function priceForward(
  terms: DatedTerms & { quantity?: number },
  curve: YieldCurve,
  dividends?: YieldCurve,
) {
  const { discount, forward } = carryFactors(terms, curve, dividends);
  const quantity = finite(terms.quantity ?? 1, "quantity");
  return { forward, discount, npv: finite(quantity * discount * (forward - terms.strike), "forward NPV") };
}

export interface EuropeanTerms extends DatedTerms {
  type: OptionType;
  volatility: number | BlackVarianceSurface;
  dayCount?: DayCount;
}

/** Greeks hold the expiry-specific continuously compounded rates and volatility flat. */
export function priceEuropean(terms: EuropeanTerms, curve: YieldCurve, dividends?: YieldCurve) {
  const { forward, discount, income } = carryFactors(terms, curve, dividends);
  const { type, spot, strike, expiry, dayCount = "ACT/365F" } = terms;
  const time = exerciseTime(curve.referenceDate, expiry, dayCount);
  const volatility =
    typeof terms.volatility === "number" ? terms.volatility : terms.volatility.volatility(time, strike);
  const result = blackScholes({
    type,
    spot,
    strike,
    time,
    volatility,
    rate: time === 0 ? 0 : -Math.log(discount) / time,
    dividendYield: time === 0 ? 0 : -Math.log(income) / time,
  });
  return { ...result, forward, discount, time, volatility };
}

export interface FraTerms {
  type: "payer" | "receiver";
  start: string;
  end: string;
  notional: number;
  fixedRate: number;
  dayCount?: DayCount;
}

/** Standard start-settled forward rate agreement. The payer pays the fixed rate. */
export function priceFra(terms: FraTerms, curve: YieldCurve, forecast: YieldCurve = curve) {
  checkDates(curve, forecast);
  const { start, end, type, dayCount = "ACT/360" } = terms;
  if (type !== "payer" && type !== "receiver") throw new RangeError("expected payer or receiver FRA");
  const fixed = finite(terms.fixedRate, "fixed rate");
  const notional = positive(terms.notional, "notional");
  const accrual = positive(yearFraction(start, end, dayCount), "accrual");
  const forwardRate = forecast.forwardRate(start, end, dayCount, "simple");
  const amount =
    ((type === "payer" ? 1 : -1) * notional * accrual * (forwardRate - fixed)) /
    positive(1 + accrual * forwardRate, "growth");
  return { forwardRate, amount, npv: finite(amount * curve.discount(start), "FRA NPV") };
}

interface RateModel {
  model?: "black" | "normal";
  volatility: number;
  displacement?: number;
  volatilityDayCount?: DayCount;
}

function rateOption(
  terms: RateModel,
  type: OptionType,
  time: number,
  forward: number,
  strike: number,
  annuity: number,
) {
  const { model = "black", volatility, displacement = 0 } = terms;
  nonNegative(time, "time");
  nonNegative(volatility, "volatility");
  if (model !== "normal" && model !== "black") throw new RangeError("unknown rate option model");
  nonNegative(displacement, "displacement");
  if (model === "normal" && displacement !== 0) throw new RangeError("displacement requires the Black model");
  const input = { type, forward, strike, time, volatility, discount: annuity };
  // Once fixed, even a negative fixing has an unambiguous realized payoff.
  return model === "normal" || time === 0 ? bachelier(input) : black76({ ...input, displacement });
}

export interface CapFloorTerms extends RateModel {
  type: "cap" | "floor";
  schedule: readonly string[];
  strike: number;
  notional: number;
  dayCount?: DayCount;
  calendar?: Calendar;
  paymentConvention?: BusinessDayConvention;
  fixings?: Readonly<Record<string, number>>;
}

/** Each rate fixes at the start of its accrual period and pays in arrears. */
export function priceCapFloor(terms: CapFloorTerms, curve: YieldCurve, forecast: YieldCurve = curve) {
  checkDates(curve, forecast);
  const { type, strike, dayCount = "ACT/360", volatilityDayCount = "ACT/365F" } = terms;
  const today = curve.referenceDate;
  if (type !== "cap" && type !== "floor") throw new RangeError("expected cap or floor");
  const notional = positive(terms.notional, "notional");
  const periods = accrualPeriods(terms.schedule, dayCount, terms.paymentConvention, terms.calendar);
  const optionlets = periods
    .filter((p) => p.date > today)
    .map((p) => {
      const forward = indexRate(p, today, forecast, dayCount, terms.fixings);
      const time = p.start < today ? 0 : exerciseTime(today, p.start, volatilityDayCount);
      const annuity = notional * p.accrual * curve.discount(p.date);
      const { price, vega } = rateOption(
        terms,
        type === "cap" ? "call" : "put",
        time,
        forward,
        strike,
        annuity,
      );
      return { ...p, forward, time, npv: price, vega };
    });
  if (!optionlets.length) throw new RangeError("expected an outstanding optionlet");
  return {
    npv: finite(
      optionlets.reduce((sum, p) => sum + p.npv, 0),
      "cap/floor NPV",
    ),
    vega: finite(
      optionlets.reduce((sum, p) => sum + p.vega, 0),
      "vega",
    ),
    optionlets,
  };
}

export interface SwaptionTerms extends RateModel {
  expiry: string;
  swap: SwapTerms;
}

/** European, physically settled swaption. Adjust the strike for the floating spread. */
export function priceSwaption(terms: SwaptionTerms, curve: YieldCurve, forecast: YieldCurve = curve) {
  checkDates(curve, forecast);
  const { expiry, swap, volatilityDayCount = "ACT/365F" } = terms;
  const time = exerciseTime(curve.referenceDate, expiry, volatilityDayCount);
  if (expiry > swap.fixedSchedule[0]! || expiry > swap.floatingSchedule[0]!)
    throw new RangeError("exercise must be on or before the start of both legs");
  const underlying = priceSwap(swap, curve, forecast);
  const annuity = Math.abs(underlying.fixedLegBPS) * 10000;
  const adjustment = (swap.spread ?? 0) * Math.abs(underlying.floatingLegBPS / underlying.fixedLegBPS);
  const forward = underlying.fairRate - adjustment;
  const strike = swap.fixedRate - adjustment;
  const result = rateOption(terms, swap.type === "payer" ? "call" : "put", time, forward, strike, annuity);
  return { npv: result.price, vega: result.vega, delta: result.delta, forward, strike, annuity, time };
}
