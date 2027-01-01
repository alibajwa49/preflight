import { assertCents } from "./money.ts";
import { sumCents } from "./prices.ts";

export interface Order {
  readonly id: string;
  readonly totalCents: number;
  readonly refundedCents: number;
}

export interface RefundPreview {
  readonly type: "refund";
  readonly amountCents: number;
  /** What could still be refunded on this order before this request. */
  readonly leftOnOrderCents: number;
  readonly todayBeforeCents: number;
  readonly todayAfterCents: number;
}

/** `todayCents` is every refund in the shop that ran in the last 24 hours. */
export function previewRefund(order: Order, amountCents: number, todayCents: number): RefundPreview {
  assertCents(amountCents);
  assertCents(todayCents, "today's refunds");
  const leftOnOrderCents = order.totalCents - order.refundedCents;
  assertCents(leftOnOrderCents, "amount left on the order");
  return {
    type: "refund",
    amountCents,
    leftOnOrderCents,
    todayBeforeCents: todayCents,
    todayAfterCents: sumCents([todayCents, amountCents]),
  };
}
