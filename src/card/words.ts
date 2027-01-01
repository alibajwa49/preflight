/**
 * Everything the merchant reads on a card, as plain text. Every line comes from
 * our own numbers, except the agent's reason, which is kept apart and labelled.
 */
import type { BreakEven, Product } from "../preview/prices.ts";
import { decide, type Action, type DiscountAction, type Evaluation, type Preview, type State } from "../rules/decide.ts";
import { LIMITS, RULE_RESULTS, type RuleId } from "../rules/limits.ts";

/** What happened to a request, as its card shows it. */
export type CardStatus = "waiting" | "again" | "blocked" | "expired" | "changed" | "done" | "rejected" | "undone" | "failed";

export interface Line {
  readonly label: string;
  readonly value: string;
  readonly note: string | null;
}
export interface ProductPrice {
  readonly id: string;
  readonly name: string;
  readonly before: string;
  readonly after: string;
}
export interface CardWords {
  /** For example "take 25% off 6 products for 7 days". */
  readonly change: string;
  /** What the approve button adds after "Approve". */
  readonly shortName: string;
  readonly groups: readonly { readonly title: string; readonly lines: readonly Line[] }[];
  /** What customers pay now and would pay. Empty unless this is a discount. */
  readonly products: readonly ProductPrice[];
  /** Of the discount given plus the profit left, the percent given away. null if that cannot be shown fairly. */
  readonly givenPercent: number | null;
  readonly warnings: readonly string[];
  readonly today: { readonly label: string; readonly before: string; readonly after: string; readonly note: string } | null;
  readonly undo: string;
  readonly notIncluded: string;
  readonly reason: string;
  /** Only for a blocked discount that has a safer option. */
  readonly safer: string | null;
}

type Of<T extends Preview["type"]> = Extract<Preview, { type: T }>;
type Shared = Pick<CardWords, "groups" | "products" | "givenPercent" | "today" | "undo" | "notIncluded">;

export function cardWords(action: Action, evaluation: Evaluation, state: State, reason: string): CardWords {
  const { preview, rules, safer } = evaluation;
  if (!preview) throw new Error("An invalid request has no card");
  return {
    ...describeRequest(action, state, preview.type === "price_change" ? preview.oldPriceCents : null),
    ...shared(action, preview, state),
    warnings: [...profitWarnings(preview, state), ...ruleWarnings(rules)],
    reason: cleanText(reason),
    safer: safer && action.type === "discount" ? saferWords({ ...action, ...safer }, state) : null,
  };
}

/**
 * The request in our words. It also has to work for blocked requests, which can
 * name an unknown product or a negative amount.
 */
export function describeRequest(action: Action, state: State, oldPriceCents: number | null): Pick<CardWords, "change" | "shortName"> {
  switch (action.type) {
    case "discount": {
      const offer = offerName(action, state);
      const time = action.durationDays === null ? "with no end date" : `for ${count(action.durationDays, "day")}`;
      const units = action.maxUnits === null ? "" : `, up to ${count(action.maxUnits, "item")} in total`;
      return { change: `take ${offer} ${time}${units}`, shortName: offer };
    }
    case "price_change": {
      const from = oldPriceCents === null ? "" : ` from ${money(oldPriceCents)}`;
      const to = money(action.newPriceCents);
      return { change: `change the price of ${name(state, action.productId)}${from} to ${to}`, shortName: `the ${to} price` };
    }
    case "refund": {
      const amount = money(action.amountCents);
      return { change: `refund ${amount} on order ${cleanText(action.orderId)}`, shortName: `the ${amount} refund` };
    }
  }
}

function shared(action: Action, preview: Preview, state: State): Shared {
  if (action.type === "discount" && preview.type === "discount") return discountWords(action, preview, state);
  if (action.type === "price_change" && preview.type === "price_change") return priceWords(preview, state);
  if (action.type === "refund" && preview.type === "refund") return refundWords(preview);
  throw new Error("The preview does not match the request");
}

function discountWords(action: DiscountAction, preview: Of<"discount">, state: State): Shared {
  const products = preview.prices.map((step) => product(state, step.productId));
  const leftOut = preview.costUnknown.length;
  const profitNotes = [
    preview.profitLeftCents !== null && preview.profitLeftCents < 0 ? "a loss" : "",
    preview.profitLeftCents !== null && leftOut > 0 ? `leaves out ${count(leftOut, "product")} with no recorded cost` : "",
  ];
  const usualNote = products.every((p) => p.unitsSold30d === 0) ? "none sold in the last 30 days" : "too few sales to count one";
  return {
    groups: [
      {
        title: "If everything eligible sells",
        lines: [
          line("Discount given", money(preview.maximumCents), products.every((p) => p.stock === 0) ? "nothing in stock" : ""),
          line("Profit left after product cost", moneyOrUnknown(preview.profitLeftCents), profitNotes.filter(Boolean).join(", ")),
        ],
      },
      {
        title: action.durationDays === null ? `At the usual sales pace, for the first ${preview.usualPaceDays} days` : "At the usual sales pace",
        lines: [line("Discount given", money(preview.usualPaceCents), preview.usualPaceCents === 0 ? usualNote : "")],
      },
    ],
    givenPercent: givenPercent(preview),
    products: preview.prices.map((step) => ({
      id: step.productId,
      name: name(state, step.productId),
      before: money(step.beforeCents),
      after: money(step.afterCents),
    })),
    today: {
      label: "Discounts today",
      before: money(preview.todayBeforeCents),
      after: money(preview.todayAfterCents),
      note: `asks you above ${money(LIMITS.discount.dailyApprovalOverCents)}`,
    },
    undo: "Partly. We can end the discount, but not change past orders.",
    notIncluded: "Shipping, payment fees, tax and returns",
  };
}

/** Not shown for a loss, a missing cost or nothing to sell, where a share would mislead. */
function givenPercent({ maximumCents, profitLeftCents, costUnknown }: Of<"discount">): number | null {
  if (profitLeftCents === null || profitLeftCents < 0 || costUnknown.length > 0 || maximumCents === 0) return null;
  return Math.round((maximumCents * 100) / (maximumCents + profitLeftCents));
}

function priceWords(preview: Of<"price_change">, state: State): Shared {
  const item = product(state, preview.productId);
  const onSale = preview.beforeCents !== preview.oldPriceCents;
  const paid = onSale
    ? [line("Customers pay now", money(preview.beforeCents), "with the sale already running"), line("Customers would pay", money(preview.afterCents))]
    : [];
  return {
    groups: [
      {
        title: "On each sale",
        lines: [
          ...paid,
          line("Profit now", moneyOrUnknown(preview.profitBeforeCents)),
          line("Profit at the new price", moneyOrUnknown(preview.profitAfterCents)),
        ],
      },
      {
        title: "At the usual sales pace",
        lines: [
          line(
            `Change in profit over ${preview.usualPaceDays} days`,
            signedMoney(preview.profitChangeCents),
            item.unitsSold30d === 0 ? "none sold in the last 30 days" : "if you sell the same number",
          ),
        ],
      },
    ],
    products: [],
    givenPercent: null,
    today: null,
    undo: "Yes. We can restore the old price, unless someone changes it first.",
    notIncluded: "Shipping, payment fees, tax and returns",
  };
}

function refundWords(preview: Of<"refund">): Shared {
  return {
    groups: [
      {
        title: "This refund",
        lines: [line("Money returned to the customer", money(preview.amountCents)), line("Most you can still refund on this order", money(preview.leftOnOrderCents))],
      },
    ],
    products: [],
    givenPercent: null,
    today: {
      label: "Refunds today",
      before: money(preview.todayBeforeCents),
      after: money(preview.todayAfterCents),
      note: `asks you above ${money(LIMITS.refund.dailyApprovalOverCents)}`,
    },
    undo: "No. Once the money goes back to the customer, we cannot get it back.",
    notIncluded: "Shipping, payment fees and tax",
  };
}

function profitWarnings(preview: Preview, state: State): string[] {
  if (preview.type === "refund") return [];
  const { belowCost, costUnknown, breakEven } = preview;
  const total = preview.type === "discount" ? preview.prices.length : 1;
  const warnings: string[] = [];
  const [firstBelow] = belowCost;
  const [firstUnknown] = costUnknown;
  if (total > 1 && belowCost.length > 0) warnings.push(`${belowCost.length} of ${total} products would sell below cost`);
  else if (firstBelow !== undefined && !breakEven) warnings.push(`${name(state, firstBelow)} would sell below cost`);
  if (breakEven) warnings.push(...breakEvenWarnings(breakEven, name(state, breakEven.productId)));
  if (costUnknown.length === 1 && firstUnknown !== undefined) {
    warnings.push(`No cost is recorded for ${name(state, firstUnknown)}, so its profit is unknown`);
  } else if (costUnknown.length > 1) {
    warnings.push(`No cost is recorded for ${costUnknown.length} of ${total} products, so their profit is unknown`);
  }
  return warnings;
}

function breakEvenWarnings({ profitBeforeCents: before, profitAfterCents: after, timesHundredths }: BreakEven, title: string): string[] {
  const was = before < 0 ? `it already loses ${money(-before)}` : `down from ${money(before)}`;
  if (after < 0) return [`${title} would lose ${money(-after)} on every sale, ${before < 0 ? was : `instead of making ${money(before)}`}`, "No number of sales would make the same profit on it"];
  if (timesHundredths === null) return [`${title} would make nothing on each sale, ${was}`, "No number of sales would make the same profit on it"];
  const times = (timesHundredths / 100).toLocaleString("en-US", { maximumFractionDigits: 2 });
  return [`${title} makes only ${money(after)} a sale, ${was}`, `You would need to sell ${times} times as many to make the same profit on it`];
}

const { discount, price, refund } = LIMITS;

/** null means another line on the card already says it. */
const RULE_WORDS: Record<RuleId, string | null> = {
  "SYS-PAUSED": "The agent is paused, so nothing it asks for can run",
  "SYS-RATE": "The agent has asked for too many changes in a short time",
  "SYS-INVALID": "The request is not valid",
  "SYS-NOTFOUND": "The product or order does not exist",
  "MARGIN-1": null,
  "MARGIN-2": null,
  "DISC-1": `Discounts above ${percent(discount.approvalOverBps)} need your approval`,
  "DISC-2": `Discounts above ${percent(discount.blockOverBps)} are never allowed`,
  "DISC-3": "This covers more than half of your products",
  "DISC-4": `Discounts longer than ${discount.approvalOverDays} days, or with no end date, need your approval`,
  "DISC-5": `Any discount that could give away more than ${money(discount.approvalOverCents)} needs your approval`,
  "DISC-6": null,
  "PRICE-1": `The price would move more than ${percent(price.approvalOverBps)} within 24 hours`,
  "PRICE-2": `Moving a price more than ${percent(price.blockOverBps)} within 24 hours is never allowed`,
  "REF-1": "This is more than is left to refund on the order",
  "REF-2": `Refunds above ${money(refund.approvalOverCents)} need your approval`,
  "REF-3": null,
  "REF-4": "This order already had a refund in the last 24 hours",
};

/** Rules that block come first. The daily total makes the $500 line unnecessary. */
export function ruleWarnings(rules: readonly RuleId[]): string[] {
  const blocks = (rule: RuleId) => (RULE_RESULTS[rule] === "BLOCK" ? 0 : 1);
  return rules
    .filter((rule) => rule !== "DISC-5" || !rules.includes("DISC-6"))
    .toSorted((a, b) => blocks(a) - blocks(b))
    .flatMap((rule) => RULE_WORDS[rule] ?? []);
}

function saferWords(action: DiscountAction, state: State): string {
  // Pausing is separate, so it does not change this answer.
  const next = decide(action, { ...state, paused: false }).decision === "ALLOW" ? "It would run without asking you" : "It would still need your approval";
  return `${offerName(action, state)}. No product would sell below cost. The agent has to ask again. ${next}.`;
}

/** "20% off Enamel Mug", "25% off 6 products" or "10% off all 20 products". */
function offerName(action: DiscountAction, state: State): string {
  const ids = [...new Set(action.productIds)];
  const [only] = ids;
  const all = ids.length === state.products.size ? "all " : "";
  return `${percent(action.bps)} off ${ids.length === 1 && only !== undefined ? name(state, only) : `${all}${ids.length} products`}`;
}

function product(state: State, id: string): Product {
  const item = state.products.get(id);
  if (!item) throw new Error("Unknown product");
  return item;
}

/** The title, or the ID if there is no such product or nothing in the title can be seen. */
function name(state: State, id: string): string {
  const item: (Product & { readonly title?: string }) | undefined = state.products.get(id);
  return cleanText(item?.title ?? "") || cleanText(id);
}

/** The joiners inside an emoji are kept, but only straight after an emoji. */
const HIDDEN = /(?!(?<=\p{Extended_Pictographic}[\p{Emoji_Modifier}\ufe0f]*)[\u200d\ufe0f])[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}]/gu;

/**
 * Removes control, direction-changing and other invisible characters, so text
 * cannot hide or reorder what is around it.
 */
export function cleanText(text: string): string {
  return text.replace(/\s+/g, " ").replace(HIDDEN, "").trim();
}

function line(label: string, value: string, note = ""): Line {
  return { label, value, note: note === "" ? null : note };
}

export function money(cents: number): string {
  const whole = Math.abs(cents);
  const dollars = ((whole - (whole % 100)) / 100).toLocaleString("en-US");
  return `${cents < 0 ? "-" : ""}$${dollars}.${String(whole % 100).padStart(2, "0")}`;
}

function signedMoney(cents: number): string {
  return cents > 0 ? `+${money(cents)}` : money(cents);
}

function moneyOrUnknown(cents: number | null): string {
  return cents === null ? "unknown" : money(cents);
}

function percent(bps: number): string {
  return `${bps / 100}%`;
}

function count(n: number, thing: string): string {
  return `${n.toLocaleString("en-US")} ${thing}${n === 1 ? "" : "s"}`;
}
