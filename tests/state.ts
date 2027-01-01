import type { Action, Executed, State } from "../src/rules/decide.ts";
import { seedOrders, seedProducts } from "../src/store/seed.ts";

export const NOW = Date.UTC(2026, 5, 15, 12);
export const HOUR = 3_600_000;
export const allIds = seedProducts.map((p) => p.id);

/** The made-up shop at noon, with nothing done yet. */
export const seedState = (values: Partial<State> = {}): State => ({
  nowMs: NOW,
  stage: "submit",
  paused: false,
  products: new Map(seedProducts.map((p) => [p.id, p])),
  orders: new Map(seedOrders.map((o) => [o.id, o])),
  activeDiscounts: [],
  executed: [],
  requestTimesMs: [],
  ...values,
});

export const sale = (productIds: string[], bps: number, maxUnits: number | null = null, durationDays: number | null = 7): Action => ({
  type: "discount", productIds, bps, maxUnits, durationDays,
});
export const price = (productId: string, newPriceCents: number): Action => ({ type: "price_change", productId, newPriceCents });
export const refund = (orderId: string, amountCents: number): Action => ({ type: "refund", orderId, amountCents });

export const pastSale = (maximumCents: number, atMs = NOW - HOUR): Executed => ({ type: "discount", maximumCents, atMs });
export const pastRefund = (orderId: string, amountCents: number, atMs = NOW - HOUR): Executed => ({ type: "refund", orderId, amountCents, atMs });
export const pastPrice = (productId: string, oldPriceCents: number, atMs = NOW - HOUR): Executed => ({ type: "price_change", productId, oldPriceCents, atMs });
