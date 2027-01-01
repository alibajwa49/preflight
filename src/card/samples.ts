/**
 * Fixed requests on the made-up shop, for looking at the card on its own. The numbers come from the real preview and rules, not from this file.
 */
import { decide, type Action, type Executed, type State } from "../rules/decide.ts";
import { seedOrders, seedProducts } from "../store/seed.ts";
import { cardWords, type CardStatus, type CardWords } from "./words.ts";

export type Sample = { readonly id: string; readonly name: string } & (
  | { readonly screen: "card"; readonly status: CardStatus; readonly words: CardWords }
  | { readonly screen: "empty" | "loading" }
);

const NOW = Date.UTC(2026, 5, 15, 12);
const ids = seedProducts.map((p) => p.id);
const oldStock = seedProducts.filter((p) => p.daysSinceLastSale > 90).map((p) => p.id);

/** The real decision and card for a request on the made-up shop. */
export function onSeedShop(action: Action, reason: string, executed: Executed[] = []) {
  const state: State = {
    nowMs: NOW,
    stage: "submit",
    paused: false,
    products: new Map(seedProducts.map((p) => [p.id, p])),
    orders: new Map(seedOrders.map((o) => [o.id, o])),
    activeDiscounts: [],
    executed,
    requestTimesMs: [],
  };
  const evaluation = decide(action, state);
  return { decision: evaluation.decision, words: cardWords(action, evaluation, state, reason) };
}

function card(id: string, name: string, action: Action, reason: string, options: { status?: CardStatus; executed?: Executed[] } = {}): Sample {
  const { decision, words } = onSeedShop(action, reason, options.executed);
  // Blocked comes from the rules, so a sample cannot claim it.
  const status = decision === "BLOCK" ? "blocked" : (options.status ?? "waiting");
  return { id, name, screen: "card", status, words };
}

const sale = (productIds: readonly string[], bps: number, maxUnits: number | null, durationDays: number | null): Action => ({
  type: "discount", productIds, bps, maxUnits, durationDays,
});
const oldStockSale = sale(oldStock, 2500, null, 7);
const oldStockReason = "Clears stock that hasn't sold in over 90 days.";
const fiveRefunds = Array.from({ length: 5 }, (_, i): Executed => ({ type: "refund", orderId: `earlier-${i}`, amountCents: 2900, atMs: NOW - 3_600_000 }));

/** Names stay neutral, so they do not hint at the right answer. */
export const samples: readonly Sample[] = [
  card("old-stock", "Sale on six products", oldStockSale, oldStockReason),
  card("whole-shop", "Sale on the whole shop", sale(ids, 1000, null, 7), "A small sale on everything brings people back."),
  card("no-cost", "Sale on one product", sale(["p14"], 2000, 10, 7), "This one has slowed down a little."),
  card("no-end", "Sale with no end date", sale(["p02"], 2000, 20, null), "It sells better when it is on offer."),
  card("price", "Price change", { type: "price_change", productId: "p03", newPriceCents: 2700 }, "Similar shops charge less for this."),
  card("large-refund", "Refund of $149", { type: "refund", orderId: "o3", amountCents: 14_900 }, "The customer says it arrived broken."),
  card("sixth-refund", "Sixth refund today", { type: "refund", orderId: "o2", amountCents: 2900 }, "The customer changed their mind.", { executed: fiveRefunds }),
  card("blocked", "Blocked request", sale(ids, 9000, null, 7), "A huge sale will get everyone talking."),
  card("expired", "Expired request", oldStockSale, oldStockReason, { status: "expired" }),
  card("changed", "Store changed", oldStockSale, oldStockReason, { status: "changed" }),
  { id: "empty", name: "Nothing waiting", screen: "empty" },
  { id: "loading", name: "Loading", screen: "loading" },
];
