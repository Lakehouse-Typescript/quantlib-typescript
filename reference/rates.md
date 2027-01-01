# Curves, bonds and swaps

[Project overview](../README.md) · [Quick start](../README.md#quick-start) · [CLI](../README.md#command-line) · [Features](../FEATURES.md) · [Guide](../GUIDE.md)

[Build a discount curve](#build-a-discount-curve) · [Price a bond and measure yield risk](#price-a-bond-and-measure-yield-risk) · [Value a fixed-for-floating swap](#value-a-fixed-for-floating-swap) · [Inspect the cashflows](#inspect-the-cashflows)

Use decimal annual rates, civil dates and currency amounts in a single currency. The examples below share one calibrated curve. All market quotes are illustrative.

## Build a discount curve

```ts
import {
  bondYield, bootstrapCurve, priceBond, priceBondFromYield, priceSwap, schedule,
} from "quantlib-typescript";

const today = "2026-04-20";
const horizon = { start: today, end: "2031-04-20" };
const annual = schedule({ ...horizon, tenorMonths: 12 });
const semiannual = schedule({ ...horizon, tenorMonths: 6 });

const curve = bootstrapCurve(today, [
  { type: "deposit", maturity: "2026-10-20", rate: 0.028 },
  { type: "swap", schedule: annual, rate: 0.039 },
]);

console.log(curve.discount("2031-04-20")); // 0.8255293168
console.log(curve.forwardRate(today, "2026-10-20", "ACT/360")); // 0.028
```

The bootstrap orders quotes by maturity. Each distinct maturity adds one discount factor. Deposits default to simple ACT/360 from the reference date. Set `start` for a forward deposit. Swap quotes use 30/360 by default and take a fixed-leg schedule whose dates are both accrual boundaries and payment dates. Set `dayCount` per quote to change the accrual basis.

A single curve projects and discounts each calibration instrument. The floating leg per unit of notional equals the start discount minus the final discount. The solver varies the logarithm of the discount ratio on each new segment until the fixed coupons match that difference. This includes intermediate coupons between quoted maturities.

| Constructor | Inputs and conventions |
| --- | --- |
| `flatCurve(referenceDate, rate, dayCount?, compounding?)` | Constant annual rate, continuous compounding by default |
| `discountCurve(referenceDate, nodes, dayCount?, extrapolate?)` | Increasing `{ date, discount }` nodes, with the initial unit discount supplied automatically |
| `bootstrapCurve(referenceDate, quotes, dayCount?, extrapolate?)` | Deposit and par swap quotes, including negative rates |

All three use ACT/365F as the default curve clock. Node curves interpolate log discounts linearly, expose a read-only `nodes` array and cover the reference date through the final node. Set `extrapolate` to `true` to extend the last instantaneous forward rate. Positive discounts above one support negative yields.

- `discount(date)` gives the present value of one currency unit paid on that date.
- `zeroRate(date, compounding?, dayCount?)` defaults to a continuous rate.
- `forwardRate(start, end, dayCount?, compounding?)` defaults to a simple rate.
- Both rate methods use the curve day count by default and require a positive year fraction.

For scalar rates, `compoundFactor(rate, years, compounding?)` returns growth and `discountFactor` returns its reciprocal. Recover an annual rate with `impliedRate(growth, years, compounding?)`. Convert with `equivalentRate(rate, years, from, to)`. A compounding convention is `"simple"`, `"continuous"` or a positive integer number of periods per year.

## Price a bond and measure yield risk

```ts
const terms = { schedule: semiannual, couponRate: 0.045, faceAmount: 1_000 };
const settlement = "2026-04-22";
const quote = priceBond(terms, curve, settlement);
const ytm = bondYield(terms, quote.cleanPrice, settlement);
const risk = priceBondFromYield(terms, ytm, settlement);

console.log(quote.npv, quote.cleanPrice); // 1028.843765, 102.875269
console.log(ytm, risk.modifiedDuration); // 0.03861435, 4.449369
console.log(risk.dv01 * terms.faceAmount / 100); // 0.457841 currency units
```

A bond pays a constant nonnegative coupon and a single redemption at maturity. Use a zero coupon rate for a discount bond. `faceAmount` defaults to 100 currency units, `redemption` to 100 per 100 of face and `dayCount` to 30/360. The supplied schedule determines coupon periods. The separate `frequency` sets the number of compounding periods per year for yields and defaults to two.

`npv` values the bond at the curve reference date. `settlementValue` values payments strictly after settlement in settlement-date currency. Both are in currency units. Dirty price, accrued interest and clean price are per 100 of face. Clean price equals dirty price less accrued interest. Settlement defaults to the curve reference date.

The yield calculation discounts each payment using the accumulated year fractions from settlement. `bondYield` solves for the rate that reproduces the clean quote. `priceBondFromYield` gives Macaulay and modified duration in years, convexity in years squared and DV01 as the first-order price decline per 100 face for a one-basis-point rise in yield. Each yield calculation uses at least one payment at positive time after settlement.

## Value a fixed-for-floating swap

```ts
const swap = priceSwap({
  type: "payer",
  notional: 1_000_000,
  fixedRate: 0.037,
  fixedSchedule: annual,
  floatingSchedule: semiannual,
}, curve);

console.log(swap.npv, swap.fairRate); // 8947.214523, 0.039
```

A payer pays fixed and receives floating. A receiver takes the opposite position. Each leg has at least one future payment. Fixed coupons default to 30/360, floating coupons to ACT/360 and the floating spread to zero. Supply `fixedDayCount`, `floatingDayCount` and `spread` to override them.

Pass a third argument to `priceSwap(terms, discountCurve, forecastCurve)` for separate projection and discounting. Both curves share the valuation date. The index fixes on the first day of each accrual period and pays in arrears. For unpaid periods that have already started, provide historical observations before spread, such as `fixings: { "2026-04-01": 0.031 }`. A supplied observation on the valuation date takes precedence over the forecast. Later periods use simple forwards.

`fixedLeg` and `floatingLeg` contain signed outstanding payments and present values. Each leg’s BPS is its signed NPV change for a one-basis-point increase in its coupon rate or spread. `fairRate` and `fairSpread` each bring the swap to par while holding the other quote constant.

## Inspect the cashflows

`accrualPeriods(schedule, dayCount, paymentConvention?, calendar?)` preserves schedule boundaries and adjusts payment dates separately. Bonds and swaps apply the same payment convention, defaulting to `"unadjusted"`. See [dates and schedules](dates.md) for holiday rules and stub periods.

`bondCashflows(terms)` returns every coupon and the redemption. `accruedInterest(terms, settlement)` returns accrued interest per 100 of face. For any array of signed `{ date, amount }` cashflows, `presentValue(cashflows, curve, settlement?)` discounts remaining payments to settlement.

The numerical checks draw on QuantLib’s [discount curves](https://github.com/lballabio/QuantLib/blob/master/ql/termstructures/yield/discountcurve.hpp), [piecewise calibration](https://github.com/lballabio/QuantLib/blob/master/ql/termstructures/yield/piecewiseyieldcurve.hpp), [bond suite](https://github.com/lballabio/QuantLib/blob/master/test-suite/bonds.cpp) and [swap suite](https://github.com/lballabio/QuantLib/blob/master/test-suite/swap.cpp).
