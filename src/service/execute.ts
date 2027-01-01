/** The only code that changes the store for an agent's request. */
import { randomUUID } from "node:crypto";
import type { Action, DiscountAction, Preview, RefundAction } from "../rules/decide.ts";
import { LIMITS } from "../rules/limits.ts";
import { moveTo, type Store } from "../store/repo.ts";

/** Call inside a transaction, right after the rules allowed exactly this action. */
export function execute(store: Store, actionId: string, action: Action, preview: Preview | null, actor: string): void {
  if (!preview) throw new Error("An action without a cost preview cannot run");
  const oldPriceCents = applyChange(store, actionId, action, preview);
  store.db.prepare(`UPDATE actions SET executed_at = ?, old_price_cents = ? WHERE id = ?`).run(store.clock(), oldPriceCents, actionId);
  moveTo(store, actionId, "executed", actor);
}

/** Makes the change. Returns the old price if this was a price change. */
function applyChange(store: Store, actionId: string, action: Action, preview: Preview): number | null {
  switch (action.type) {
    case "discount":
      if (preview.type !== "discount") throw new Error("The preview does not match the action");
      startDiscount(store, actionId, action);
      addToLedger(store, actionId, "discount", preview.maximumCents);
      return null;
    case "price_change":
      return setPrice(store, action.productId, action.newPriceCents);
    case "refund":
      addRefund(store, action);
      addToLedger(store, actionId, "refund", action.amountCents);
      return null;
  }
}

function startDiscount({ db, clock }: Store, actionId: string, action: DiscountAction): void {
  const id = randomUUID();
  const now = clock();
  const endsAt = action.durationDays === null ? null : now + action.durationDays * LIMITS.dayMs;
  db.prepare(`INSERT INTO discounts (id, action_id, bps, max_units, starts_at, ends_at) VALUES (?, ?, ?, ?, ?, ?)`).run(
    id,
    actionId,
    action.bps,
    action.maxUnits,
    now,
    endsAt,
  );
  const link = db.prepare(`INSERT INTO discount_products (discount_id, product_id) VALUES (?, ?)`);
  for (const productId of action.productIds) link.run(id, productId);
}

function addRefund({ db }: Store, { orderId, amountCents }: RefundAction): void {
  changeOne(db.prepare(`UPDATE orders SET refunded_cents = refunded_cents + ? WHERE id = ?`).run(amountCents, orderId));
}

/** Returns the old price. The history row is what the 24-hour price rules read. */
export function setPrice({ db, clock }: Store, productId: string, priceCents: number): number {
  const row = db.prepare<[string], { price: number }>(`SELECT price_cents AS price FROM products WHERE id = ?`).get(productId);
  if (!row) throw new Error(`Not found: ${productId}`);
  db.prepare(`INSERT INTO price_history (product_id, old_price_cents, new_price_cents, changed_at) VALUES (?, ?, ?, ?)`).run(
    productId,
    row.price,
    priceCents,
    clock(),
  );
  changeOne(db.prepare(`UPDATE products SET price_cents = ? WHERE id = ?`).run(priceCents, productId));
  return row.price;
}

function addToLedger({ db, clock }: Store, actionId: string, kind: "discount" | "refund", amountCents: number): void {
  db.prepare(`INSERT INTO ledger (action_id, kind, amount_cents, created_at) VALUES (?, ?, ?, ?)`).run(actionId, kind, amountCents, clock());
}

function changeOne(result: { changes: number }): void {
  if (result.changes !== 1) throw new Error("Expected to change exactly one row");
}
