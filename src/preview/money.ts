/**
 * Money is always a whole number of cents, and percentages are basis points
 * (20% is 2000). Bad input throws: a wrong amount must stop the action.
 */

const BPS_SCALE = 10_000;

export function assertCents(value: number, name = "amount"): void {
  // Above MAX_SAFE_INTEGER, JavaScript silently skips whole numbers.
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`${name} must be a whole number of cents, zero or more`);
  }
}

function assertBps(bps: number): void {
  if (!Number.isInteger(bps) || bps < 0 || bps > BPS_SCALE) {
    throw new RangeError(`bps must be a whole number from 0 to ${BPS_SCALE}`);
  }
}

/** floor(price * bps / 10000), without ever holding a fractional number. */
export function unitDiscountCents(priceCents: number, bps: number): number {
  assertCents(priceCents, "price");
  assertBps(bps);
  const scaled = priceCents * bps;
  assertCents(scaled, "price * bps");
  return (scaled - (scaled % BPS_SCALE)) / BPS_SCALE;
}

export function discountedPriceCents(priceCents: number, bps: number): number {
  return priceCents - unitDiscountCents(priceCents, bps);
}
