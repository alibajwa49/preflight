import { describe, expect, it } from "vitest";
import { ServiceError } from "../../src/service/action.ts";
import { approveAction } from "../../src/service/approve.ts";
import { setPaused } from "../../src/service/pause.ts";
import { undoAction } from "../../src/service/undo.ts";
import { allIds, HOUR, price, refund, sale } from "../state.ts";
import { approvalId, events, priceOf, refundedOn, storeContents, testStore, value } from "./helpers.ts";

it("clicking undo twice makes one change", () => {
  const { store, ask } = testStore();
  const done = ask(price("p01", 6200));
  expect(undoAction(store, done.id)).toMatchObject({ outcome: "undone", action: { state: "undone" } });
  const after = storeContents(store);
  expect(undoAction(store, done.id).outcome).toBe("already_undone");
  expect(storeContents(store)).toEqual(after);
  expect(priceOf(store, "p01")).toBe(6900);
  expect(events(store, done.id)).toEqual(["received", "executed", "undone"]);
});

describe("price", () => {
  it("refuses if someone else changed the price since", () => {
    const { store, ask } = testStore();
    const done = ask(price("p01", 6200));
    store.db.exec("UPDATE products SET price_cents = 6500 WHERE id = 'p01'");
    const result = undoAction(store, done.id);
    expect(result.outcome).toBe("refused");
    expect(result.message).toMatch(/changed again/);
    expect(priceOf(store, "p01")).toBe(6500);
  });

  it("refuses if later changes brought the price back to the same number", () => {
    const { store, ask } = testStore();
    const first = ask(price("p01", 6500));
    ask(price("p01", 6200));
    ask(price("p01", 6500));
    expect(undoAction(store, first.id).outcome).toBe("refused");
  });

  it("can undo several changes, newest first", () => {
    const { store, ask } = testStore();
    const [first, second] = [ask(price("p01", 6500)), ask(price("p01", 6200))];
    expect(undoAction(store, second.id).outcome).toBe("undone");
    expect(undoAction(store, first.id).outcome).toBe("undone");
    expect(priceOf(store, "p01")).toBe(6900);
  });

  it("still works if only the stock changed", () => {
    const { store, ask } = testStore();
    const done = ask(price("p01", 6200));
    store.db.exec("UPDATE products SET stock = 1 WHERE id = 'p01'");
    expect(undoAction(store, done.id).outcome).toBe("undone");
  });

  it("refuses if the old price would now sell below cost, until the discount ends", () => {
    const { store, ask } = testStore();
    const raise = ask(price("p13", 2600));
    // 30% off $26.00 is $18.20. Off the old $22.00 it is $15.40, below the $17.00 cost.
    const discount = ask(sale(["p13"], 3000, 10));
    const result = undoAction(store, raise.id);
    expect(result.outcome).toBe("refused");
    expect(result.message).toMatch(/below cost/);
    expect(priceOf(store, "p13")).toBe(2600);
    undoAction(store, discount.id);
    expect(undoAction(store, raise.id).outcome).toBe("undone");
  });

  it("does not let a cut and an undo reset the 24-hour price check", () => {
    const { store, ask, time } = testStore();
    const cut = ask(price("p03", 2800));
    time.now += HOUR;
    undoAction(store, cut.id);
    expect(ask(price("p03", 2799)).rules).toEqual(["PRICE-1"]);
  });
});

describe("discount", () => {
  it("ends now, but does not lower the daily total", () => {
    const { store, ask } = testStore();
    // Two at $433.55 make $867.10. Another $348.00 would pass $1,000.00.
    const [a, b] = [ask(sale(["p02"], 1300, 115)), ask(sale(["p02"], 1300, 115))];
    expect([a.state, b.state]).toEqual(["executed", "executed"]);
    expect(undoAction(store, a.id).outcome).toBe("undone");
    expect(undoAction(store, b.id).outcome).toBe("undone");
    expect(value(store, "SELECT COUNT(*) FROM discounts WHERE status = 'active'")).toBe(0);
    expect(ask(sale(["p02"], 1000, 120)).rules).toEqual(["DISC-6"]);
  });

  it("an approved sale can be ended", () => {
    const { store, ask } = testStore();
    const waiting = ask(sale(allIds.slice(14), 2500));
    approveAction(store, approvalId(waiting));
    expect(undoAction(store, waiting.id).outcome).toBe("undone");
    expect(value(store, "SELECT status FROM discounts")).toBe("ended");
  });

  it("refuses if it has already run out", () => {
    const { store, ask, time } = testStore();
    const done = ask(sale(["p02"], 1000, 10, 1));
    time.now += 24 * HOUR;
    expect(undoAction(store, done.id).outcome).toBe("refused");
  });
});

it("refunds cannot be undone, and say so", () => {
  const { store, ask } = testStore();
  const result = undoAction(store, ask(refund("o2", 2900)).id);
  expect(result.outcome).toBe("refused");
  expect(result.message).toMatch(/cannot be undone/);
  expect(refundedOn(store, "o2")).toBe(2900);
});

it("an action that never ran cannot be undone", () => {
  const { store, ask } = testStore();
  expect(undoAction(store, ask(refund("o3", 5000)).id).outcome).toBe("refused");
  expect(undoAction(store, ask(refund("o4", 2400)).id).outcome).toBe("refused");
  expect(() => undoAction(store, "nope")).toThrow(ServiceError);
});

it("the merchant can undo while the agent is paused", () => {
  const { store, ask } = testStore();
  const done = ask(price("p01", 6200));
  setPaused(store, true);
  setPaused(store, true);
  expect(undoAction(store, done.id).outcome).toBe("undone");
  expect(value(store, "SELECT COUNT(*) FROM audit WHERE event = 'paused'")).toBe(1);
});

it("a crash during undo changes nothing", () => {
  const { store, ask } = testStore();
  const done = ask(price("p01", 6200));
  store.db.exec(`CREATE TRIGGER broken BEFORE INSERT ON audit WHEN NEW.event = 'undone'
                 BEGIN SELECT RAISE(ABORT, 'disk problem'); END`);
  const before = storeContents(store);
  expect(() => undoAction(store, done.id)).toThrow("disk problem");
  expect(storeContents(store)).toEqual(before);
});
