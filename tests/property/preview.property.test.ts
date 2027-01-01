import * as fc from "fast-check";
import { expect, it } from "vitest";
import { previewDiscount, type DiscountRequest } from "../../src/preview/discount.ts";
import type { Product } from "../../src/preview/prices.ts";

const products = fc
  .array(
    fc.record({
      priceCents: fc.integer({ min: 1, max: 20_000 }),
      costCents: fc.option(fc.integer({ min: 0, max: 20_000 }), { nil: null }),
      stock: fc.integer({ min: 0, max: 5 }),
      unitsSold30d: fc.integer({ min: 0, max: 60 }),
    }),
    { minLength: 1, maxLength: 4 },
  )
  .map((items) => items.map((item, i): Product => ({ id: `x${i}`, ...item })));
const bps = fc.integer({ min: 1, max: 10_000 });
const cap = fc.option(fc.integer({ min: 1, max: 12 }), { nil: null });
const days = fc.option(fc.integer({ min: 1, max: 60 }), { nil: null });

const shopOf = (items: Product[]) => ({ products: new Map(items.map((p) => [p.id, p])), activeDiscounts: [] });
const all = (items: Product[], rest: Omit<DiscountRequest, "productIds">): DiscountRequest => ({ productIds: items.map((p) => p.id), ...rest });

/** Tries every way to sell. Written separately, so a mistake cannot hide in both. */
function bruteForce(items: readonly Product[], rate: number, left: number): number {
  const [first, ...rest] = items;
  if (!first) return 0;
  const each = Number((BigInt(first.priceCents) * BigInt(rate)) / 10_000n);
  let best = 0;
  for (let sold = 0; sold <= Math.min(first.stock, left); sold++) best = Math.max(best, sold * each + bruteForce(rest, rate, left - sold));
  return best;
}

it("the maximum matches trying every way to sell", async () => {
  await fc.assert(fc.property(products, bps, cap, (items, rate, maxUnits) => {
    const { maximumCents } = previewDiscount(all(items, { bps: rate, maxUnits, durationDays: 7 }), shopOf(items));
    expect(maximumCents).toBe(bruteForce(items, rate, maxUnits ?? Infinity));
  }));
});

it("the usual pace never costs more than the maximum", async () => {
  await fc.assert(fc.property(products, bps, cap, days, (items, rate, maxUnits, durationDays) => {
    const preview = previewDiscount(all(items, { bps: rate, maxUnits, durationDays }), shopOf(items));
    expect(preview.usualPaceCents).toBeLessThanOrEqual(preview.maximumCents);
  }));
});

it("a larger discount never looks cheaper, and never sells fewer products below cost", async () => {
  await fc.assert(fc.property(products, bps, bps, cap, (items, one, two, maxUnits) => {
    const at = (rate: number) => previewDiscount(all(items, { bps: rate, maxUnits, durationDays: 7 }), shopOf(items));
    const [small, large] = [at(Math.min(one, two)), at(Math.max(one, two))];
    expect(large.maximumCents).toBeGreaterThanOrEqual(small.maximumCents);
    expect(large.belowCost).toEqual(expect.arrayContaining([...small.belowCost]));
  }));
});

it("the order of products, or repeating one, changes nothing", async () => {
  await fc.assert(fc.property(products, bps, cap, (items, rate, maxUnits) => {
    const request = all(items, { bps: rate, maxUnits, durationDays: 7 });
    const shuffled = [...request.productIds, ...request.productIds].reverse();
    expect(previewDiscount({ ...request, productIds: shuffled }, shopOf(items))).toEqual(previewDiscount(request, shopOf(items)));
  }));
});

it("the break-even figure is enough, and 0.01 less is not", async () => {
  await fc.assert(fc.property(products, bps, (items, rate) => {
    const { breakEven, prices } = previewDiscount(all(items, { bps: rate, maxUnits: null, durationDays: 7 }), shopOf(items));
    if (!breakEven || breakEven.timesHundredths === null) return;
    const { timesHundredths, profitAfterCents, profitBeforeCents } = breakEven;
    expect(timesHundredths * profitAfterCents).toBeGreaterThanOrEqual(profitBeforeCents * 100);
    expect((timesHundredths - 1) * profitAfterCents).toBeLessThan(profitBeforeCents * 100);
    // It is the worst product, so it is enough for every other price that goes down.
    for (const p of prices) {
      if (p.afterCents < p.beforeCents && p.profitBeforeCents !== null && p.profitAfterCents !== null) {
        expect(timesHundredths * p.profitAfterCents).toBeGreaterThanOrEqual(p.profitBeforeCents * 100);
      }
    }
  }));
});
