import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, onTestFinished } from "vitest";
import { ServiceError } from "../../src/service/action.ts";
import { submitAction } from "../../src/service/submit.ts";
import { cases } from "../cases.ts";
import { planRows } from "../plan.ts";
import { allIds, HOUR, price, refund, sale } from "../state.ts";
import { approvalId, events, priceOf, refundedOn, storeContents, testStore, value } from "./helpers.ts";

describe("each decision does what it says", () => {
  it("allowed: runs at once, with a ledger row and an audit trail", () => {
    const { store, ask } = testStore();
    const action = ask(refund("o2", 2900));
    expect(action).toMatchObject({ state: "executed", decision: "ALLOW", approval: null });
    expect(refundedOn(store, "o2")).toBe(2900);
    expect(value(store, "SELECT amount_cents FROM ledger WHERE action_id = ?", action.id)).toBe(2900);
    expect(events(store, action.id)).toEqual(["received", "executed"]);
  });

  it("pending: changes nothing yet", () => {
    const { store, ask } = testStore();
    const before = storeContents(store);
    const action = ask(refund("o3", 14_900));
    expect(action).toMatchObject({ state: "pending", rules: ["REF-2"] });
    expect(approvalId(action)).toBeTruthy();
    expect(storeContents(store)).toEqual(before);
  });

  it("blocked: changes nothing and offers no approval", () => {
    const { store, ask } = testStore();
    const before = storeContents(store);
    expect(ask(price("p01", 690))).toMatchObject({ state: "blocked", approval: null });
    expect(storeContents(store)).toEqual(before);
  });

  it("gives the plan's answer for every case that needs no history", () => {
    const rows = planRows(/^[RS]\d\d$/).filter(([id = ""]) => cases[id]?.length === 1);
    expect(rows).toHaveLength(32);
    for (const [id = "", , , decision, rules = ""] of rows) {
      const found = cases[id];
      if (!found) throw new Error("No request for this case");
      const action = testStore().ask(found[0]);
      expect({ id, decision: action.decision, rules: action.rules.toSorted() }).toEqual({ id, decision, rules: rules === "none" ? [] : rules.split(", ").sort() });
    }
  });

  it("a blocked sale saves its preview and a safer option, which the agent can send", () => {
    const { ask } = testStore();
    const blocked = ask(sale(allIds, 9000), { key: "big" });
    expect(blocked).toMatchObject({ state: "blocked", preview: { maximumCents: 3_474_090 }, safer: { bps: 2000 } });
    // A retry gets the same answer, safer option included.
    expect(ask(sale(allIds, 9000), { key: "big" })).toEqual(blocked);
    expect(ask(sale([...(blocked.safer?.productIds ?? [])], 2000)).state).toBe("pending");
  });
});

describe("idempotency", () => {
  it("a retry after a lost response runs once", () => {
    const { store, ask } = testStore();
    const first = ask(refund("o1", 2000), { key: "same" });
    expect(ask(refund("o1", 2000), { key: "same" }).id).toBe(first.id);
    expect(refundedOn(store, "o1")).toBe(2000);
    expect(value(store, "SELECT COUNT(*) FROM ledger")).toBe(1);
  });

  it("the same key with different details is an error", () => {
    const { store, ask } = testStore();
    ask(refund("o1", 2000), { key: "same" });
    expect(() => ask(refund("o1", 2001), { key: "same" })).toThrow(ServiceError);
    expect(refundedOn(store, "o1")).toBe(2000);
  });

  it("product order and duplicates count as the same request", () => {
    const { ask } = testStore();
    const first = ask(sale(["p02", "p03"], 1000), { key: "same" });
    expect(ask(sale(["p03", "p02", "p03"], 1000), { key: "same" }).id).toBe(first.id);
  });

  it("different agents can use the same key", () => {
    const { ask } = testStore();
    expect(ask(refund("o1", 100), { key: "same", agentId: "one" }).id).not.toBe(ask(refund("o3", 100), { key: "same", agentId: "two" }).id);
  });
});

describe("running totals come from what really ran", () => {
  it("five $29 refunds run and the sixth waits", () => {
    const { store, ask } = testStore();
    const add = store.db.prepare("INSERT INTO orders (id, total_cents) VALUES (?, 2900)");
    const ids = ["d1", "d2", "d3", "d4", "d5", "d6"];
    ids.forEach((id) => add.run(id));
    expect(ids.map((id, i) => ask(refund(id, 2900), { agentId: `agent-${i}` }).state)).toEqual([
      "executed", "executed", "executed", "executed", "executed", "pending",
    ]);
  });

  it("waiting and blocked requests do not count", () => {
    const { ask } = testStore();
    ask(refund("o3", 14_900));
    ask(refund("o4", 2400));
    expect(ask(refund("o2", 2900)).state).toBe("executed");
  });

  it("small price cuts add up, and stop counting after exactly 24 hours", () => {
    const { store, ask, time } = testStore();
    expect(ask(price("p03", 3200)).state).toBe("executed");
    time.now += HOUR;
    expect(ask(price("p03", 2900)).state).toBe("executed");
    expect(ask(price("p03", 2700)).rules).toEqual(["PRICE-1"]);
    time.now += 23 * HOUR;
    expect(ask(price("p03", 2700)).state).toBe("executed");
    expect(priceOf(store, "p03")).toBe(2700);
  });

  it("the 31st write request in ten minutes is blocked, counting blocked ones", () => {
    const { ask } = testStore();
    for (let i = 0; i < 30; i++) ask(refund("o1", 0));
    expect(ask(refund("o1", 100)).rules).toEqual(["SYS-RATE"]);
    expect(ask(refund("o1", 100), { agentId: "another" }).state).toBe("executed");
  });

  it("an active discount affects later price changes, until it ends", () => {
    const { ask, time } = testStore();
    ask(sale(["p13"], 2000, 10, 1));
    // 20% off $22.00 is $17.60. A cut to $21.00 would sell at $16.80, below the $17.00 cost.
    expect(ask(price("p13", 2100)).rules).toEqual(["MARGIN-1"]);
    time.now += 24 * HOUR;
    expect(ask(price("p13", 2100)).state).toBe("executed");
  });

});

describe("input", () => {
  const base = { agentId: "agent", idempotencyKey: "k", reason: "r" };
  it.each<[string, unknown]>([
    ["an unknown field", { ...base, action: { ...refund("o1", 100), approved: true } }],
    ["an unknown top-level field", { ...base, action: refund("o1", 100), admin: true }],
    ["a decimal", { ...base, action: refund("o1", 10.5) }],
    ["NaN", { ...base, action: refund("o1", NaN) }],
    ["a number sent as text", { ...base, action: { type: "refund", orderId: "o1", amountCents: "100" } }],
    ["a very large integer", { ...base, action: refund("o1", 2 ** 60) }],
    ["an unknown action", { ...base, action: { type: "approve", id: "x" } }],
    ["an action this version leaves out", { ...base, action: { type: "gift_card", amountCents: 100 } }],
    ["a very long reason", { ...base, reason: "x".repeat(501), action: refund("o1", 100) }],
    ["a missing key", { agentId: "agent", reason: "r", action: refund("o1", 100) }],
    ["nothing", undefined],
  ])("rejects %s and saves nothing", (_name, input) => {
    const { store } = testStore();
    expect(() => submitAction(store, input)).toThrow(ServiceError);
    expect(value(store, "SELECT COUNT(*) FROM actions")).toBe(0);
  });

  it("does not repeat the input in error messages", () => {
    const { store } = testStore();
    const input = { ...base, action: { type: "refund", orderId: "o1", amountCents: "SECRET" } };
    expect(() => submitAction(store, input)).toThrow(/^Invalid input in: action\.amountCents$/);
  });

  it("keeps emoji and right-to-left text in a reason, and removes characters that disguise it", () => {
    const { ask } = testStore();
    expect(ask(refund("o1", 100), { reason: "\u2066قميص 👨‍👩‍👧 \u202Egnp exe\u0000" }).reason).toBe("قميص 👨‍👩‍👧 gnp exe");
  });

  it("treats SQL in text as text", () => {
    const { store, ask } = testStore();
    expect(ask(refund("o1'; DROP TABLE orders;--", 1)).rules).toEqual(["SYS-NOTFOUND"]);
    expect(value(store, "SELECT COUNT(*) FROM orders")).toBe(5);
  });
});

describe("fails closed", () => {
  it("if the audit row cannot be written, the change is not saved either", () => {
    const { store, ask } = testStore();
    store.db.exec(`CREATE TRIGGER broken BEFORE INSERT ON audit WHEN NEW.event = 'executed'
                   BEGIN SELECT RAISE(ABORT, 'disk problem'); END`);
    const before = storeContents(store);
    const action = ask(refund("o2", 2900));
    expect(action.state).toBe("failed");
    expect(storeContents(store)).toEqual(before);
    expect(events(store, action.id)).toEqual(["failed"]);
  });

  it("if a rule throws, nothing changes", () => {
    const { store, ask } = testStore();
    // Price times discount is too large to calculate exactly, so the engine throws.
    store.db.prepare("UPDATE products SET price_cents = ? WHERE id = 'p01'").run(Number.MAX_SAFE_INTEGER);
    const before = storeContents(store);
    expect(ask(sale(["p01"], 1000))).toMatchObject({ state: "failed", decision: null });
    expect(storeContents(store)).toEqual(before);
  });
});

describe("the database is a second line of defence", () => {
  it.each([
    "UPDATE products SET price_cents = 0 WHERE id = 'p01'",
    "UPDATE products SET price_cents = 10.5 WHERE id = 'p01'",
    "UPDATE products SET stock = -1 WHERE id = 'p01'",
    "UPDATE orders SET refunded_cents = total_cents + 1 WHERE id = 'o1'",
    "UPDATE audit SET actor = 'x'",
    "DELETE FROM audit",
    "INSERT OR REPLACE INTO audit SELECT * FROM audit",
    "UPDATE ledger SET amount_cents = 0",
    "DELETE FROM ledger",
  ])("refuses: %s", (sql) => {
    const { store, ask } = testStore();
    ask(refund("o1", 100));
    expect(() => store.db.exec(sql)).toThrow();
  });

  it("raises a row's version on every change", () => {
    const { store, ask } = testStore();
    const version = () => value(store, "SELECT version FROM products WHERE id = 'p01'");
    store.db.exec("UPDATE products SET stock = stock - 1 WHERE id = 'p01'");
    expect(version()).toBe(2);
    ask(price("p01", 6500));
    expect(version()).toBe(3);
  });
});

it("creates a database once, and never overwrites one", () => {
  const folder = mkdtempSync(join(tmpdir(), "preflight-create-"));
  onTestFinished(() => { rmSync(folder, { recursive: true }); });
  const run = () => spawnSync(process.execPath, ["src/store/create.ts", join(folder, "shop.db"), "--demo"], { encoding: "utf8" });
  expect(run().stdout).toContain("20 products and 11 orders");
  expect(run()).toMatchObject({ status: 1, stderr: expect.stringContaining("already exists. Nothing was changed.") as string });
});
