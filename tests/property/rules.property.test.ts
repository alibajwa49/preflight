import * as fc from "fast-check";
import { expect, it } from "vitest";
import { decide, type Action, type State } from "../../src/rules/decide.ts";
import { RULE_RESULTS } from "../../src/rules/limits.ts";
import { allIds, NOW, pastPrice, pastRefund, pastSale, price, refund, sale, seedState } from "../state.ts";

const STRICTNESS = { ALLOW: 0, APPROVAL: 1, BLOCK: 2 } as const;
const ids = fc.uniqueArray(fc.constantFrom(...allIds), { minLength: 1 });
const id = fc.constantFrom(...allIds);
const amount = fc.integer({ min: -10, max: 40_000 });
const orNull = (max: number) => fc.option(fc.integer({ min: 1, max }), { nil: null });
const ago = fc.integer({ min: 0, max: 48 * 3_600_000 }).map((ms) => NOW - ms);

const discount = fc.tuple(ids, fc.integer({ min: 1, max: 10_000 }), orNull(300), orNull(60));
const action: fc.Arbitrary<Action> = fc.oneof(
  discount.map((parts) => sale(...parts)),
  fc.tuple(id, amount).map((parts) => price(...parts)),
  fc.tuple(fc.constantFrom("o1", "o2", "o3", "o4", "o5", "o9"), amount).map((parts) => refund(...parts)),
);
const cents = fc.integer({ min: 1, max: 60_000 });
const state: fc.Arbitrary<State> = fc
  .record({
    paused: fc.boolean(),
    activeDiscounts: fc.array(fc.record({ bps: fc.integer({ min: 1, max: 7000 }), productIds: ids }), { maxLength: 2 }),
    executed: fc.array(
      fc.oneof(
        fc.tuple(cents, ago).map((parts) => pastSale(...parts)),
        fc.tuple(fc.constantFrom("o1", "o2"), cents, ago).map((parts) => pastRefund(...parts)),
        fc.tuple(id, cents, ago).map((parts) => pastPrice(...parts)),
      ),
      { maxLength: 6 },
    ),
    requestTimesMs: fc.array(ago, { maxLength: 40 }),
  })
  .map((values) => seedState(values));

it("the decision is always the strictest rule that matched", async () => {
  await fc.assert(fc.property(action, state, (a, s) => {
    const { decision, rules } = decide(a, s);
    const strictest = Math.max(0, ...rules.map((rule) => STRICTNESS[RULE_RESULTS[rule]]));
    expect(STRICTNESS[decision]).toBe(strictest);
  }));
});

it("nothing runs by itself while paused, below cost, or with an unknown cost", async () => {
  await fc.assert(fc.property(action, state, (a, s) => {
    const { decision, preview } = decide(a, s);
    if (s.paused) expect(decision).toBe("BLOCK");
    if (decision !== "ALLOW") return;
    expect(preview).not.toBeNull();
    if (preview && preview.type !== "refund") expect([preview.belowCost, preview.costUnknown]).toEqual([[], []]);
  }));
});

it("a larger discount never gets a less strict decision", async () => {
  await fc.assert(fc.property(discount, fc.integer({ min: 1, max: 10_000 }), state, ([products, one, units, days], two, s) => {
    const at = (bps: number) => STRICTNESS[decide(sale(products, bps, units, days), s).decision];
    expect(at(Math.max(one, two))).toBeGreaterThanOrEqual(at(Math.min(one, two)));
  }));
});

it("more refunded today never makes the next refund easier", async () => {
  await fc.assert(fc.property(cents, cents, state, (asked, extra, s) => {
    const more = { ...s, executed: [...s.executed, pastRefund("other", extra)] };
    const strictness = (current: State) => STRICTNESS[decide(refund("o3", asked), current).decision];
    expect(strictness(more)).toBeGreaterThanOrEqual(strictness(s));
  }));
});

it("a safer option never sells below cost and never asks for a bigger discount", async () => {
  await fc.assert(fc.property(discount, state, ([products, bps, units, days], s) => {
    const { safer, decision } = decide(sale(products, bps, units, days), s);
    if (!safer) return;
    expect(decision).toBe("BLOCK");
    expect(safer.bps).toBeLessThanOrEqual(Math.min(bps, 3000));
    expect(decide(sale([...safer.productIds], safer.bps, units, days), s).decision).not.toBe("BLOCK");
  }));
});
