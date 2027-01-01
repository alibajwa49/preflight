import { expect, it } from "vitest";
import { decide, type Action, type State } from "../../src/rules/decide.ts";
import { isWorse } from "../../src/rules/worse.ts";
import { NOW, pastRefund, pastSale, price, refund, sale, seedState } from "../state.ts";

const on = (bps: number, id: string): Partial<State> => ({ activeDiscounts: [{ bps, productIds: [id] }] });

/** Each row: the request, what the merchant saw, what is true now, and if that is worse. */
it.each<[string, Action, Partial<State>, Partial<State>, boolean]>([
  ["nothing changed", sale(["p02"], 2000), {}, {}, false],
  ["higher discount total today", sale(["p02"], 2000), {}, { executed: [pastSale(1)] }, true],
  ["lower discount total today", sale(["p02"], 2000), { executed: [pastSale(1)] }, {}, false],
  ["higher refund total today", refund("o3", 4000), {}, { executed: [pastRefund("o1", 1)] }, true],
  ["a refund from today is now over 24 hours old", refund("o3", 4000), { executed: [pastRefund("o1", 1)] }, { executed: [pastRefund("o1", 1, NOW - 86_400_000)] }, false],
  ["a deeper sale started, so less profit is left", sale(["p02"], 1000), {}, on(2000, "p02"), true],
  ["a sale ended, so more sales are needed to break even", sale(["p02"], 2000), on(1000, "p02"), {}, true],
  ["a sale started, so a new price keeps less", price("p03", 2700), {}, on(1000, "p03"), true],
  ["a refund on the same order is a new reason to ask", refund("o3", 4000), {}, { executed: [pastRefund("o3", 1)] }, true],
])("%s", (_name, action, before, after, expected) => {
  expect(isWorse(decide(action, seedState(after)), decide(action, seedState(before)))).toBe(expected);
});

it("a missing preview is always worse", () => {
  const seen = decide(refund("o3", 4000), seedState());
  expect(isWorse({ rules: [], preview: null }, seen)).toBe(true);
  expect(isWorse(seen, { rules: seen.rules, preview: null })).toBe(true);
});
