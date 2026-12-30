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

/** Amounts allocated to this installment, in its currency's minor units. */
export interface ServicedRepaymentRow extends RepaymentRow {
  principalPaidMinor: number | bigint;
  interestPaidMinor: number | bigint;
  paidMinor?: number | bigint;
  outstandingMinor?: number | bigint;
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
  if (typeof value === "bigint") {
    if (value >= 0n) return value;
  } else if (Number.isSafeInteger(value) && value >= 0) return BigInt(value);
  throw new RangeError(`${name} must be a nonnegative safe integer or bigint`);
}

export interface RepaymentBalance {
  currencyCode: string;
  decimalPlaces: number;
  scheduled: RepaymentSchedule;
  paid: RepaymentSchedule;
  outstanding: RepaymentSchedule;
}

function currency(row: RepaymentRow): number {
  if (typeof row.currencyCode !== "string" || !/^[A-Z]{3}$/.test(row.currencyCode))
    throw new RangeError("currencyCode must be three uppercase letters");
  return integer(row.decimalPlaces, "decimalPlaces", 0, 6);
}

function validateTotal(row: RepaymentRow, total: bigint): void {
  if (row.totalMinor !== undefined && minor(row.totalMinor, "totalMinor") !== total)
    throw new RangeError("totalMinor must equal principalMinor plus interestMinor");
}

type Payments = Map<string, Pick<RepaymentTotals, "principalMinor" | "interestMinor">>;

function add(payments: Payments, date: string, principal: bigint, interest: bigint): void {
  const previous = payments.get(date);
  if (previous) {
    previous.principalMinor += principal;
    previous.interestMinor += interest;
  } else {
    payments.set(validateDate(date), {
      principalMinor: principal,
      interestMinor: interest,
    });
  }
}

function schedule(
  currencyCode: string,
  decimalPlaces: number,
  payments: Payments,
  dates: readonly string[],
  subtract?: Payments,
): RepaymentSchedule {
  let principalMinor = 0n;
  let interestMinor = 0n;
  const cashflows = dates.map((date) => {
    const payment = payments.get(date)!;
    const applied = subtract?.get(date);
    const principal = applied ? payment.principalMinor - applied.principalMinor : payment.principalMinor;
    const interest = applied ? payment.interestMinor - applied.interestMinor : payment.interestMinor;
    principalMinor += principal;
    interestMinor += interest;
    const totalMinor = principal + interest;
    // Convert once at the currency scale, even for totals above Number.MAX_SAFE_INTEGER.
    const amount = finite(Number(`${totalMinor}e-${decimalPlaces}`), "repayment amount");
    return { date, amount, principalMinor: principal, interestMinor: interest, totalMinor };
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

/** Combine scheduled receipts in one currency, keeping exact minor units until valuation. */
export function repaymentCashflows(rows: Iterable<RepaymentRow>): RepaymentSchedule {
  const payments: Payments = new Map();
  let currencyCode: string | undefined;
  let decimalPlaces = 0;
  for (const row of rows) {
    if (currencyCode === undefined) {
      decimalPlaces = currency(row);
      currencyCode = row.currencyCode;
    } else if (row.currencyCode !== currencyCode || row.decimalPlaces !== decimalPlaces) {
      throw new RangeError("All repayments must share a currencyCode and decimalPlaces");
    }
    const principal = minor(row.principalMinor, "principalMinor");
    const interest = minor(row.interestMinor, "interestMinor");
    validateTotal(row, principal + interest);
    add(payments, row.dueDate, principal, interest);
  }
  if (currencyCode === undefined) throw new RangeError("Expected at least one repayment");
  return schedule(currencyCode, decimalPlaces, payments, [...payments.keys()].sort());
}

/** Group installment balances by currency and due date. Paid amounts follow the
 * due date they were applied to, independently of the transfer date. */
export function repaymentBalances(rows: Iterable<ServicedRepaymentRow>): RepaymentBalance[] {
  const groups = new Map<string, { decimalPlaces: number; scheduled: Payments; paid: Payments }>();
  for (const row of rows) {
    const { currencyCode, dueDate } = row;
    let group = groups.get(currencyCode);
    if (!group) {
      group = { decimalPlaces: currency(row), scheduled: new Map(), paid: new Map() };
      groups.set(currencyCode, group);
    } else if (row.decimalPlaces !== group.decimalPlaces) {
      throw new RangeError("All repayments in a currency must share decimalPlaces");
    }
    const principal = minor(row.principalMinor, "principalMinor");
    const interest = minor(row.interestMinor, "interestMinor");
    const total = principal + interest;
    validateTotal(row, total);
    const paidPrincipal = minor(row.principalPaidMinor, "principalPaidMinor");
    const paidInterest = minor(row.interestPaidMinor, "interestPaidMinor");
    if (paidPrincipal > principal || paidInterest > interest)
      throw new RangeError("Paid principal and interest must each fit their scheduled amount");
    const paid = paidPrincipal + paidInterest;
    if (row.paidMinor !== undefined && minor(row.paidMinor, "paidMinor") !== paid)
      throw new RangeError("paidMinor must equal the allocated principal plus interest");
    if (
      row.outstandingMinor !== undefined &&
      minor(row.outstandingMinor, "outstandingMinor") !== total - paid
    )
      throw new RangeError("outstandingMinor must equal the scheduled amount less payments");
    add(group.scheduled, dueDate, principal, interest);
    add(group.paid, dueDate, paidPrincipal, paidInterest);
  }
  return [...groups.keys()].sort().map((currencyCode) => {
    const group = groups.get(currencyCode)!;
    const dates = [...group.scheduled.keys()].sort();
    const { decimalPlaces } = group;
    return {
      currencyCode,
      decimalPlaces,
      scheduled: schedule(currencyCode, decimalPlaces, group.scheduled, dates),
      paid: schedule(currencyCode, decimalPlaces, group.paid, dates),
      outstanding: schedule(currencyCode, decimalPlaces, group.scheduled, dates, group.paid),
    };
  });
}
