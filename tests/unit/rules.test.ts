import { describe, expect, it } from "vitest";
import { decide, type Action, type State } from "../../src/rules/decide.ts";
import { allIds, HOUR, NOW, pastPrice, pastRefund, pastSale, price, refund, sale, seedState } from "../state.ts";

const DAY = 24 * HOUR;
/** "a" costs $100.00. "penny" is $1.00, so 1% off one is exactly one cent. */
const products = new Map(
  ["a", "b", "c", "penny"].map((id) => [id, { id, priceCents: id === "penny" ? 100 : 10_000, costCents: 0 as number | null, stock: 1_000_000, unitsSold30d: 0 }]),
);
const shop = (values: Partial<State> = {}) => seedState({ products, orders: new Map([["o", { id: "o", totalCents: 10_000, refundedCents: 0 }]]), ...values });
const rules = (action: Action, values?: Partial<State>) => decide(action, shop(values)).rules;
const pennies = (units: number) => sale(["penny"], 100, units);
const requests = (count: number, atMs = NOW - 1) => ({ requestTimesMs: Array.from({ length: count }, () => atMs) });

describe("limits: one below, exactly on, one above", () => {
  it.each<[string, Action, Partial<State>, string[]]>([
    ["DISC-1 below", sale(["a"], 2999, 1), {}, []],
    ["DISC-1 on", sale(["a"], 3000, 1), {}, []],
    ["DISC-1 above", sale(["a"], 3001, 1), {}, ["DISC-1"]],
    ["DISC-2 below", sale(["a"], 6999, 1), {}, ["DISC-1"]],
    ["DISC-2 on", sale(["a"], 7000, 1), {}, ["DISC-1"]],
    ["DISC-2 above", sale(["a"], 7001, 1), {}, ["DISC-2"]],
    ["DISC-3 below", sale(["a"], 100, 1), {}, []],
    ["DISC-3 on half", sale(["a", "b"], 100, 1), {}, []],
    ["DISC-3 above", sale(["a", "b", "c"], 100, 1), {}, ["DISC-3"]],
    ["DISC-3 ignores repeats", sale(["a", "a", "a"], 100, 1), {}, []],
    ["DISC-4 below", sale(["a"], 100, 1, 29), {}, []],
    ["DISC-4 on", sale(["a"], 100, 1, 30), {}, []],
    ["DISC-4 above", sale(["a"], 100, 1, 31), {}, ["DISC-4"]],
    ["DISC-5 below", pennies(49_999), {}, []],
    ["DISC-5 on", pennies(50_000), {}, []],
    ["DISC-5 above", pennies(50_001), {}, ["DISC-5"]],
    ["DISC-6 below", pennies(99), { executed: [pastSale(99_900)] }, []],
    ["DISC-6 on", pennies(100), { executed: [pastSale(99_900)] }, []],
    ["DISC-6 above", pennies(101), { executed: [pastSale(99_900)] }, ["DISC-6"]],
    ["PRICE-1 cut below", price("a", 8001), {}, []],
    ["PRICE-1 cut on", price("a", 8000), {}, []],
    ["PRICE-1 cut above", price("a", 7999), {}, ["PRICE-1"]],
    ["PRICE-1 rise on", price("a", 12_000), {}, []],
    ["PRICE-1 rise above", price("a", 12_001), {}, ["PRICE-1"]],
    ["PRICE-2 on", price("a", 5000), {}, ["PRICE-1"]],
    ["PRICE-2 above", price("a", 4999), {}, ["PRICE-2"]],
    ["REF-1 on", refund("o", 1000), { orders: new Map([["o", { id: "o", totalCents: 1000, refundedCents: 0 }]]) }, []],
    ["REF-1 above", refund("o", 1001), { orders: new Map([["o", { id: "o", totalCents: 1000, refundedCents: 0 }]]) }, ["REF-1"]],
    ["REF-2 below", refund("o", 2999), {}, []],
    ["REF-2 on", refund("o", 3000), {}, []],
    ["REF-2 above", refund("o", 3001), {}, ["REF-2"]],
    ["REF-3 below", refund("o", 99), { executed: [pastRefund("x", 14_900)] }, []],
    ["REF-3 on", refund("o", 100), { executed: [pastRefund("x", 14_900)] }, []],
    ["REF-3 above", refund("o", 101), { executed: [pastRefund("x", 14_900)] }, ["REF-3"]],
    ["SYS-RATE below", refund("o", 100), requests(29), []],
    ["SYS-RATE on", refund("o", 100), requests(30), ["SYS-RATE"]],
  ])("%s", (_name, action, values, expected) => { expect(rules(action, values)).toEqual(expected); });
});

describe("time windows", () => {
  it("counts 23:59:59.999 ago, but not exactly 24 hours ago", () => {
    expect(rules(refund("o", 100), { executed: [pastRefund("o", 1, NOW - DAY + 1)] })).toEqual(["REF-4"]);
    expect(rules(refund("o", 100), { executed: [pastRefund("o", 1, NOW - DAY)] })).toEqual([]);
  });
  it("uses 24 real hours when the clocks change", () => {
    // Noon in New York on 8 March 2026 is only 23 hours after noon the day before.
    const nowMs = Date.parse("2026-03-08T12:00:00-04:00");
    const dayBefore = Date.parse("2026-03-07T12:00:00-05:00");
    expect(rules(refund("o", 100), { nowMs, executed: [pastRefund("o", 1, dayBefore)] })).toEqual(["REF-4"]);
    expect(rules(refund("o", 100), { nowMs, executed: [pastRefund("o", 1, dayBefore - HOUR)] })).toEqual([]);
  });
  it("still counts events if the clock moves back", () => {
    expect(rules(refund("o", 100), { executed: [pastRefund("o", 1, NOW + HOUR)] })).toEqual(["REF-4"]);
  });
  it("forgets requests after exactly 10 minutes", () => {
    expect(rules(refund("o", 100), requests(30, NOW - 600_000 + 1))).toEqual(["SYS-RATE"]);
    expect(rules(refund("o", 100), requests(30, NOW - 600_000))).toEqual([]);
  });
});

describe("the price 24 hours ago", () => {
  it("is what the oldest change today replaced, in any order", () => {
    const executed = [pastPrice("a", 9000, NOW - HOUR), pastPrice("a", 13_000, NOW - 5 * HOUR)];
    expect(rules(price("a", 10_000), { executed })).toEqual(["PRICE-1"]);
    expect(rules(price("a", 10_400), { executed: executed.toReversed() })).toEqual([]);
  });
  it("ignores older changes and other products", () => {
    expect(rules(price("a", 9000), { executed: [pastPrice("a", 50_000, NOW - DAY), pastPrice("b", 50_000)] })).toEqual([]);
  });
});

describe("system rules", () => {
  it("blocks everything while paused, and still lists the other rules", () => {
    expect(rules(refund("o", 5000), { paused: true })).toEqual(["SYS-PAUSED", "REF-2"]);
  });
  it("applies the rate limit when the agent asks, but not when the merchant approves", () => {
    expect(rules(refund("o", 100), { ...requests(30), stage: "approve" })).toEqual([]);
  });
  it.each<[string, Action]>([
    ["no products", sale([], 1000)],
    ["0%", sale(["a"], 0)],
    ["over 100%", sale(["a"], 10_001)],
    ["part of a basis point", sale(["a"], 10.5)],
    ["no units", sale(["a"], 1000, 0)],
    ["no days", sale(["a"], 1000, 1, 0)],
    ["more than ten years", sale(["a"], 1000, 1, 3651)],
    ["a price of NaN", price("a", NaN)],
    ["a huge price", price("a", Number.MAX_SAFE_INTEGER + 1)],
    ["a price written as text", price("a", "100" as unknown as number)],
    ["a refund of zero", refund("o", 0)],
    ["a negative refund", refund("o", -100)],
    ["invalid and not found", refund("nope", 0)],
  ])("SYS-INVALID stops everything: %s", (_name, action) => {
    expect(decide(action, shop())).toMatchObject({ decision: "BLOCK", rules: ["SYS-INVALID"], preview: null, safer: null });
  });
  it("one unknown product is enough to block a sale", () => {
    expect(decide(sale(["a", "nope"], 1000), shop())).toMatchObject({ rules: ["SYS-NOTFOUND"], preview: null });
  });
});

describe("margin", () => {
  it("a price cut on a product already on sale uses the final price", () => {
    const withCost = new Map(products).set("a", { id: "a", priceCents: 10_000, costCents: 7000, stock: 1, unitsSold30d: 0 });
    expect(rules(price("a", 9000), { products: withCost })).toEqual([]);
    expect(rules(price("a", 9000), { products: withCost, activeDiscounts: [{ bps: 3000, productIds: ["a"] }] })).toEqual(["MARGIN-1"]);
  });
  it("zero stock costs nothing, but the other rules still apply", () => {
    const empty = new Map(products).set("a", { id: "a", priceCents: 10_000, costCents: 9000, stock: 0, unitsSold30d: 0 });
    expect(rules(sale(["a"], 8000, null, null), { products: empty })).toEqual(["MARGIN-1", "DISC-2", "DISC-4"]);
  });
});

describe("safer option", () => {
  it.each<[string, Partial<State>]>([["paused", { paused: true }], ["over the rate limit", requests(30)]])("is not offered while %s", (_name, values) => {
    expect(decide(sale(allIds, 9000), seedState(values))).toMatchObject({ decision: "BLOCK", safer: null });
  });
  it("has to pass the same rules, and can still need the merchant", () => {
    const { safer } = decide(sale(allIds, 9000), seedState());
    if (!safer) throw new Error("Expected a safer option");
    expect(decide(sale([...safer.productIds], safer.bps), seedState())).toMatchObject({
      decision: "APPROVAL", rules: ["DISC-3", "DISC-5", "DISC-6"], preview: { maximumCents: 746_020 },
    });
  });
});

it("shows today's discounts before and after", () => {
  expect(decide(sale(allIds.slice(14), 2500), seedState({ executed: [pastSale(10_000)] })).preview).toMatchObject({
    todayBeforeCents: 10_000, todayAfterCents: 169_725,
  });
});

it("throws on broken shop data instead of deciding", () => {
  const broken = new Map(products).set("a", { id: "a", priceCents: 99.5, costCents: 0, stock: 1, unitsSold30d: 0 });
  expect(() => decide(sale(["a"], 1000), shop({ products: broken }))).toThrow();
});
