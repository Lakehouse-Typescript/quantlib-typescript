import assert from "node:assert/strict";
import test from "node:test";
import { flatCurve, presentValue, repaymentCashflows, schedule } from "../dist/index.js";

const payment = {
  dueDate: "2026-02-28",
  currencyCode: "USD",
  decimalPlaces: 2,
  principalMinor: 10_000,
  interestMinor: 300,
  totalMinor: 10_300,
};

test("Fineract monthly principal and interest follow the original month-end anchor", () => {
  for (const [year, february] of [
    [2024, 29],
    [2026, 28],
  ]) {
    const start = `${year}-01-31`;
    const dueDates = [`${year}-02-${february}`, `${year}-03-31`, `${year}-04-30`];
    const dates = schedule({
      start,
      end: dueDates[2],
      tenorMonths: 1,
      direction: "forward",
      endOfMonth: true,
    });
    assert.deepEqual(dates, [start, ...dueDates]);
    const rows = dueDates.map((dueDate, i) =>
      Object.freeze({
        ...payment,
        dueDate,
        period: i + 1,
        fromDate: dates[i],
        balanceMinor: (2 - i) * 10_000,
        principalPaidMinor: i === 0 ? 10_000 : 0,
        interestPaidMinor: i === 0 ? 300 : 0,
        outstandingMinor: i === 0 ? 0 : 10_300,
      }),
    );
    const report = repaymentCashflows(rows);
    assert.deepEqual(report, {
      currencyCode: "USD",
      decimalPlaces: 2,
      principalMinor: 30_000n,
      interestMinor: 900n,
      totalMinor: 30_900n,
      cashflows: dueDates.map((date) => ({
        date,
        amount: 103,
        principalMinor: 10_000n,
        interestMinor: 300n,
        totalMinor: 10_300n,
      })),
    });
    const curve = flatCurve(start, 0);
    assert.equal(presentValue(report.cashflows, curve), 309);
    assert.equal(presentValue(report.cashflows, curve, dueDates[0]), 206);
    assert.equal(presentValue(report.cashflows, curve, dueDates[2]), 0);
  }
});

test("aggregate an unordered stream in exact minor units before converting to currency units", () => {
  const row = { currencyCode: "KWD", decimalPlaces: 3, principalMinor: 1, interestMinor: 2n };
  function* payments() {
    yield { ...row, dueDate: "2026-04-30" };
    yield { ...row, dueDate: "2026-03-31", principalMinor: 9_007_199_254_740_993n };
    yield { ...row, dueDate: "2026-04-30", interestMinor: 5 };
  }
  const report = repaymentCashflows(payments());
  assert.equal(report.totalMinor, 9_007_199_254_741_004n);
  assert.deepEqual(report.cashflows, [
    {
      date: "2026-03-31",
      amount: 9_007_199_254_740.995,
      principalMinor: 9_007_199_254_740_993n,
      interestMinor: 2n,
      totalMinor: 9_007_199_254_740_995n,
    },
    { date: "2026-04-30", amount: 0.009, principalMinor: 2n, interestMinor: 7n, totalMinor: 9n },
  ]);
  assert.equal(
    repaymentCashflows([{ ...payment, currencyCode: "JPY", decimalPlaces: 0 }]).cashflows[0].amount,
    10_300,
  );
});

test("reject incompatible currencies, unsafe components and inconsistent reported totals", () => {
  assert.throws(() => repaymentCashflows([]), /at least one/);
  for (const change of [{ currencyCode: "EUR" }, { decimalPlaces: 3 }])
    assert.throws(() => repaymentCashflows([payment, { ...payment, ...change }]), /share/);
  for (const [change, pattern] of [
    [{ currencyCode: "usd" }, /currencyCode/],
    [{ decimalPlaces: 7 }, /decimalPlaces/],
    [{ decimalPlaces: 1.5 }, /decimalPlaces/],
    [{ dueDate: "2026-02-29" }, /date/],
    [{ interestMinor: undefined }, /interestMinor/],
    [{ interestMinor: -1n }, /interestMinor/],
    [{ principalMinor: 0.5 }, /principalMinor/],
    [{ principalMinor: 2 ** 53 }, /principalMinor/],
    [{ principalMinor: 10n ** 320n, totalMinor: undefined }, /finite/],
    [{ totalMinor: 10_299 }, /totalMinor/],
  ])
    assert.throws(() => repaymentCashflows([{ ...payment, ...change }]), pattern);
  assert.throws(() => repaymentCashflows([payment, { ...payment, totalMinor: 1n }]), /totalMinor/);
});

test("reuse each discount only within one valuation and retain small offsetting payments", () => {
  const date = payment.dueDate;
  const other = "2026-03-31";
  const referenceDate = "2026-01-31";
  const calls = [];
  let factor = 1;
  const curve = {
    referenceDate,
    discount(day) {
      calls.push(day);
      return day === referenceDate ? 1 : factor;
    },
  };
  const flows = [
    { date, amount: 1e16 },
    { date: other, amount: 1 },
    { date, amount: -1e16 },
    { date: referenceDate, amount: -300 },
  ];
  assert.equal(presentValue(flows, curve), 1);
  assert.deepEqual(calls, [date, other, referenceDate]);
  factor = 0.5;
  assert.equal(presentValue(flows, curve), 0.5);
  assert.throws(() => presentValue([...flows, { date, amount: NaN }], curve), /finite/);
  assert.throws(() => presentValue([{ date: "2025-02-29", amount: 0 }], curve), /date/);
});
