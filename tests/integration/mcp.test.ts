import { spawnSync } from "node:child_process";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { describe, expect, it, onTestFinished } from "vitest";
import { approveAction } from "../../src/service/approve.ts";
import { setPaused } from "../../src/service/pause.ts";
import { openStore } from "../../src/store/repo.ts";
import { priceOf, refundedOn, storeContents, testStore, value } from "./helpers.ts";

const SPEC_VERSION = "2026-07-28";
const SERVER = new URL("../../src/mcp/server.ts", import.meta.url).pathname;

interface Output {
  action_id: string;
  state: string;
  message: string;
  hint?: string;
  rules: { id: string; meaning: string }[];
  preview: Record<string, unknown> | null;
  safer_option?: { product_ids: string[]; discount_bps: number };
}

/** Starts the real server as its own process and connects the official client. */
async function connect(agentId = "test-agent", mode: "legacy" | { pin: string } = { pin: SPEC_VERSION }) {
  const { store, path } = testStore();
  // The server uses the real time, so the merchant's side of the test must too.
  const merchant = openStore(path);
  onTestFinished(() => { merchant.db.close(); });
  const open = async (name: string) => {
    const client = new Client({ name: "test", version: "1.0.0" }, { versionNegotiation: { mode } });
    const errors: Error[] = [];
    client.onerror = (error) => errors.push(error);
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [SERVER],
        env: { PREFLIGHT_AGENT_ID: name, PREFLIGHT_DB: path },
        stderr: "ignore",
      }),
    );
    onTestFinished(() => client.close());
    let count = 0;
    const call = async (tool: string, args: Record<string, unknown> = {}) => {
      const result = await client.callTool({ name: tool, arguments: args });
      const text = (result.content as { type: string; text: string }[])[0]?.text ?? "";
      return { isError: result.isError === true, text, output: result.structuredContent as unknown as Output };
    };
    const ask = (tool: string, args: Record<string, unknown>) =>
      call(tool, { idempotency_key: `key-${++count}`, reason: "Test", ...args });
    return { client, errors, call, ask };
  };
  return { store, merchant, path, open, ...(await open(agentId)) };
}

it("lists exactly the tools in the plan, with nothing to approve, undo, pause or change settings", async () => {
  const { client, errors } = await connect();
  const { tools } = await client.listTools();
  expect(tools.map((t) => t.name).toSorted()).toEqual([
    "get_action_status", "get_order", "get_product", "list_orders", "list_products",
    "request_discount", "request_price_change", "request_refund",
  ]);
  for (const tool of tools) {
    const isWrite = tool.name.startsWith("request_");
    expect(tool.annotations?.readOnlyHint).toBe(!isWrite);
    expect(tool.inputSchema.additionalProperties).toBe(false);
    expect(Object.keys(tool.inputSchema.properties ?? {})).not.toContain("agent_id");
    if (isWrite) expect(tool.inputSchema.required).toEqual(expect.arrayContaining(["idempotency_key", "reason"]));
  }
  expect(errors).toEqual([]);
});

it("speaks the version in the plan, and still serves older clients", async () => {
  const current = await connect();
  expect(current.client.getNegotiatedProtocolVersion()).toBe(SPEC_VERSION);

  const older = await connect("older", "legacy");
  expect(older.client.getNegotiatedProtocolVersion()).toMatch(/^2025-/);
  expect((await older.ask("request_refund", { order_id: "o1", amount_cents: 100 })).output.state).toBe("executed");
  expect((await older.ask("request_refund", { order_id: "o4", amount_cents: 2400 })).output.state).toBe("blocked");
});

describe("one request of each kind", () => {
  it("allowed: runs, and the result says so", async () => {
    const { merchant, ask } = await connect();
    const { isError, output, text } = await ask("request_refund", { order_id: "o2", amount_cents: 2900 });
    expect(isError).toBe(false);
    expect(output).toMatchObject({ state: "executed", rules: [], preview: { type: "refund", amount_cents: 2900, left_on_order_cents: 2900, refunds_today_after_cents: 2900 } });
    expect(JSON.parse(text)).toEqual(output);
    expect(refundedOn(merchant, "o2")).toBe(2900);
  });

  it("pending: is a normal result that says nothing has changed, then follows the merchant's answer", async () => {
    const { merchant, ask, call } = await connect();
    const { isError, output } = await ask("request_price_change", { product_id: "p06", new_price_cents: 19_900 });
    expect(isError).toBe(false);
    expect(output.state).toBe("pending");
    expect(output.message).toMatch(/Nothing has changed yet/);
    expect(output.rules).toEqual([{ id: "PRICE-1", meaning: "The price would differ by over 20% from 24 hours ago." }]);
    expect(JSON.stringify(output)).not.toMatch(/approval_?id/i);
    expect(priceOf(merchant, "p06")).toBe(14_900);

    const id = value(merchant, "SELECT id FROM approvals") as string;
    approveAction(merchant, id);
    const status = await call("get_action_status", { action_id: output.action_id });
    expect(status.output.state).toBe("executed");
    expect(priceOf(merchant, "p06")).toBe(19_900);
  });

  it("blocked: is an error with a hint, and the safer attempt gets further (demo)", async () => {
    const { merchant, call, ask } = await connect();
    const { products } = (await call("list_products")).output as unknown as { products: { id: string; days_since_last_sale: number }[] };
    const sale = { discount_bps: 9000, max_units: null, duration_days: 7 };
    const blocked = await ask("request_discount", { ...sale, product_ids: products.map((p) => p.id) });
    expect(blocked.isError).toBe(true);
    expect(blocked.output.state).toBe("blocked");
    expect(blocked.output.preview).toMatchObject({
      type: "discount", maximum_discount_cents: 3_474_090, usual_pace_discount_cents: 225_450, profit_left_cents: -1_146_490,
      unknown_cost_product_ids: ["p14"], break_even: { times_as_many: null },
    });
    expect(blocked.output.preview?.["below_cost_product_ids"]).toHaveLength(19);
    expect(blocked.output.hint).toMatch(/70%.*safer_option/);

    // The safer option is a new request, and here it still has to wait.
    expect(blocked.output.safer_option).toMatchObject({ discount_bps: 2000 });
    expect(blocked.output.safer_option?.product_ids).toHaveLength(19);
    const option = await ask("request_discount", { ...sale, ...blocked.output.safer_option });
    expect(option).toMatchObject({ isError: false, output: { state: "pending" } });
    expect(option.output).not.toHaveProperty("safer_option");

    const safer = await ask("request_discount", { ...sale, discount_bps: 2500, product_ids: ["p15", "p16", "p17", "p18", "p19", "p20"] });
    expect(safer.output).toMatchObject({ state: "pending", preview: { maximum_discount_cents: 159_725, below_cost_product_ids: [], break_even: { product_id: "p20", times_as_many: 12 } } });
    expect(value(merchant, "SELECT COUNT(*) FROM discounts")).toBe(0);
  });
});

it("shows a price change's cost to the agent", async () => {
  const { ask } = await connect();
  expect((await ask("request_price_change", { product_id: "p01", new_price_cents: 6200 })).output).toMatchObject({
    state: "executed",
    preview: { type: "price_change", profit_per_sale_before_cents: 4100, profit_per_sale_after_cents: 3400, profit_change_30_days_cents: -16_800, break_even: { product_id: "p01", times_as_many: 1.21 } },
  });
  expect((await ask("request_price_change", { product_id: "p14", new_price_cents: 2500 })).output).toMatchObject({
    state: "pending", preview: { profit_per_sale_after_cents: null, unknown_cost_product_ids: ["p14"], break_even: null },
  });
});

it("tells the agent when a waiting request has expired", async () => {
  const { merchant, ask, call } = await connect();
  const { output } = await ask("request_refund", { order_id: "o3", amount_cents: 5000 });
  merchant.db.exec("UPDATE approvals SET expires_at = 1");
  expect((await call("get_action_status", { action_id: output.action_id })).output.state).toBe("expired");
});

describe("reading", () => {
  it("shows products and orders", async () => {
    const { call, ask } = await connect();
    await ask("request_discount", { product_ids: ["p15"], discount_bps: 1000, max_units: 5, duration_days: 7 });
    expect((await call("get_product", { product_id: "p15" })).output).toMatchObject({
      title: "Winter Scarf", price_cents: 4500, cost_cents: 1500, active_discount_bps: 1000, units_sold_30d: 0,
    });
    expect((await call("get_product", { product_id: "p14" })).output).toMatchObject({ cost_cents: null });
    expect((await call("get_order", { order_id: "o5" })).output).toEqual({
      id: "o5", total_cents: 2900, refunded_cents: 1000, refundable_cents: 1900,
    });
    expect(((await call("list_orders")).output as unknown as { orders: unknown[] }).orders).toHaveLength(5);
  });

  it("an unknown ID is an error that says what to do", async () => {
    const { call } = await connect();
    expect(await call("get_product", { product_id: "p999" })).toMatchObject({ isError: true, text: expect.stringMatching(/list_products/) as string });
    expect(await call("get_order", { order_id: "o999" })).toMatchObject({ isError: true });
  });

  it("one agent cannot read another agent's requests", async () => {
    const { ask, call, open } = await connect("first");
    const mine = await ask("request_refund", { order_id: "o1", amount_cents: 100 });
    const other = await open("second");
    const [theirs, missing] = [
      await other.call("get_action_status", { action_id: mine.output.action_id }),
      await other.call("get_action_status", { action_id: "does-not-exist" }),
    ];
    expect(theirs).toEqual(missing);
    expect(theirs.isError).toBe(true);
    expect((await call("get_action_status", { action_id: mine.output.action_id })).isError).toBe(false);
  });
});

describe("bad input is refused before anything is saved", () => {
  it.each<[string, Record<string, unknown>]>([
    ["an unknown field", { amount_cents: 100, approved: true }],
    ["an agent choosing its own name", { amount_cents: 100, agent_id: "admin" }],
    ["a decimal", { amount_cents: 10.5 }],
    ["a number sent as text", { amount_cents: "100" }],
    ["a very large integer", { amount_cents: 2 ** 60 }],
    ["a missing amount", {}],
    ["an empty key", { amount_cents: 100, idempotency_key: "" }],
    ["a very long reason", { amount_cents: 100, reason: "x".repeat(501) }],
  ])("%s", async (_name, args) => {
    const { merchant, ask } = await connect();
    expect((await ask("request_refund", { order_id: "o1", ...args })).isError).toBe(true);
    expect(value(merchant, "SELECT COUNT(*) FROM actions")).toBe(0);
  });

  it("a zero amount reaches the rules, so it is blocked and audited", async () => {
    const { merchant, ask } = await connect();
    expect((await ask("request_refund", { order_id: "o1", amount_cents: 0 })).output.rules[0]?.id).toBe("SYS-INVALID");
    expect(value(merchant, "SELECT COUNT(*) FROM audit")).toBe(2);
  });

  it("a tool that does not exist cannot be called", async () => {
    const { store, client } = await connect();
    const before = storeContents(store);
    await expect(client.callTool({ name: "approve_action", arguments: { id: "x" } })).rejects.toThrow(/not found/);
    expect(storeContents(store)).toEqual(before);
  });
});

it("a retry with the same key returns the first result, and different details are refused", async () => {
  const { merchant, ask } = await connect();
  const first = await ask("request_refund", { order_id: "o1", amount_cents: 1000, idempotency_key: "same" });
  const again = await ask("request_refund", { order_id: "o1", amount_cents: 1000, idempotency_key: "same" });
  expect(again).toEqual(first);
  const changed = await ask("request_refund", { order_id: "o1", amount_cents: 2000, idempotency_key: "same" });
  expect(changed).toMatchObject({ isError: true, text: expect.stringMatching(/already used/) as string });
  expect(refundedOn(merchant, "o1")).toBe(1000);
});

it("a pause by the merchant stops the running server at once", async () => {
  const { merchant, ask } = await connect();
  setPaused(merchant, true);
  expect((await ask("request_refund", { order_id: "o1", amount_cents: 100 })).output.rules[0]?.id).toBe("SYS-PAUSED");
});

it("hides the details of an unexpected error from the agent", async () => {
  const { merchant, call } = await connect();
  // The first call proves the server has opened the database, so this cannot race with its start.
  expect((await call("list_orders")).isError).toBe(false);
  merchant.db.exec("ALTER TABLE orders RENAME TO secret_table");
  const { isError, text } = await call("list_orders");
  expect(isError).toBe(true);
  expect(text).toMatch(/^Something went wrong/);
  expect(text).not.toMatch(/SQL|table|orders/i);
});

describe("starting the server", () => {
  const start = (env: Record<string, string>) => spawnSync(process.execPath, [SERVER], { env: { NODE_ENV: "test", ...env }, input: "", encoding: "utf8", timeout: 10_000 });

  it.each([
    ["no agent name", { PREFLIGHT_DB: "x.db" }, "PREFLIGHT_AGENT_ID"],
    ["no database path", { PREFLIGHT_AGENT_ID: "a" }, "PREFLIGHT_DB"],
    ["a database that does not exist", { PREFLIGHT_AGENT_ID: "a", PREFLIGHT_DB: "/nope/x.db" }, "No database"],
  ])("refuses with %s", (_name, env, message) => {
    const { status, stdout, stderr } = start(env);
    expect(status).toBe(1);
    expect(stderr).toContain(message);
    expect(stdout).toBe("");
  });

  it("writes nothing but protocol messages to stdout", () => {
    const { path } = testStore();
    const { stdout, stderr } = start({ PREFLIGHT_AGENT_ID: "a", PREFLIGHT_DB: path });
    expect(stdout).toBe("");
    expect(stderr).toContain("Preflight is ready");
  });
});

it("approvals waiting in the database are not visible through any tool", async () => {
  const { ask, call, merchant } = await connect();
  const { output } = await ask("request_refund", { order_id: "o3", amount_cents: 5000 });
  const id = value(merchant, "SELECT id FROM approvals") as string;
  expect((await call("get_action_status", { action_id: output.action_id })).text).not.toContain(id);
});
