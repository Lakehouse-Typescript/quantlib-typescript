// JSON adapter shared by the CLI and the independent numerical reference runner.
import * as q from "./index.js";

type RecordInput = Record<string, unknown>;
type CurveSpec = { referenceDate: string; dayCount?: q.DayCount } & (
  | { rate: number; compounding?: q.Compounding }
  | { nodes: q.DiscountNode[]; extrapolate?: boolean }
  | { quotes: q.CurveQuote[]; extrapolate?: boolean }
);

function fields(input: unknown, keys: string): asserts input is RecordInput {
  if (!input || typeof input !== "object" || Array.isArray(input))
    throw new TypeError("expected a JSON object");
  const allowed = keys.split(" ");
  for (const [key, value] of Object.entries(input)) {
    if (!allowed.includes(key)) throw new RangeError(`unknown field "${key}"`);
    if (value === null) throw new TypeError(`expected a value for ${key}`);
    if (key === "calendar" && typeof value === "object") fields(value, "base holidays businessDays");
    if (key === "barrier" || (key === "payoff" && typeof value === "object"))
      fields(value, "direction knock level");
    if (key === "surface" || (key === "volatility" && typeof value === "object"))
      fields(value, "times strikes volatilities extrapolate");
    if (key === "positions" && Array.isArray(value))
      for (const item of value) fields(item, "id quantity type strike time volatility");
    if (key === "scenarios" && Array.isArray(value))
      for (const item of value)
        fields(item, "name spotChange volatilityShift rateShift dividendShift elapsed");
    if (key === "nodes" && Array.isArray(value)) for (const item of value) fields(item, "date discount");
    if (key === "quotes" && Array.isArray(value))
      for (const item of value)
        fields(
          item,
          item?.type === "swap" ? "type schedule rate dayCount" : "type start maturity rate dayCount",
        );
  }
}

function curve(spec: CurveSpec): q.YieldCurve {
  if (!spec || typeof spec !== "object" || Array.isArray(spec))
    throw new TypeError("expected a curve object");
  const { referenceDate, dayCount } = spec;
  if ("rate" in spec) {
    fields(spec, "referenceDate dayCount rate compounding");
    return q.flatCurve(referenceDate, spec.rate, dayCount, spec.compounding);
  }
  if ("quotes" in spec) {
    fields(spec, "referenceDate dayCount quotes extrapolate");
    return q.bootstrapCurve(referenceDate, spec.quotes, dayCount, spec.extrapolate);
  }
  fields(spec, "referenceDate dayCount nodes extrapolate");
  return q.discountCurve(referenceDate, spec.nodes, dayCount, spec.extrapolate);
}

function command<T>(keys: string, fn: (input: T) => unknown) {
  return (input: unknown) => {
    fields(input, keys);
    return fn(input as T);
  };
}

const option = "type spot strike time rate dividendYield";
const forward = "type forward strike time discount";
const schedule =
  "start end tenorMonths direction calendar convention terminationConvention endOfMonth firstDate nextToLastDate";
const bond = "schedule couponRate faceAmount redemption dayCount paymentConvention calendar frequency";
const swap =
  "type notional fixedRate fixedSchedule floatingSchedule fixedDayCount floatingDayCount spread fixings calendar paymentConvention";
const rateModel = "model volatility displacement volatilityDayCount";
function interest<T>(
  keys: string,
  fn: (terms: T, discount: q.YieldCurve, forecast?: q.YieldCurve) => unknown,
) {
  return command("terms curve forecast", (input: { terms: T; curve: CurveSpec; forecast?: CurveSpec }) => {
    fields(input.terms, keys);
    return fn(
      input.terms,
      curve(input.curve),
      input.forecast === undefined ? undefined : curve(input.forecast),
    );
  });
}
function discounts(kind: "nodes" | "quotes" | "rate") {
  const extra = kind === "rate" ? "compounding" : "extrapolate";
  return command(
    `referenceDate dayCount ${kind} dates ${extra}`,
    ({ dates, ...spec }: CurveSpec & { dates: string[] }) => {
      if (!(kind in spec)) throw new TypeError(`expected ${kind}`);
      if (!Array.isArray(dates)) throw new TypeError("expected dates array");
      return dates.map(curve(spec).discount);
    },
  );
}

const commands = {
  pricePortfolio: command("spot rate dividendYield shares positions scenarios", q.pricePortfolio),
  blackScholes: command(option + " volatility", q.blackScholes),
  impliedVolatility: command(option + " price", q.impliedVolatility),
  digitalOption: command(option + " volatility payoff cash", q.digitalOption),
  black76: command(forward + " volatility displacement", q.black76),
  black76ImpliedVolatility: command(forward + " price displacement", q.black76ImpliedVolatility),
  bachelier: command(forward + " volatility", q.bachelier),
  bachelierImpliedVolatility: command(forward + " price", q.bachelierImpliedVolatility),
  binomialOption: command(option + " volatility steps method exercise", q.binomialOption),
  geometricAsianOption: command(option + " volatility observations", q.geometricAsianOption),
  barrierOption: command(option + " volatility barrier", q.barrierOption),
  monteCarloOption: command(
    option + " volatility samples observations payoff antithetic controlVariate seed",
    q.monteCarloOption,
  ),
  sabrVolatility: command("time strike forward alpha beta nu rho displacement", q.sabrVolatility),
  blackVarianceSurface: command(
    "surface time strike",
    ({ surface, time, strike }: { surface: q.SurfaceInput; time: number; strike: number }) => {
      const data = q.blackVarianceSurface(surface);
      return { variance: data.variance(time, strike), volatility: data.volatility(time, strike) };
    },
  ),
  yearFraction: command(
    "start end basis",
    ({ start, end, basis }: { start: string; end: string; basis?: q.DayCount }) =>
      q.yearFraction(start, end, basis),
  ),
  adjust: command(
    "date convention calendar",
    ({
      date,
      convention,
      calendar,
    }: {
      date: string;
      convention?: q.BusinessDayConvention;
      calendar?: q.Calendar;
    }) => q.adjust(date, convention, calendar),
  ),
  isBusinessDay: command("date calendar", ({ date, calendar }: { date: string; calendar?: q.Calendar }) =>
    q.isBusinessDay(date, calendar),
  ),
  schedule: command(schedule, q.schedule),
  discountCurve: discounts("nodes"),
  bootstrapCurve: discounts("quotes"),
  flatCurve: discounts("rate"),
  priceBond: command(
    "terms curve settlement",
    ({ terms, curve: spec, settlement }: { terms: q.BondTerms; curve: CurveSpec; settlement?: string }) => {
      fields(terms, bond);
      return q.priceBond(terms, curve(spec), settlement);
    },
  ),
  priceBondFromYield: command(
    "terms yieldRate settlement",
    ({ terms, yieldRate, settlement }: { terms: q.BondTerms; yieldRate: number; settlement: string }) => {
      fields(terms, bond);
      return q.priceBondFromYield(terms, yieldRate, settlement);
    },
  ),
  bondYield: command(
    "terms cleanPrice settlement",
    ({ terms, cleanPrice, settlement }: { terms: q.BondTerms; cleanPrice: number; settlement: string }) => {
      fields(terms, bond);
      return q.bondYield(terms, cleanPrice, settlement);
    },
  ),
  priceSwap: interest(swap, q.priceSwap),
  priceFra: interest("type start end notional fixedRate dayCount", q.priceFra),
  priceCapFloor: interest(
    rateModel + " type schedule strike notional dayCount calendar paymentConvention fixings",
    q.priceCapFloor,
  ),
  priceSwaption: interest(rateModel + " expiry swap", (terms: q.SwaptionTerms, discount, forecast) => {
    fields(terms.swap, swap);
    return q.priceSwaption(terms, discount, forecast);
  }),
  priceEuropean: command(
    "terms curve dividends",
    ({
      terms,
      curve: spec,
      dividends,
    }: {
      terms: Omit<q.EuropeanTerms, "volatility"> & { volatility: number | q.SurfaceInput };
      curve: CurveSpec;
      dividends?: CurveSpec;
    }) => {
      fields(terms, "type spot strike expiry volatility dayCount");
      const volatility =
        typeof terms.volatility === "number" ? terms.volatility : q.blackVarianceSurface(terms.volatility);
      return q.priceEuropean(
        { ...terms, volatility },
        curve(spec),
        dividends === undefined ? undefined : curve(dividends),
      );
    },
  ),
  priceForward: command(
    "terms curve dividends",
    ({
      terms,
      curve: spec,
      dividends,
    }: {
      terms: Parameters<typeof q.priceForward>[0];
      curve: CurveSpec;
      dividends?: CurveSpec;
    }) => {
      fields(terms, "spot strike expiry quantity");
      return q.priceForward(terms, curve(spec), dividends === undefined ? undefined : curve(dividends));
    },
  ),
};

export const modelNames = Object.keys(commands);

export function evaluate(model: unknown, input: unknown): unknown {
  if (typeof model !== "string" || !Object.hasOwn(commands, model))
    throw new RangeError("unknown model, use --help for available models");
  return commands[model as keyof typeof commands](input);
}

export function batch(requests: unknown): unknown[] {
  if (!Array.isArray(requests)) throw new TypeError("batch expects an array of {model, input} requests");
  return requests.map((request: unknown, index) => {
    try {
      fields(request, "model input");
      return evaluate(request.model, request.input);
    } catch (error) {
      throw new Error(`request ${index + 1}: ${error instanceof Error ? error.message : String(error)}`);
    }
  });
}
