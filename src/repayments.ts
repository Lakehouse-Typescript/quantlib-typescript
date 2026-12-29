import type { CashFlow } from "./curves.js";
import { validateDate } from "./dates.js";
import { finite, integer } from "./math.js";

/** Scheduled principal and interest, as returned by Fineract's repaymentRows. */
export interface RepaymentRow {
  dueDate: string;
  currencyCode: string;
  decimalPlaces: number;
  principalMinor: number | bigint;
  interestMinor: number | bigint;
  totalMinor?: number | bigint;
}

interface RepaymentTotals {
  principalMinor: bigint;
  interestMinor: bigint;
  totalMinor: bigint;
}

export interface RepaymentCashFlow extends CashFlow, RepaymentTotals {}

export interface RepaymentSchedule extends RepaymentTotals {
  currencyCode: string;
  decimalPlaces: number;
  cashflows: RepaymentCashFlow[];
}

function minor(value: number | bigint, name: string): bigint {
  if ((typeof value !== "bigint" && !Number.isSafeInteger(value)) || value < 0)
    throw new RangeError(`${name} must be a nonnegative safe integer or bigint`);
  return BigInt(value);
}

/** Combine scheduled receipts in one currency, keeping exact minor units until valuation. */
export function repaymentCashflows(rows: Iterable<RepaymentRow>): RepaymentSchedule {
  const payments = new Map<string, RepaymentTotals>();
  let currencyCode: string | undefined;
  let decimalPlaces = 0;
  for (const row of rows) {
    if (currencyCode === undefined) {
      if (typeof row.currencyCode !== "string" || !/^[A-Z]{3}$/.test(row.currencyCode))
        throw new RangeError("currencyCode must be three uppercase letters");
      currencyCode = row.currencyCode;
      decimalPlaces = integer(row.decimalPlaces, "decimalPlaces", 0, 6);
    } else if (row.currencyCode !== currencyCode || row.decimalPlaces !== decimalPlaces) {
      throw new RangeError("All repayments must share a currencyCode and decimalPlaces");
    }

    const principal = minor(row.principalMinor, "principalMinor");
    const interest = minor(row.interestMinor, "interestMinor");
    const total = principal + interest;
    if (row.totalMinor !== undefined && minor(row.totalMinor, "totalMinor") !== total)
      throw new RangeError("totalMinor must equal principalMinor plus interestMinor");
    const payment = payments.get(row.dueDate);
    if (payment) {
      payment.principalMinor += principal;
      payment.interestMinor += interest;
      payment.totalMinor += total;
    } else {
      payments.set(validateDate(row.dueDate), {
        principalMinor: principal,
        interestMinor: interest,
        totalMinor: total,
      });
    }
  }
  if (currencyCode === undefined) throw new RangeError("Expected at least one repayment");

  let principalMinor = 0n;
  let interestMinor = 0n;
  const cashflows = Array.from(payments.keys())
    .sort()
    .map((date) => {
      const payment = payments.get(date)!;
      principalMinor += payment.principalMinor;
      interestMinor += payment.interestMinor;
      // Convert once at the currency scale, even for totals above Number.MAX_SAFE_INTEGER.
      const amount = finite(Number(`${payment.totalMinor}e-${decimalPlaces}`), "repayment amount");
      return { date, amount, ...payment };
    });
  return {
    currencyCode,
    decimalPlaces,
    principalMinor,
    interestMinor,
    totalMinor: principalMinor + interestMinor,
    cashflows,
  };
}
