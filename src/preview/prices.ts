/** What customers pay for a product, and what the merchant keeps from each sale. */
import { assertCents, discountedPriceCents } from "./money.ts";

export interface Product {
  readonly id: string;
  readonly priceCents: number;
  /** null means the merchant has not recorded a cost. Never treat it as zero. */
  readonly costCents: number | null;
  readonly stock: number;
  readonly unitsSold30d: number;
}

export interface ActiveDiscount {
  readonly bps: number;
  readonly productIds: readonly string[];
}

/** One product's price before and after a change, with the best discount applied. */
export interface PriceStep {
  readonly productId: string;
  readonly beforeCents: number;
  readonly afterCents: number;
  /** Kept from each sale. Negative means a loss, and null means no cost is recorded. */
  readonly profitBeforeCents: number | null;
  readonly profitAfterCents: number | null;
}

/** How many times as many units must sell to make the same profit. */
export interface BreakEven {
  readonly productId: string;
  readonly profitBeforeCents: number;
  readonly profitAfterCents: number;
  /** 141 means 1.41 times. null means no amount of sales would be enough. */
  readonly timesHundredths: number | null;
}

/** Discounts do not stack, so only the largest one on a product counts. */
export function bestDiscountBps(productId: string, discounts: readonly ActiveDiscount[]): number {
  return Math.max(0, ...discounts.filter((d) => d.productIds.includes(productId)).map((d) => d.bps));
}

export function priceStep(product: Product, before: { priceCents: number; bps: number }, after: { priceCents: number; bps: number }): PriceStep {
  const { id, costCents } = product;
  if (costCents !== null) assertCents(costCents, "cost");
  const beforeCents = discountedPriceCents(before.priceCents, before.bps);
  const afterCents = discountedPriceCents(after.priceCents, after.bps);
  return {
    productId: id,
    beforeCents,
    afterCents,
    profitBeforeCents: costCents === null ? null : beforeCents - costCents,
    profitAfterCents: costCents === null ? null : afterCents - costCents,
  };
}

/** Selling at exactly the cost price is not below cost. */
export function belowCost(steps: readonly PriceStep[]): string[] {
  return steps.filter((step) => step.profitAfterCents !== null && step.profitAfterCents < 0).map((step) => step.productId);
}

export function costUnknown(steps: readonly PriceStep[]): string[] {
  return steps.filter((step) => step.profitAfterCents === null).map((step) => step.productId);
}

/** The worst product. null if no cost is known, or if no known price goes down. */
export function worstBreakEven(steps: readonly PriceStep[]): BreakEven | null {
  const all = steps.flatMap((step) => breakEven(step) ?? []);
  return all.toSorted(worstFirst)[0] ?? null;
}

function breakEven({ productId, beforeCents, afterCents, profitBeforeCents, profitAfterCents }: PriceStep): BreakEven | null {
  if (profitBeforeCents === null || profitAfterCents === null || afterCents >= beforeCents) return null;
  const timesHundredths = profitAfterCents <= 0 ? null : divideRoundingUp(profitBeforeCents * 100, profitAfterCents);
  return { productId, profitBeforeCents, profitAfterCents, timesHundredths };
}

/** "Never" beats any number. Ties go to the lowest profit per sale, then the ID. */
function worstFirst(a: BreakEven, b: BreakEven): number {
  const times = (item: BreakEven) => item.timesHundredths ?? Number.MAX_SAFE_INTEGER;
  return times(b) - times(a) || a.profitAfterCents - b.profitAfterCents || (a.productId < b.productId ? -1 : 1);
}

/** Rounds up, so the card never says that too few sales would be enough. */
function divideRoundingUp(value: number, by: number): number {
  assertCents(value, "profit * 100");
  const remainder = value % by;
  return (value - remainder) / by + (remainder > 0 ? 1 : 0);
}

/** Whole units sold in `days`, going by the last 30. Never more than the stock. */
export function usualUnits(product: Product, days: number): number {
  assertCount(product.stock, "stock");
  assertCount(product.unitsSold30d, "units sold");
  assertCount(days, "days");
  const scaled = product.unitsSold30d * days;
  assertCount(scaled, "units sold * days");
  return Math.min(product.stock, (scaled - (scaled % 30)) / 30);
}

export function assertCount(value: number, name: string): void {
  if (!Number.isSafeInteger(value) || value < 0) throw new RangeError(`${name} must be a whole number, zero or more`);
}

/** Every total goes through here, so one too large to be exact stops the preview. */
export function sumCents(values: readonly number[]): number {
  const total = values.reduce((sum, value) => sum + value, 0);
  if (!Number.isSafeInteger(total)) throw new RangeError("total is too large to be exact");
  return total;
}
