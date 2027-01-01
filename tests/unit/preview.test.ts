import { describe, expect, it } from "vitest";
import { previewDiscount, saferDiscount, type DiscountRequest, type Shop } from "../../src/preview/discount.ts";
import { previewPriceChange } from "../../src/preview/price-change.ts";
import type { ActiveDiscount, Product } from "../../src/preview/prices.ts";
import { previewRefund } from "../../src/preview/refund.ts";

const item = (id: string, values: Partial<Product> = {}): Product => ({ id, priceCents: 1000, costCents: 600, stock: 10, unitsSold30d: 30, ...values });
const shop = (products: Product[], activeDiscounts: ActiveDiscount[] = []): Shop => ({ products: new Map(products.map((p) => [p.id, p])), activeDiscounts });
const request = (values: Partial<DiscountRequest> = {}): DiscountRequest => ({ productIds: ["a"], bps: 2000, maxUnits: null, durationDays: 7, ...values });

describe("discounts", () => {
  it("selling at exactly cost is not below cost, but cannot break even", () => {
    const preview = previewDiscount(request({ bps: 4000 }), shop([item("a")]));
    expect(preview.belowCost).toEqual([]);
    expect(preview.breakEven).toMatchObject({ profitAfterCents: 0, timesHundredths: null });
  });

  it("zero stock gives nothing away, but still reports a price below cost", () => {
    const preview = previewDiscount(request({ bps: 5000 }), shop([item("a", { stock: 0 })]));
    expect(preview).toMatchObject({ maximumCents: 0, usualPaceCents: 0, profitLeftCents: 0, belowCost: ["a"] });
  });

  it("the usual pace rounds units down and never passes the stock", () => {
    const pace = (values: Partial<Product>, durationDays: number | null) =>
      previewDiscount(request({ durationDays }), shop([item("a", values)])).usualPaceCents / 200;
    expect(pace({ unitsSold30d: 8 }, 7)).toBe(1);
    expect(pace({ unitsSold30d: 100 }, 7)).toBe(10);
    expect(pace({ unitsSold30d: 4 }, 60)).toBe(8);
  });

  it("uses 30 days when there is no end date, and says so", () => {
    expect(previewDiscount(request({ durationDays: null }), shop([item("a", { unitsSold30d: 9 })]))).toMatchObject({ usualPaceDays: 30, usualPaceCents: 9 * 200 });
  });

  it("gives a shared cap to the biggest discount first, and to the first ID on a tie", () => {
    const products = [item("a", { costCents: 100 }), item("b", { costCents: 700 }), item("c", { priceCents: 2000, stock: 3 })];
    const preview = previewDiscount(request({ productIds: ["b", "c", "a"], maxUnits: 5 }), shop(products));
    expect(preview.maximumCents).toBe(3 * 400 + 2 * 200);
    expect(preview.profitLeftCents).toBe(3 * 1000 + 2 * 700);
  });

  it("leaves unknown costs out of the profit, and names them", () => {
    const preview = previewDiscount(request({ productIds: ["a", "b"] }), shop([item("a"), item("b", { costCents: null })]));
    expect(preview).toMatchObject({ profitLeftCents: 10 * 200, maximumCents: 20 * 200, costUnknown: ["b"], belowCost: [] });
  });

  it("a recorded cost of zero is not an unknown cost", () => {
    expect(previewDiscount(request(), shop([item("a", { costCents: 0 })]))).toMatchObject({ costUnknown: [], profitLeftCents: 8000 });
  });

  it("on a product already on sale, counts the full discount but uses the best price for profit", () => {
    const active = [{ bps: 3000, productIds: ["a"] }, { bps: 9000, productIds: ["other"] }];
    const smaller = previewDiscount(request({ bps: 2000 }), shop([item("a")], active));
    expect(smaller).toMatchObject({ maximumCents: 2000, profitLeftCents: 10 * 100, breakEven: null });
    const larger = previewDiscount(request({ bps: 3500 }), shop([item("a")], active));
    expect(larger).toMatchObject({ maximumCents: 3500, profitLeftCents: 10 * 50, breakEven: { profitBeforeCents: 100, timesHundredths: 200 } });
  });
});

describe("safer option", () => {
  const offer = (values: Partial<DiscountRequest>, product: Partial<Product> = {}, active: ActiveDiscount[] = []) =>
    saferDiscount(request(values), shop([item("a", product)], active))?.bps ?? null;

  it("never passes 30% or the discount that was asked for", () => {
    expect(offer({ bps: 9000 }, { costCents: 0 })).toBe(3000);
    expect(offer({ bps: 2300 }, { costCents: 0 })).toBe(2000);
  });
  it("allows a price exactly at cost", () => { expect(offer({ bps: 9000 }, { costCents: 750 })).toBe(2500); });
  it("offers nothing when even 5% is too much, or no cost is known", () => {
    expect(offer({ bps: 9000 }, { costCents: 951 })).toBeNull();
    expect(offer({ bps: 400 })).toBeNull();
    expect(offer({ bps: 9000 }, { costCents: null })).toBeNull();
  });
  it("offers nothing when a sale already running is below cost", () => {
    expect(offer({ bps: 9000 }, {}, [{ bps: 5000, productIds: ["a"] }])).toBeNull();
  });
});

describe("price changes", () => {
  it("uses what customers pay while a sale is running", () => {
    const preview = previewPriceChange(item("a"), 800, [{ bps: 3000, productIds: ["a"] }]);
    expect(preview).toMatchObject({ beforeCents: 700, afterCents: 560, belowCost: ["a"], profitChangeCents: 10 * -140, breakEven: { timesHundredths: null } });
  });
  it("keeps the profit change when the cost is unknown, because it does not depend on cost", () => {
    expect(previewPriceChange(item("a", { costCents: null }), 900, [])).toMatchObject({
      profitBeforeCents: null, profitAfterCents: null, profitChangeCents: -1000, breakEven: null, costUnknown: ["a"], belowCost: [],
    });
  });
  it("shows plain zero, not minus zero, when nothing usually sells", () => {
    expect(Object.is(previewPriceChange(item("a", { unitsSold30d: 0 }), 900, []).profitChangeCents, 0)).toBe(true);
  });
});

it("a refund shows what is left on the order and today's total", () => {
  expect(previewRefund({ id: "o5", totalCents: 2900, refundedCents: 1000 }, 1900, 14_500)).toEqual({
    type: "refund", amountCents: 1900, leftOnOrderCents: 1900, todayBeforeCents: 14_500, todayAfterCents: 16_400,
  });
});

describe("bad input stops the preview", () => {
  it.each<[string, () => unknown]>([
    ["an unknown product", () => previewDiscount(request({ productIds: ["zz"] }), shop([item("a")]))],
    ["a negative cap", () => previewDiscount(request({ maxUnits: -1 }), shop([item("a")]))],
    ["half a day", () => previewDiscount(request({ durationDays: 0.5 }), shop([item("a")]))],
    ["over 100%", () => previewDiscount(request({ bps: 10_001 }), shop([item("a")]))],
    ["negative stock", () => previewDiscount(request(), shop([item("a", { stock: -1 })]))],
    ["a decimal cost", () => previewDiscount(request(), shop([item("a", { costCents: 1.5 })]))],
    ["a total too large to be exact", () => previewDiscount(request({ bps: 1000 }), shop([item("a", { priceCents: 1e11, stock: 1e6 })]))],
    ["a price that is not a number", () => previewPriceChange(item("a"), NaN, [])],
    ["a negative refund", () => previewRefund({ id: "o", totalCents: 100, refundedCents: 0 }, -1, 0)],
  ])("%s", (_name, work) => { expect(work).toThrow(); });
});
