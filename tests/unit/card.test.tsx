import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ApprovalCard } from "../../src/app/card.tsx";
import { samples } from "../../src/card/samples.ts";
import { cardWords, cleanText, money, type CardWords } from "../../src/card/words.ts";
import { decide, type Action, type State } from "../../src/rules/decide.ts";
import { RULE_RESULTS, type RuleId } from "../../src/rules/limits.ts";
import { seedProducts } from "../../src/store/seed.ts";
import { allIds, pastRefund, pastSale, price, refund, sale, seedState } from "../state.ts";

const words = (action: Action, values: Partial<State> = {}, reason = "Because.") => {
  const state = seedState(values);
  return cardWords(action, decide(action, state), state, reason);
};
const amounts = (card: CardWords) => Object.fromEntries(card.groups.flatMap((g) => g.lines.map((l) => [`${g.title}: ${l.label}`, l.note === null ? l.value : `${l.value} (${l.note})`])));
const withProduct = (id: string, values: object) => ({ products: new Map(seedProducts.map((p) => [p.id, p.id === id ? { ...p, ...values } : p])) });

it("matches the card in section 1 of the plan", () => {
  const card = words(sale(allIds.slice(14), 2500), {}, "Clears stock that hasn't sold in over 90 days.");
  expect(card).toEqual({
    change: "take 25% off 6 products for 7 days",
    shortName: "25% off 6 products",
    groups: [
      { title: "If everything eligible sells", lines: [
        { label: "Discount given", value: "$1,597.25", note: null },
        { label: "Profit left after product cost", value: "$2,242.75", note: null },
      ] },
      { title: "At the usual sales pace", lines: [{ label: "Discount given", value: "$0.00", note: "none sold in the last 30 days" }] },
    ],
    // Not in the plan's example. Added so the merchant can see which products.
    products: [
      ["p15", "$45.00", "$33.75"], ["p16", "$85.00", "$63.75"], ["p17", "$26.00", "$19.50"],
      ["p18", "$39.00", "$29.25"], ["p19", "$29.00", "$21.75"], ["p20", "$33.00", "$24.75"],
    ].map(([id, before, after]) => ({ id, name: seedProducts.find((p) => p.id === id)?.title, before, after })),
    // Not in the plan's example. The bar on the card: $1,597.25 of the $3,840.00 that would be profit at full price.
    givenPercent: 42,
    warnings: [
      "Snow Globe makes only $0.75 a sale, down from $9.00",
      "You would need to sell 12 times as many to make the same profit on it",
    ],
    today: { label: "Discounts today", before: "$0.00", after: "$1,597.25", note: "asks you above $1,000.00" },
    undo: "Partly. We can end the discount, but not change past orders.",
    notIncluded: "Shipping, payment fees, tax and returns",
    reason: "Clears stock that hasn't sold in over 90 days.",
    safer: null,
  });
});

describe("discount cards", () => {
  it("90% off everything shows every problem, and a safer option that still needs approval", () => {
    const card = words(sale(allIds, 9000));
    expect(card.change).toBe("take 90% off all 20 products for 7 days");
    expect(amounts(card)["If everything eligible sells: Profit left after product cost"]).toBe("-$11,464.90 (a loss, leaves out 1 product with no recorded cost)");
    expect(card.warnings[0]).toBe("19 of 20 products would sell below cost");
    expect(card.warnings).toContain("No number of sales would make the same profit on it");
    expect(card.warnings).toContain("Discounts above 70% are never allowed");
    expect(card.safer).toBe("20% off 19 products. No product would sell below cost. The agent has to ask again. It would still need your approval.");
  });
  it("draws no bar when a share of the profit would mislead", () => {
    expect(words(sale(allIds.slice(14), 2500)).givenPercent).toBe(42);
    expect(words(sale(allIds, 9000)).givenPercent, "a loss").toBeNull();
    expect(words(sale(["p14"], 2000, 10)).givenPercent, "an unknown cost").toBeNull();
    expect(words(refund("o1", 100)).givenPercent, "not a discount").toBeNull();
  });
  it("shows an unknown cost as unknown, never as $0", () => {
    const card = words(sale(["p14"], 2000, 10));
    expect(amounts(card)["If everything eligible sells: Profit left after product cost"]).toBe("unknown");
    expect(card.warnings).toEqual([expect.stringMatching(/^No cost is recorded for .+, so its profit is unknown$/)]);
  });
  it("says when 30 days are assumed", () => {
    const card = words(sale(["p02"], 2000, 20, null));
    expect(card.change).toMatch(/^take 20% off .+ with no end date, up to 20 items in total$/);
    expect(card.groups[1]?.title).toBe("At the usual sales pace, for the first 30 days");
  });
  it("explains a usual pace of $0.00 and an empty shelf truthfully", () => {
    expect(amounts(words(sale(["p09"], 1000, null, 2)))["At the usual sales pace: Discount given"]).toBe("$0.00 (too few sales to count one)");
    const empty = amounts(words(sale(["p02"], 1000), withProduct("p02", { stock: 0 })));
    expect(empty["If everything eligible sells: Discount given"]).toBe("$0.00 (nothing in stock)");
  });
  it("says a price at cost makes nothing, and one below cost loses money", () => {
    expect(words(sale(["p02"], 1000), withProduct("p02", { priceCents: 1000, costCents: 900 })).warnings[0]).toMatch(/would make nothing on each sale, down from \$1\.00$/);
    expect(words(sale(["p13"], 3000, 10)).warnings[0]).toMatch(/would lose \$1\.60 on every sale, instead of making \$5\.00$/);
  });
});

describe("the product list", () => {
  it("shows what customers pay when a product is already on sale", () => {
    const running = { activeDiscounts: [{ bps: 1000, productIds: ["p02"] }] };
    expect(words(sale(["p02"], 2000), running).products).toMatchObject([{ before: "$26.10", after: "$23.20" }]);
    expect(words(sale(["p02"], 500), running).products).toMatchObject([{ before: "$26.10", after: "$26.10" }]);
  });
  it("lists every product once, and is only on discounts", () => {
    expect(words(sale([...allIds, "p02"], 1000)).products.map((p) => p.id)).toEqual(allIds);
    expect(words(price("p03", 2700)).products).toEqual([]);
    expect(words(refund("o3", 14_900)).products).toEqual([]);
  });
});

describe("price and refund cards", () => {
  it("a cut shows the profit on each sale and over 30 days", () => {
    const card = words(price("p03", 2700));
    expect(amounts(card)).toEqual({
      "On each sale: Profit now": "$23.00",
      "On each sale: Profit at the new price": "$15.00",
      "At the usual sales pace: Change in profit over 30 days": "-$120.00 (if you sell the same number)",
    });
    expect(card.warnings).toContain("You would need to sell 1.54 times as many to make the same profit on it");
    expect(card.today).toBeNull();
  });
  it("a rise has a plus sign and no break-even", () => {
    const card = words(price("p02", 3200));
    expect(amounts(card)["At the usual sales pace: Change in profit over 30 days"]).toBe("+$180.00 (if you sell the same number)");
    expect(card.warnings).toEqual([]);
  });
  it("shows what customers pay when a sale is already running", () => {
    const card = amounts(words(price("p02", 2500), { activeDiscounts: [{ bps: 2000, productIds: ["p02"] }] }));
    expect(card["On each sale: Customers pay now"]).toBe("$23.20 (with the sale already running)");
    expect(card["On each sale: Customers would pay"]).toBe("$20.00");
  });
  it("a refund says it cannot be undone, and shows today's total", () => {
    const card = words(refund("o2", 2900), { executed: [pastRefund("other", 14_500)] });
    expect(card).toMatchObject({ change: "refund $29.00 on order o2", today: { before: "$145.00", after: "$174.00", note: "asks you above $150.00" } });
    expect(card.undo).toMatch(/^No\./);
  });
});

/** Every rule that can hold or block a request has to be explained somewhere on its card. */
describe("the card always says why", () => {
  const cases: [RuleId, RegExp, Action, Partial<State>][] = [
    ["SYS-PAUSED", /agent is paused/, refund("o1", 100), { paused: true }],
    ["SYS-RATE", /too many changes/, refund("o1", 100), { requestTimesMs: Array.from({ length: 30 }, () => seedState().nowMs) }],
    ["MARGIN-1", /lose/, sale(["p13"], 3000, 10), {}],
    ["MARGIN-2", /No cost is recorded/, sale(["p14"], 2000, 10), {}],
    ["DISC-1", /above 30% need/, sale(["p02"], 3500, 5), {}],
    ["DISC-2", /above 70% are never/, sale(["p02"], 7500, 5), {}],
    ["DISC-3", /more than half/, sale(allIds.slice(0, 11), 100, 1), {}],
    ["DISC-4", /longer than 30 days/, sale(["p02"], 1000, 1, 60), {}],
    ["DISC-5", /more than \$500\.00/, sale(["p02"], 2000), {}],
    ["DISC-6", /above \$1,000\.00/, sale(["p02"], 2000, 1), { executed: [pastSale(100_000)] }],
    ["PRICE-1", /more than 20%/, price("p03", 2700), {}],
    ["PRICE-2", /more than 50%/, price("p01", 690), {}],
    ["REF-1", /more than is left/, refund("o5", 2500), {}],
    ["REF-2", /above \$30\.00/, refund("o3", 14_900), {}],
    ["REF-3", /above \$150\.00/, refund("o2", 2900), { executed: [pastRefund("other", 14_500)] }],
    ["REF-4", /already had a refund/, refund("o1", 2000), { executed: [pastRefund("o1", 2000)] }],
  ];
  it("covers every rule that can have a card", () => {
    expect(cases.map(([rule]) => rule)).toEqual(Object.keys(RULE_RESULTS).filter((rule) => rule !== "SYS-INVALID" && rule !== "SYS-NOTFOUND"));
  });
  it.each(cases)("%s", (rule, expected, action, values) => {
    expect(decide(action, seedState(values)).rules).toContain(rule);
    const card = words(action, values);
    expect([...card.warnings, card.today?.note].join("\n")).toMatch(expected);
  });
});

describe("text from the agent and the store", () => {
  const html = (card: CardWords) => renderToStaticMarkup(<ApprovalCard status="waiting" words={card} onApprove={() => undefined} onReject={() => undefined} />);
  it("shows a script as plain text", () => {
    const page = html(words(refund("o1", 100), {}, "<script>alert(1)</script>"));
    expect(page).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(page).not.toContain("<script");
  });
  it("removes invisible and direction-changing characters, and keeps real text", () => {
    expect(cleanText("a\u202Eb\u2066c\u200Bd\u0000e\nf\u{E0041}")).toBe("abcde f");
    expect(cleanText("مرحبا 👩‍🍳 ❤️ שלום")).toBe("مرحبا 👩‍🍳 ❤️ שלום");
  });
  it("falls back to the product ID when a title has nothing to see", () => {
    expect(words(sale(["p02"], 1000, 1), withProduct("p02", { title: "\u200B\u200D " })).shortName).toBe("10% off p02");
  });
  it("labels the reason as the agent's words", () => {
    expect(html(words(refund("o1", 100), {}, "Trust me"))).toMatch(/The agent says:<\/p><p>Trust me/);
  });
});

it("the word loss is only used when money is really lost", () => {
  const cards = samples.flatMap((s) => (s.screen === "card" ? [s] : []));
  for (const { id, words: card } of cards) expect(JSON.stringify(card).includes("loss"), id).toBe(id === "blocked");
});

it("each sample shows the state its name says", () => {
  expect(samples.map((s) => [s.id, s.screen === "card" ? s.status : s.screen])).toEqual([
    ["old-stock", "waiting"], ["whole-shop", "waiting"], ["no-cost", "waiting"], ["no-end", "waiting"], ["price", "waiting"],
    ["large-refund", "waiting"], ["sixth-refund", "waiting"], ["blocked", "blocked"], ["expired", "expired"], ["changed", "changed"],
    ["empty", "empty"], ["loading", "loading"],
  ]);
});

it.each([[0, "$0.00"], [5, "$0.05"], [-1_146_490, "-$11,464.90"], [3_474_090, "$34,740.90"]])("%i cents is %s", (cents, text) => {
  expect(money(cents)).toBe(text);
});
