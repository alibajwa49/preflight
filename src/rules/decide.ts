/**
 * Turns a request into a cost preview and a decision. Same request, same shop,
 * same answer: no clock, database or AI is involved. If this throws, the caller
 * must change nothing.
 */
import { previewDiscount, saferDiscount, type DiscountPreview, type DiscountRequest, type SaferDiscount, type Shop } from "../preview/discount.ts";
import { previewPriceChange, type PriceChangePreview } from "../preview/price-change.ts";
import { sumCents } from "../preview/prices.ts";
import { previewRefund, type Order, type RefundPreview } from "../preview/refund.ts";
import { LIMITS, RULE_RESULTS, type Decision, type RuleId } from "./limits.ts";

export interface DiscountAction extends DiscountRequest {
  readonly type: "discount";
}
export interface PriceChangeAction {
  readonly type: "price_change";
  readonly productId: string;
  readonly newPriceCents: number;
}
export interface RefundAction {
  readonly type: "refund";
  readonly orderId: string;
  readonly amountCents: number;
}
export type Action = DiscountAction | PriceChangeAction | RefundAction;

/** Something that ran. Blocked and waiting requests are never listed. */
export type Executed = { readonly atMs: number } & (
  | { readonly type: "discount"; readonly maximumCents: number }
  | { readonly type: "price_change"; readonly productId: string; readonly oldPriceCents: number }
  | { readonly type: "refund"; readonly orderId: string; readonly amountCents: number }
);

/** Everything the rules may look at. Free text is left out on purpose. */
export interface State extends Shop {
  readonly nowMs: number;
  /** The rate limit applies when an agent asks, not when the merchant approves. */
  readonly stage: "submit" | "approve";
  readonly paused: boolean;
  readonly orders: ReadonlyMap<string, Order>;
  /** The whole shop and every agent. Undone discounts stay in. */
  readonly executed: readonly Executed[];
  /** This agent's earlier requests for a change, including blocked ones. */
  readonly requestTimesMs: readonly number[];
}

export type Preview =
  | (DiscountPreview & { readonly todayBeforeCents: number; readonly todayAfterCents: number })
  | PriceChangePreview
  | RefundPreview;

export interface Evaluation {
  readonly decision: Decision;
  /** Every rule that matched, not only the deciding one. */
  readonly rules: readonly RuleId[];
  /** null when the request was invalid, so there is nothing to preview. */
  readonly preview: Preview | null;
  /** Set only for a blocked discount that has one. It has to be sent as a new request. */
  readonly safer: SaferDiscount | null;
  readonly version: string;
}

export function decide(action: Action, state: State): Evaluation {
  const system = systemRules(action, state);
  // The preview needs valid data, so stop here when it is missing.
  if (system.includes("SYS-INVALID") || system.includes("SYS-NOTFOUND")) return finish(system, null, null);

  const { preview, rules } = previewAndRules(action, state);
  const all = [...system, ...rules];
  // While paused or over the rate limit, a safer request would be blocked too.
  const canRetry = system.length === 0 && action.type === "discount" && strictest(all) === "BLOCK";
  return finish(all, preview, canRetry ? saferDiscount(action, state) : null);
}

function finish(rules: readonly RuleId[], preview: Preview | null, safer: SaferDiscount | null): Evaluation {
  return { decision: strictest(rules), rules, preview, safer, version: LIMITS.version };
}

function strictest(rules: readonly RuleId[]): Decision {
  if (rules.some((rule) => RULE_RESULTS[rule] === "BLOCK")) return "BLOCK";
  return rules.length > 0 ? "APPROVAL" : "ALLOW";
}

/** Keeps the rules whose condition is true. */
function matching(checks: Partial<Record<RuleId, boolean>>): RuleId[] {
  return (Object.keys(checks) as RuleId[]).filter((rule) => checks[rule]);
}

function systemRules(action: Action, state: State): RuleId[] {
  const { maxRequests, windowMs } = LIMITS.rate;
  const recent = state.requestTimesMs.filter((at) => inWindow(at, state.nowMs, windowMs));
  const valid = isValid(action);
  return matching({
    "SYS-PAUSED": state.paused,
    "SYS-RATE": state.stage === "submit" && recent.length >= maxRequests,
    "SYS-INVALID": !valid,
    "SYS-NOTFOUND": valid && !exists(action, state),
  });
}

function isValid(action: Action): boolean {
  switch (action.type) {
    case "discount":
      return (
        action.productIds.length > 0 &&
        isPositive(action.bps) &&
        action.bps <= 10_000 &&
        (action.maxUnits === null || isPositive(action.maxUnits)) &&
        (action.durationDays === null || (isPositive(action.durationDays) && action.durationDays <= LIMITS.discount.maxDays))
      );
    case "price_change":
      return isPositive(action.newPriceCents);
    case "refund":
      return isPositive(action.amountCents);
  }
}

function isPositive(value: number): boolean {
  return Number.isSafeInteger(value) && value > 0;
}

function exists(action: Action, state: State): boolean {
  switch (action.type) {
    case "discount":
      return action.productIds.every((id) => state.products.has(id));
    case "price_change":
      return state.products.has(action.productId);
    case "refund":
      return state.orders.has(action.orderId);
  }
}

interface Findings {
  readonly preview: Preview;
  readonly rules: readonly RuleId[];
}

function previewAndRules(action: Action, state: State): Findings {
  switch (action.type) {
    case "discount":
      return discountRules(action, state);
    case "price_change":
      return priceRules(action, state);
    case "refund":
      return refundRules(action, state);
  }
}

function discountRules(action: DiscountAction, state: State): Findings {
  const limits = LIMITS.discount;
  const cost = previewDiscount(action, state);
  const todayBeforeCents = sumCents(ranToday(state, "discount").map((event) => event.maximumCents));
  const preview = { ...cost, todayBeforeCents, todayAfterCents: sumCents([todayBeforeCents, cost.maximumCents]) };
  return {
    preview,
    rules: matching({
      ...marginChecks(preview),
      "DISC-1": action.bps > limits.approvalOverBps && action.bps <= limits.blockOverBps,
      "DISC-2": action.bps > limits.blockOverBps,
      // `prices` has one entry per product. Doubling avoids halving an odd number.
      "DISC-3": preview.prices.length * 2 > state.products.size,
      "DISC-4": action.durationDays === null || action.durationDays > limits.approvalOverDays,
      "DISC-5": preview.maximumCents > limits.approvalOverCents,
      "DISC-6": preview.todayAfterCents > limits.dailyApprovalOverCents,
    }),
  };
}

function priceRules(action: PriceChangeAction, state: State): Findings {
  const product = mustGet(state.products, action.productId);
  const preview = previewPriceChange(product, action.newPriceCents, state.activeDiscounts);
  // The first change in the last 24 hours replaced the price we compare with.
  const changes = ranToday(state, "price_change").filter((event) => event.productId === product.id);
  const reference = changes.toSorted((a, b) => a.atMs - b.atMs)[0]?.oldPriceCents ?? product.priceCents;
  // Multiply instead of dividing, so the comparison stays in whole numbers.
  const change = Math.abs(action.newPriceCents - reference) * 10_000;
  const block = change > reference * LIMITS.price.blockOverBps;
  return {
    preview,
    rules: matching({
      ...marginChecks(preview),
      "PRICE-1": change > reference * LIMITS.price.approvalOverBps && !block,
      "PRICE-2": block,
    }),
  };
}

function refundRules(action: RefundAction, state: State): Findings {
  const order = mustGet(state.orders, action.orderId);
  const refunds = ranToday(state, "refund");
  const preview = previewRefund(order, action.amountCents, sumCents(refunds.map((event) => event.amountCents)));
  return {
    preview,
    rules: matching({
      "REF-1": action.amountCents > preview.leftOnOrderCents,
      "REF-2": action.amountCents > LIMITS.refund.approvalOverCents,
      "REF-3": preview.todayAfterCents > LIMITS.refund.dailyApprovalOverCents,
      "REF-4": refunds.some((event) => event.orderId === order.id),
    }),
  };
}

function marginChecks(preview: { readonly belowCost: readonly string[]; readonly costUnknown: readonly string[] }) {
  return { "MARGIN-1": preview.belowCost.length > 0, "MARGIN-2": preview.costUnknown.length > 0 };
}

function ranToday<T extends Executed["type"]>(state: State, type: T) {
  return state.executed.filter(
    (event): event is Extract<Executed, { type: T }> => event.type === type && inWindow(event.atMs, state.nowMs, LIMITS.dayMs),
  );
}

/**
 * Exactly `windowMs` ago is outside the window. A time in the future is inside
 * it, so moving the clock back cannot reset a limit.
 */
function inWindow(atMs: number, nowMs: number, windowMs: number): boolean {
  return nowMs - atMs < windowMs;
}

function mustGet<T>(items: ReadonlyMap<string, T>, id: string): T {
  const item = items.get(id);
  if (item === undefined) throw new Error("Not found");
  return item;
}
