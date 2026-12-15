/**
 * Exact arithmetic for money. Nothing here uses fractional floats:
 *   money      -> integer cents
 *   quantities -> integer thousandths of a unit ("milli")
 *   rates      -> integer basis points (2000 = 20%)
 */

export class PricingError extends Error {
  override name = "PricingError";
}

export function assertInteger(value: number, label: string): void {
  if (!Number.isSafeInteger(value)) {
    throw new PricingError(`${label} must be a safe integer, got ${value}`);
  }
}

/** (a * b) / divisor, rounded half away from zero so credits mirror charges. */
export function mulDivRound(a: number, b: number, divisor: number): number {
  assertInteger(a, "a");
  assertInteger(b, "b");
  assertInteger(divisor, "divisor");
  if (divisor <= 0) throw new PricingError("divisor must be positive");

  const product = BigInt(a) * BigInt(b);
  const d = BigInt(divisor);
  const magnitude = product < 0n ? -product : product;
  const rounded = (magnitude * 2n + d) / (d * 2n);
  const result = Number(product < 0n ? -rounded : rounded);
  assertInteger(result, "result");
  return result;
}

/** 2.5 -> 2500. Rejects more than 3 decimals instead of silently rounding. */
export function toMilli(quantity: number): number {
  if (!Number.isFinite(quantity)) {
    throw new PricingError(`quantity must be finite, got ${quantity}`);
  }
  const milli = Math.round(quantity * 1000);
  assertInteger(milli, "quantity");
  if (milli / 1000 !== quantity) {
    throw new PricingError(`quantity ${quantity} has more than 3 decimal places`);
  }
  return milli;
}

export function formatCents(cents: number): string {
  assertInteger(cents, "cents");
  const abs = Math.abs(cents);
  const dollars = Math.floor(abs / 100).toLocaleString("en-US");
  return `${cents < 0 ? "-" : ""}$${dollars}.${String(abs % 100).padStart(2, "0")}`;
}
