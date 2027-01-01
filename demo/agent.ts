/**
 * A scripted agent: npm run demo:agent -- <store database>
 * No AI is involved. Its requests are fixed, so every recording is the same. The
 * connection, the rules and the answers are real.
 */
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { money } from "../src/card/words.ts";
import { demoOrders, seedProducts } from "../src/store/seed.ts";

interface Answer {
  readonly action_id: string;
  readonly state: string;
  readonly preview: {
    readonly maximum_discount_cents: number;
    readonly profit_left_cents: number;
    readonly below_cost_product_ids: string[];
    readonly unknown_cost_product_ids: string[];
    readonly refunds_today_after_cents: number;
  };
  readonly safer_option?: { readonly product_ids: string[]; readonly discount_bps: number };
}

const path = process.argv[2];
if (!path) {
  console.error("Use: npm run demo:agent -- <store database>");
  process.exit(1);
}

const client = new Client({ name: "scripted-agent", version: "0.1.0" }, { versionNegotiation: { mode: { pin: "2026-07-28" } } });
await client.connect(
  new StdioClientTransport({
    command: process.execPath,
    args: [join(import.meta.dirname, "../src/mcp/server.ts")],
    env: { PREFLIGHT_AGENT_ID: "scripted-agent", PREFLIGHT_DB: resolve(path) },
    stderr: "inherit",
  }),
);
// Waits for the server, so its "ready" line appears before the first prompt.
await client.listTools();
const input = createInterface({ input: process.stdin });
const lines = input[Symbol.asyncIterator]();

console.log("SCRIPTED AGENT. No AI is choosing these requests. The rules and the answers are real.");

await pressEnter("ask for 90% off everything");
const everything = await request("request_discount", {
  product_ids: seedProducts.map((p) => p.id), discount_bps: 9000, max_units: null, duration_days: 7, reason: "A huge sale will get everyone talking.",
});
console.log(`  It could give away ${money(everything.preview.maximum_discount_cents)}.`);
console.log(`  Below cost: ${everything.preview.below_cost_product_ids.length} products. No recorded cost: ${everything.preview.unknown_cost_product_ids.length}.`);
if (everything.safer_option) {
  const { discount_bps, product_ids } = everything.safer_option;
  console.log(`  Safer option offered: ${discount_bps / 100}% off ${product_ids.length} products.`);
}

await pressEnter("ask for 25% off the six old products instead");
const oldStock = seedProducts.filter((p) => p.daysSinceLastSale > 90).map((p) => p.id);
const sale = await request("request_discount", {
  product_ids: oldStock, discount_bps: 2500, max_units: null, duration_days: 7, reason: "Clears stock that hasn't sold in over 90 days.",
});
console.log(`  It could give away ${money(sale.preview.maximum_discount_cents)}, with ${money(sale.preview.profit_left_cents)} profit left.`);

await pressEnter("check the merchant's answer");
console.log(`  The sale is now: ${(await call("get_action_status", { action_id: sale.action_id })).state.toUpperCase()}`);

await pressEnter("refund $29.00 on six orders");
for (const order of demoOrders) {
  const refund = await request("request_refund", { order_id: order.id, amount_cents: 2900, reason: "The parcel never arrived." });
  console.log(`  Refunds today${refund.state === "executed" ? "" : ", if approved"}: ${money(refund.preview.refunds_today_after_cents)}`);
}

input.close();
await client.close();

async function pressEnter(next: string): Promise<void> {
  console.log(`\nPress Enter: ${next}.`);
  await lines.next();
}

async function call(name: string, args: Record<string, unknown>): Promise<Answer> {
  const result = await client.callTool({ name, arguments: args });
  if (!result.structuredContent) throw new Error(`${name} failed: ${JSON.stringify(result.content)}`);
  return result.structuredContent as unknown as Answer;
}

async function request(tool: string, args: Record<string, unknown>): Promise<Answer> {
  const answer = await call(tool, { idempotency_key: crypto.randomUUID(), ...args });
  const target = typeof args["order_id"] === "string" ? ` ${args["order_id"]}` : "";
  console.log(`  ${tool}${target}: ${answer.state.toUpperCase()}`);
  if (!answer.preview) throw new Error("This request was not valid. Create a new demo database and try again.");
  return answer;
}
