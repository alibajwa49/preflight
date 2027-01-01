/**
 * What a discount could cost. These functions report facts and never decide:
 * the rules do that. They never predict extra sales.
 */
import { unitDiscountCents } from "./money.ts";
import {
  assertCount,
  belowCost,
  bestDiscountBps,
  costUnknown,
  priceStep,
  sumCents,
  usualUnits,
  worstBreakEven,
  type ActiveDiscount,
  type BreakEven,
  type PriceStep,
  type Product,
} from "./prices.ts";

/** Used for the usual pace when a discount has no end date. */
const DEFAULT_DAYS = 30;

export interface DiscountRequest {
  readonly productIds: readonly string[];
  readonly bps: number;
  /** One cap shared by every product. null means no cap. */
  readonly maxUnits: number | null;
  /** null means no end date. */
  readonly durationDays: number | null;
}

export interface Shop {
  readonly products: ReadonlyMap<string, Product>;
  readonly activeDiscounts: readonly ActiveDiscount[];
}

export interface DiscountPreview {
  readonly type: "discount";
  /** Discount given if everything eligible sells. */
  readonly maximumCents: number;
  /** Profit left at the maximum, without products of unknown cost. null if none is known. */
  readonly profitLeftCents: number | null;
  /** Discount given at the usual sales pace. */
  readonly usualPaceCents: number;
  readonly usualPaceDays: number;
  readonly belowCost: readonly string[];
  readonly costUnknown: readonly string[];
  readonly breakEven: BreakEven | null;
  readonly prices: readonly PriceStep[];
}

export function previewDiscount(request: DiscountRequest, shop: Shop): DiscountPreview {
  const products = findProducts(request.productIds, shop);
  const days = request.durationDays ?? DEFAULT_DAYS;
  const prices = products.map((product) => {
    const current = bestDiscountBps(product.id, shop.activeDiscounts);
    const { priceCents } = product;
    return priceStep(product, { priceCents, bps: current }, { priceCents, bps: Math.max(current, request.bps) });
  });

  const maximum = shareCap(products, request, (product) => product.stock);
  const usual = shareCap(products, request, (product) => usualUnits(product, days));
  // Counted in full even if a product is already on sale. That can overstate the cost, never understate it.
  const given = (units: ReadonlyMap<string, number>) =>
    sumCents(products.map((product) => unitsOf(units, product.id) * unitDiscountCents(product.priceCents, request.bps)));
  const profits = prices.flatMap((step) =>
    step.profitAfterCents === null ? [] : [unitsOf(maximum, step.productId) * step.profitAfterCents],
  );

  return {
    type: "discount",
    maximumCents: given(maximum),
    profitLeftCents: profits.length === 0 ? null : sumCents(profits),
    usualPaceCents: given(usual),
    usualPaceDays: days,
    belowCost: belowCost(prices),
    costUnknown: costUnknown(prices),
    breakEven: worstBreakEven(prices),
    prices,
  };
}

/** Sorted and without repeats, so the order of a request can never change its result. */
function findProducts(ids: readonly string[], shop: Shop): Product[] {
  return [...new Set(ids)].sort().map((id) => {
    const product = shop.products.get(id);
    if (!product) throw new Error("Unknown product");
    assertCount(product.stock, "stock");
    return product;
  });
}

/** Shares the cap out, largest discount per item first and then by product ID. */
function shareCap(products: readonly Product[], { bps, maxUnits }: DiscountRequest, available: (product: Product) => number) {
  if (maxUnits !== null) assertCount(maxUnits, "unit cap");
  let left = maxUnits ?? Number.MAX_SAFE_INTEGER;
  const units = new Map<string, number>();
  const discount = (product: Product) => unitDiscountCents(product.priceCents, bps);
  // Products are already in ID order, and this sort keeps ties in that order.
  for (const product of products.toSorted((a, b) => discount(b) - discount(a))) {
    const count = Math.min(available(product), left);
    units.set(product.id, count);
    left -= count;
  }
  return units;
}

function unitsOf(units: ReadonlyMap<string, number>, id: string): number {
  const count = units.get(id);
  if (count === undefined) throw new Error("Missing unit count");
  return count;
}

const STEP_BPS = 500;
const MOST_BPS = 3000;

export interface SaferDiscount {
  readonly bps: number;
  readonly productIds: readonly string[];
}

/**
 * The highest discount, in steps of 5%, that sells nothing below cost. Offer it
 * only when the rules block a discount. It is not approved: it has to be sent as
 * a new request, and may still need the merchant.
 */
export function saferDiscount(request: DiscountRequest, shop: Shop): SaferDiscount | null {
  const productIds = findProducts(request.productIds, shop).filter((p) => p.costCents !== null).map((p) => p.id);
  if (productIds.length === 0) return null;
  const highest = Math.min(MOST_BPS, request.bps);
  for (let bps = highest - (highest % STEP_BPS); bps >= STEP_BPS; bps -= STEP_BPS) {
    if (previewDiscount({ ...request, productIds, bps }, shop).belowCost.length === 0) return { bps, productIds };
  }
  return null;
}
