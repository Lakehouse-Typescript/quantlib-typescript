# Dates, day counts and schedules

[Project overview](../README.md) · [Quick start](../README.md#quick-start) · [CLI](../README.md#command-line) · [Features](../FEATURES.md) · [Guide](../GUIDE.md)

Use civil dates from `1901-01-01` through `2199-12-31`. Arithmetic uses the Gregorian calendar in UTC. `validateDate` returns the original ISO date after checking the format, range and day of month.

```ts
import { adjust, advanceBusinessDays, schedule, yearFraction } from "quantlib-typescript";

const settlement = advanceBusinessDays("2024-03-27", 2, "TARGET"); // 2024-04-02
const payment = adjust("2024-03-31", "modifiedFollowing", "TARGET"); // 2024-03-28
const accrual = yearFraction("2024-01-01", "2024-04-01", "ACT/360"); // 91 / 360

const dates = schedule({
  start: "2024-01-31",
  end: "2025-01-31",
  tenorMonths: 3,
  calendar: "TARGET",
  convention: "modifiedFollowing",
  endOfMonth: true,
});
// 2024-01-31, 2024-04-30, 2024-07-31, 2024-10-31, 2025-01-31
```

## Conventions

`dayCount(start, end, basis)` returns days. `yearFraction` returns years using the same inputs.

| Basis | Calculation |
| --- | --- |
| `ACT/365F` (default) | Actual days divided by 365 |
| `ACT/360` | Actual days divided by 360 |
| `ACT/ACT-ISDA` | Sum of the fractions of each calendar year, using 365 or 366 days |
| `30/360` | Bond Basis. A starting 31st becomes 30 and an ending 31st becomes 30 when the adjusted start is 30 |
| `30/360-US` | Bond Basis with the US end-of-February rules applied first |
| `30E/360` | European. Both dates use a maximum day of 30 |

The 30/360 variants use 12 months of 30 days. Their endpoint rules are directional, so swapping dates can change the magnitude.

## Calendars

Business-day functions default to `"weekends"`. Choose `"none"` for every day, `"TARGET"` for euro settlement, or `"US-Settlement"` for US settlement. A custom calendar can add closures and exceptional openings to a base, for example `{ base: "TARGET", holidays: ["2024-03-28"], businessDays: ["2024-03-30"] }`. Overrides apply to the supplied object alone. Each date may appear on one side.

- `addDays(date, days)` and `addMonths(date, months, endOfMonth?)` move by calendar units. Month shifts clamp to the destination month. Pass `true` to carry forward a month-end anchor.
- `isBusinessDay(date, calendar?)` checks one date. `advanceBusinessDays(date, days, calendar?, convention?)` counts from the next or previous day. A zero offset applies the convention.
- `businessDaysBetween(start, end, calendar?, includeFirst?, includeLast?)` includes the first endpoint and excludes the last by default. Reversing the direction counts backwards from the new first endpoint.
- `endOfMonth(date, calendar?)` returns the final calendar day by default and the last open day with a calendar. `isEndOfMonth` includes later holidays in that month.
- `adjust(date, convention?, calendar?)` accepts `following` (default), `preceding`, `modifiedFollowing`, `modifiedPreceding`, `halfMonthModifiedFollowing`, `nearest` and `unadjusted`. Modified rules reverse direction on a month change. The half-month rule also protects the 15th. Nearest breaks ties forward.

## Coupon boundaries

`schedule` includes the start and maturity. The default `direction` is `"backward"`, anchored at maturity. Choose `"forward"` to anchor at the start. Set `firstDate` and `nextToLastDate` inside the interval to control short or long stubs. Regular periods use positive integer `tenorMonths`. The default `convention` is `"unadjusted"`, and `terminationConvention` defaults to it.

With `endOfMonth: true`, a month-end anchor moves regular dates to the ends of their months before business-day adjustment. Explicit stub dates keep their specified day and receive the business-day adjustment. This follows the [upstream schedule tests](https://github.com/lballabio/QuantLib/blob/master/test-suite/schedule.cpp). QuantLib 1.44.1 can also shift explicit stubs to month-end. The generated reference cases cover regular month-end schedules and explicit stubs separately.

Both stub dates use `convention`, even when `terminationConvention` differs. If a regular coupon rolls onto or past an adjusted stub, the schedule keeps the stub and omits that regular coupon. For example, an explicit May 30 penultimate date takes priority over a regular date shifted from May 28 to May 31.

The calendar rules follow QuantLib’s [TARGET](https://github.com/lballabio/QuantLib/blob/master/ql/time/calendars/target.cpp) and [US settlement](https://github.com/lballabio/QuantLib/blob/master/ql/time/calendars/unitedstates.cpp) conventions. Use holiday overrides for additional closures in a specific market.
