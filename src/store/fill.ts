/** Puts the made-up shop into a new database. */
import type { Order } from "../preview/refund.ts";
import { LIMITS } from "../rules/limits.ts";
import { inTransaction, type Store } from "./repo.ts";
import { seedOrders, seedProducts } from "./seed.ts";

export function seedStore(store: Store, orders: readonly Order[] = seedOrders): void {
  const { db, clock } = store;
  const addProduct = db.prepare(
    `INSERT INTO products (id, title, price_cents, cost_cents, stock, units_sold_30d, last_sold_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
  );
  const addOrder = db.prepare(`INSERT INTO orders (id, total_cents, refunded_cents) VALUES (?, ?, ?)`);
  inTransaction(store, () => {
    for (const p of seedProducts) {
      const lastSoldAt = clock() - p.daysSinceLastSale * LIMITS.dayMs;
      addProduct.run(p.id, p.title, p.priceCents, p.costCents, p.stock, p.unitsSold30d, lastSoldAt);
    }
    for (const o of orders) addOrder.run(o.id, o.totalCents, o.refundedCents);
  });
}
