import { describe, expect, it } from "vitest";
import { ServiceError } from "../../src/service/action.ts";
import { approveAction, rejectAction } from "../../src/service/approve.ts";
import { expireOverdue } from "../../src/service/lifecycle.ts";
import { setPaused } from "../../src/service/pause.ts";
import { getAction, openStore } from "../../src/store/repo.ts";
import { allIds, price, refund, sale } from "../state.ts";
import { approvalId, events, MINUTE, priceOf, refundedOn, storeContents, testStore } from "./helpers.ts";

it("approving runs exactly what was asked, once", () => {
  const { store, ask } = testStore();
  const waiting = ask(refund("o3", 14_900));
  expect(approveAction(store, approvalId(waiting)).outcome).toBe("executed");
  expect(approveAction(store, approvalId(waiting)).outcome).toBe("already_decided");
  expect(refundedOn(store, "o3")).toBe(14_900);
  expect(events(store, waiting.id)).toEqual(["received", "pending", "approved", "executed"]);
});

describe("expiry", () => {
  it("works at 14:59 and is expired at exactly 15:00", () => {
    const { store, ask, time } = testStore();
    const [first, second] = [ask(refund("o3", 5000)), ask(price("p06", 19_900))];
    time.now += 15 * MINUTE - 1000;
    expect(approveAction(store, approvalId(first)).outcome).toBe("executed");
    time.now += 1000;
    expect(approveAction(store, approvalId(second)).outcome).toBe("expired");
    expect(refundedOn(store, "o3")).toBe(5000);
    expect(priceOf(store, "p06")).toBe(14_900);
  });

  it("marks overdue actions without anyone pressing approve", () => {
    const { store, ask, time } = testStore();
    const waiting = ask(refund("o3", 5000));
    time.now += 15 * MINUTE;
    expireOverdue(store);
    expect(getAction(store, waiting.id)).toMatchObject({ state: "expired", approval: null });
  });
});

describe("stale: something the approval was tied to has changed", () => {
  it.each([
    ["the price", "UPDATE products SET price_cents = 14000 WHERE id = 'p06'"],
    ["the stock", "UPDATE products SET stock = 17 WHERE id = 'p06'"],
    ["the cost", "UPDATE products SET cost_cents = 7300 WHERE id = 'p06'"],
    ["the payload", `UPDATE actions SET payload_json = replace(payload_json, '19900', '99900')`],
    ["the rules version", "UPDATE approvals SET policy_version = 'older'"],
  ])("%s", (_name, sql) => {
    const { store, ask } = testStore();
    const waiting = ask(price("p06", 19_900));
    store.db.exec(sql);
    const before = storeContents(store);
    const result = approveAction(store, approvalId(waiting));
    expect(result).toMatchObject({ outcome: "stale", action: { state: "stale" } });
    expect(storeContents(store)).toEqual(before);
  });

  it("another refund on the same order", () => {
    const { store, ask } = testStore();
    const waiting = ask(refund("o1", 6000));
    ask(refund("o1", 2000));
    expect(approveAction(store, approvalId(waiting)).outcome).toBe("stale");
    expect(refundedOn(store, "o1")).toBe(2000);
  });
});

describe("checked again on approval", () => {
  it("asks again if a refund elsewhere made the daily total worse", () => {
    const { store, ask } = testStore();
    const waiting = ask(refund("o3", 14_000));
    expect(waiting.rules).toEqual(["REF-2"]);
    ask(refund("o2", 2900));

    const again = approveAction(store, approvalId(waiting));
    expect(again).toMatchObject({ outcome: "asked_again", action: { state: "pending", rules: ["REF-2", "REF-3"] } });
    expect(refundedOn(store, "o3")).toBe(0);
    // The old card cannot be used. The new one can, because it shows the new numbers.
    expect(approveAction(store, approvalId(waiting)).outcome).toBe("already_decided");
    expect(approveAction(store, approvalId(again.action)).outcome).toBe("executed");
    expect(refundedOn(store, "o3")).toBe(14_000);
  });

  it("asks again with the new total, even if no new limit is passed", () => {
    const { store, ask } = testStore();
    const waiting = ask(refund("o3", 4000));
    expect(waiting.preview).toMatchObject({ todayBeforeCents: 0, todayAfterCents: 4000 });
    ask(refund("o2", 1000));
    const again = approveAction(store, approvalId(waiting));
    expect(again).toMatchObject({ outcome: "asked_again", action: { rules: ["REF-2"], preview: { todayBeforeCents: 1000, todayAfterCents: 5000 } } });
    expect(refundedOn(store, "o3")).toBe(0);
    expect(approveAction(store, approvalId(again.action)).outcome).toBe("executed");
  });

  it("does not ask again when something unrelated changed", () => {
    const { store, ask } = testStore();
    const waiting = ask(refund("o3", 4000));
    ask(price("p01", 6500));
    ask(sale(["p02"], 1000, 5));
    expect(approveAction(store, approvalId(waiting)).outcome).toBe("executed");
  });

  it("asks again if a deeper sale has cut the profit left", () => {
    const { store, ask } = testStore();
    const waiting = ask(sale(["p02"], 1000, 10, 60));
    ask(sale(["p02"], 2000, 5));
    const { outcome, action } = approveAction(store, approvalId(waiting));
    expect(outcome).toBe("asked_again");
    // $29.00 at 20% off is $23.20, so each of 10 sales keeps $14.20 instead of $17.10.
    expect([waiting.preview, action.preview]).toMatchObject([{ profitLeftCents: 17_100 }, { profitLeftCents: 14_200 }]);
  });

  it("the new card gets its own 15 minutes", () => {
    const { store, ask, time } = testStore();
    const waiting = ask(refund("o3", 4000));
    ask(refund("o2", 1000));
    time.now += 14 * MINUTE;
    const again = approveAction(store, approvalId(waiting)).action;
    time.now += 14 * MINUTE;
    expect(approveAction(store, approvalId(again)).outcome).toBe("executed");
  });

  it("refuses if it is now blocked: approval never overrides BLOCK", () => {
    const { store, ask } = testStore();
    // $17.40 is above p13's $17.00 cost. A 10% discount that starts later makes it $15.66.
    const waiting = ask(price("p13", 1740));
    expect(waiting.rules).toEqual(["PRICE-1"]);
    expect(ask(sale(["p13"], 1000)).state).toBe("executed");
    const result = approveAction(store, approvalId(waiting));
    expect(result).toMatchObject({ outcome: "blocked", action: { state: "blocked", decision: "BLOCK" } });
    expect(result.action.rules).toContain("MARGIN-1");
    expect(priceOf(store, "p13")).toBe(2200);
  });

  it("cannot run while paused, keeps waiting, and works after resuming", () => {
    const { store, ask } = testStore();
    const waiting = ask(refund("o3", 5000));
    setPaused(store, true);
    expect(approveAction(store, approvalId(waiting))).toMatchObject({ outcome: "paused", action: { state: "pending" } });
    expect(ask(refund("o1", 100)).rules).toEqual(["SYS-PAUSED"]);
    setPaused(store, false);
    expect(approveAction(store, approvalId(waiting)).outcome).toBe("executed");
  });

  it("the agent's rate limit does not stop the merchant", () => {
    const { store, ask } = testStore();
    const waiting = ask(refund("o3", 5000));
    for (let i = 0; i < 40; i++) ask(refund("o1", 0));
    expect(approveAction(store, approvalId(waiting)).outcome).toBe("executed");
  });
});

it("approving a sale starts it on every product, and records the most it could give away", () => {
  const { store, ask } = testStore();
  const waiting = ask(sale(allIds.slice(14), 2500));
  expect(waiting.state).toBe("pending");
  approveAction(store, approvalId(waiting));
  expect(store.db.prepare("SELECT bps, ends_at - starts_at AS ms, (SELECT COUNT(*) FROM discount_products) AS products FROM discounts").get()).toEqual({
    bps: 2500, ms: 7 * 24 * 60 * MINUTE, products: 6,
  });
  expect(store.db.prepare("SELECT kind, amount_cents FROM ledger").all()).toEqual([{ kind: "discount", amount_cents: 159_725 }]);
});

it("rejecting is final", () => {
  const { store, ask } = testStore();
  const waiting = ask(price("p20", 4500));
  expect(rejectAction(store, waiting.id)).toMatchObject({ rejected: true, action: { state: "rejected" } });
  expect(rejectAction(store, waiting.id).rejected).toBe(false);
  expect(approveAction(store, approvalId(waiting)).outcome).toBe("already_decided");
  expect(priceOf(store, "p20")).toBe(3300);
});

it("a crash during approval changes nothing and marks the action failed", () => {
  const { store, ask } = testStore();
  const waiting = ask(price("p06", 19_900));
  store.db.exec(`CREATE TRIGGER broken BEFORE INSERT ON audit WHEN NEW.event = 'executed'
                 BEGIN SELECT RAISE(ABORT, 'disk problem'); END`);
  const before = storeContents(store);
  expect(approveAction(store, approvalId(waiting)).outcome).toBe("failed");
  expect(storeContents(store)).toEqual(before);
  expect(priceOf(store, "p06")).toBe(14_900);
});

it("an unknown approval is an error", () => {
  const { store } = testStore();
  expect(() => approveAction(store, "nope")).toThrow(ServiceError);
  expect(() => rejectAction(store, "nope")).toThrow(ServiceError);
});

it("waiting requests survive a restart", () => {
  const { store, path, time, ask } = testStore();
  const waiting = ask(price("p01", 6500)).id;
  const pending = ask(refund("o3", 5000));
  const reopened = openStore(path, () => time.now);
  expect(getAction(reopened, waiting).state).toBe("executed");
  expect(approveAction(reopened, approvalId(pending)).outcome).toBe("executed");
  reopened.db.close();
  expect(getAction(store, pending.id).state).toBe("executed");
});
