/** What a new regular price does to the profit on one product. */
import { belowCost, bestDiscountBps, costUnknown, priceStep, sumCents, usualUnits, worstBreakEven, type ActiveDiscount, type BreakEven, type PriceStep, type Product } from "./prices.ts";

const DAYS = 30;

export interface PriceChangePreview extends PriceStep {
  readonly type: "price_change";
  /** The regular price before, without any sale. */
  readonly oldPriceCents: number;
  /** Change in profit over 30 days if sales stay the same. Needs no recorded cost. */
  readonly profitChangeCents: number;
  readonly usualPaceDays: number;
  readonly belowCost: readonly string[];
  readonly costUnknown: readonly string[];
  /** null for a price rise, or if the cost is unknown. */
  readonly breakEven: BreakEven | null;
}

export function previewPriceChange(product: Product, newPriceCents: number, activeDiscounts: readonly ActiveDiscount[]): PriceChangePreview {
  // Any sale stays on, so compare what customers would really pay.
  const bps = bestDiscountBps(product.id, activeDiscounts);
  const step = priceStep(product, { priceCents: product.priceCents, bps }, { priceCents: newPriceCents, bps });
  return {
    type: "price_change",
    oldPriceCents: product.priceCents,
    ...step,
    profitChangeCents: sumCents([usualUnits(product, DAYS) * (step.afterCents - step.beforeCents)]),
    usualPaceDays: DAYS,
    belowCost: belowCost([step]),
    costUnknown: costUnknown([step]),
    breakEven: worstBreakEven([step]),
  };
}
