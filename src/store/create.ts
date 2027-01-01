/** Creates a new store database: npm run db:create -- <path> [--demo] */
import { existsSync } from "node:fs";
import { parseArgs } from "node:util";
import { seedStore } from "./fill.ts";
import { openStore } from "./repo.ts";
import { demoOrders, seedOrders, seedProducts } from "./seed.ts";

const { positionals, values } = parseArgs({ allowPositionals: true, options: { demo: { type: "boolean" } } });
const path = positionals[0] ?? "preflight.db";
if (existsSync(path)) {
  console.error(`${path} already exists. Nothing was changed.`);
  process.exit(1);
}
const orders = values.demo ? [...seedOrders, ...demoOrders] : seedOrders;
const store = openStore(path);
seedStore(store, orders);
store.db.close();
console.log(`Created ${path} with ${seedProducts.length} products and ${orders.length} orders.`);
