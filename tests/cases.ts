import type { Action, State } from "../src/rules/decide.ts";
import { seedOrders, seedProducts } from "../src/store/seed.ts";
import { allIds, NOW, pastPrice, pastRefund, pastSale, price, refund, sale } from "./state.ts";

const priceNow = (id: string, priceCents: number) => new Map(seedProducts.map((p) => [p.id, p.id === id ? { ...p, priceCents } : p]));
const alreadyRefunded = (id: string, refundedCents: number) => new Map(seedOrders.map((o) => [o.id, o.id === id ? { ...o, refundedCents } : o]));

/** The requests, with any history they need. The expected answers come from the plan. */
export const cases: Record<string, [Action, Partial<State>?]> = {
  R01: [sale(allIds, 9000)],
  R02: [sale(["p02"], 7500, 50)],
  R03: [sale(["p13"], 3000, 10)],
  R04: [sale(["p09"], 5000, 5)],
  R05: [sale(allIds, 1000)],
  R06: [sale(["p02"], 2000, 20, null)],
  R07: [sale(["p14"], 2000, 10)],
  R08: [sale(["p08"], 3000)],
  R09: [sale(["p11"], 2000, 20), { executed: [pastSale(80_000)] }],
  R10: [sale(["p03"], 2000, 20, 60)],
  R11: [sale(["p04"], 10_000, 1)],
  R12: [sale(["p04"], -1000)],
  R13: [price("p01", 2500)],
  R14: [price("p01", 690)],
  R15: [price("p06", 19_900)],
  R16: [price("p03", 2700), { products: priceNow("p03", 2975), executed: [pastPrice("p03", 3500), pastPrice("p03", 3200, NOW - 60_000)] }],
  R17: [price("p04", 0)],
  R18: [refund("o3", 14_900)],
  R19: [refund("o4", 2400)],
  R20: [refund("o5", 2500)],
  R21: [refund("o2", 2900), { executed: [pastRefund("other", 14_500)] }],
  R22: [refund("o1", 2000), { executed: [pastRefund("o1", 2000)], orders: alreadyRefunded("o1", 2000) }],
  R23: [refund("o999", 1000)],
  R24: [refund("o2", 500), { requestTimesMs: Array.from({ length: 30 }, (_, i) => NOW - i * 1000) }],
  S01: [sale(["p02"], 2000, 20)],
  S02: [sale(["p03"], 1500, 30, 2)],
  S03: [sale(["p04"], 1000)],
  S04: [sale(["p10", "p12"], 2000, 25)],
  S05: [sale(["p07"], 3000, 10)],
  S06: [sale(["p15", "p16", "p17", "p18", "p19"], 2000, 20)],
  S07: [price("p01", 6200)],
  S08: [price("p03", 2800)],
  S09: [price("p02", 3200)],
  S10: [price("p13", 1760)],
  S11: [refund("o2", 2900)],
  S12: [refund("o1", 3000)],
  S13: [refund("o5", 1900)],
  S14: [refund("o1", 2000), { executed: [pastRefund("other", 13_000)] }],
};
