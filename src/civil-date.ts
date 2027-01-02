export const DAY = 86_400_000;
export const MIN = Date.UTC(1901, 0, 1);
export const MAX = Date.UTC(2199, 11, 31);

export function format(date: Date): string {
  if (!(+date >= MIN && +date <= MAX)) {
    throw new RangeError("Date must be between 1901-01-01 and 2199-12-31");
  }
  return date.toISOString().slice(0, 10);
}

export function parse(date: string): Date {
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new RangeError("Expected a date in YYYY-MM-DD format");
  }
  const result = new Date(date);
  if (!Number.isFinite(+result) || format(result) !== date) {
    throw new RangeError(`Invalid calendar date: ${date}`);
  }
  return result;
}
