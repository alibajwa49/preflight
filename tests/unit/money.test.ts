import { describe, expect, it } from "vitest";
import { discountedPriceCents, unitDiscountCents } from "../../src/preview/money.ts";

describe("discount rounding", () => {
  it("rounds the discount down: 33.33% off $33.99 is $22.67", () => {
    expect(unitDiscountCents(3399, 3333)).toBe(1132);
    expect(discountedPriceCents(3399, 3333)).toBe(2267);
  });

  it.each([
    [1, 9999, 1],
    [1, 10_000, 0],
    [100, 0, 100],
    [0, 5000, 0],
  ])("%i cents at %i bps becomes %i cents", (price, bps, expected) => {
    expect(discountedPriceCents(price, bps)).toBe(expected);
  });
});

describe("bad input stops the calculation", () => {
  it.each([-1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1])("rejects a price of %s", (price) => {
    expect(() => discountedPriceCents(price, 1000)).toThrow(RangeError);
  });

  it.each([-1, 10_001, 12.5, NaN])("rejects %s bps", (bps) => {
    expect(() => discountedPriceCents(1000, bps)).toThrow(RangeError);
  });

  it("rejects a price too large to multiply exactly", () => {
    expect(() => discountedPriceCents(Number.MAX_SAFE_INTEGER, 2)).toThrow(RangeError);
  });
});
