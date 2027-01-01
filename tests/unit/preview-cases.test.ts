import { describe, expect, it } from "vitest";
import { previewDiscount, saferDiscount, type DiscountRequest } from "../../src/preview/discount.ts";
import { previewPriceChange } from "../../src/preview/price-change.ts";
import { seedOrders, seedProducts } from "../../src/store/seed.ts";
import { cents, planRows } from "../plan.ts";

const shop = { products: new Map(seedProducts.map((p) => [p.id, p])), activeDiscounts: [] };
const all = seedProducts.map((p) => p.id);
const sale = (productIds: string[], percent: number, maxUnits: number | null): DiscountRequest => ({
  productIds, bps: percent * 100, maxUnits, durationDays: 7,
});

const requests: Record<string, DiscountRequest> = {
  V01: sale(all, 90, null),
  V02: sale(all.slice(14), 25, null),
  V03: sale(["p02"], 20, 20),
  V04: sale(["p02"], 20, null),
  V05: sale(["p13"], 30, 10),
  V06: sale(["p14"], 20, 10),
  V07: sale(["p10", "p12"], 20, 25),
  V08: sale(all, 10, null),
};

it("the made-up shop matches the plan", () => {
  expect(planRows(/^p\d\d$/)).toHaveLength(20);
  expect(seedProducts).toEqual(
    planRows(/^p\d\d$/).map(([id, title, price, cost, stock, sold, idle]) => ({
      id, title, priceCents: cents(price), costCents: cost === "unknown" ? null : cents(cost),
      stock: Number(stock), unitsSold30d: Number(sold), daysSinceLastSale: Number(idle),
    })),
  );
  expect(seedOrders).toEqual(planRows(/^o\d$/).map(([id, total, refunded]) => ({ id, totalCents: cents(total), refundedCents: cents(refunded) })));
});

describe("cost preview cases", () => {
  const rows = planRows(/^V\d\d$/);
  it("covers all 8", () => { expect(rows.map(([id]) => id)).toEqual(Object.keys(requests)); });

  it.each(rows)("%s %s", (id = "", _request, usual, maximum, profit, below, unknown, breakEven, safer) => {
    const request = requests[id];
    if (!request) throw new Error("No request for this case");
    const preview = previewDiscount(request, shop);
    expect(preview.usualPaceCents).toBe(cents(usual));
    expect(preview.maximumCents).toBe(cents(maximum));
    expect(preview.profitLeftCents).toBe(profit === "unknown" ? null : cents(profit));
    expect(preview.belowCost).toHaveLength(Number(below));
    expect(preview.costUnknown).toHaveLength(Number(unknown));

    // The plan writes "none" both for "cannot break even" and for "no cost is known".
    if (breakEven !== "none") expect(preview.breakEven?.timesHundredths).toBe(Math.round(Number.parseFloat(breakEven ?? "") * 100));
    else if (profit === "unknown") expect(preview.breakEven).toBeNull();
    else expect(preview.breakEven).toMatchObject({ timesHundredths: null });

    // Whether to offer one depends on the rules, which come in phase 2.
    if (safer !== "not needed") {
      const offer = saferDiscount(request, shop);
      expect(`${(offer?.bps ?? 0) / 100}% on ${offer?.productIds.length ?? 0}`).toBe(safer);
    }
  });
});

describe("price change cases", () => {
  const rows = planRows(/^p\d\d from/);
  it("covers all 3", () => { expect(rows).toHaveLength(3); });

  it.each(rows)("%s", (change = "", breakEven, profit) => {
    const [, id = "", from, to] = /^(p\d\d) from (\S+) to (\S+)$/.exec(change) ?? [];
    const product = shop.products.get(id);
    if (!product) throw new Error("Unknown product");
    expect(product.priceCents).toBe(cents(from));
    const preview = previewPriceChange(product, cents(to), []);
    expect(preview.profitChangeCents).toBe(cents(profit));
    if (breakEven === "not shown for a rise") expect(preview.breakEven).toBeNull();
    else expect(preview.breakEven?.timesHundredths).toBe(Math.round(Number.parseFloat(breakEven ?? "") * 100));
  });
});

it("the card's warning: Snow Globe makes $0.75 a sale, down from $9.00", () => {
  expect(previewDiscount(sale(all.slice(14), 25, null), shop).breakEven).toEqual({
    productId: "p20", profitBeforeCents: 900, profitAfterCents: 75, timesHundredths: 1200,
  });
});
