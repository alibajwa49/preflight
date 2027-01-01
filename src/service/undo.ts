import { previewPriceChange } from "../preview/price-change.ts";
import type { PriceChangeAction } from "../rules/decide.ts";
import { findAction, findProduct, getAction, inTransaction, loadActiveDiscounts, moveTo, type ActionRecord, type Store } from "../store/repo.ts";
import { ServiceError } from "./action.ts";
import { setPrice } from "./execute.ts";

export type UndoOutcome = "undone" | "already_undone" | "refused";

export interface UndoResult {
  readonly outcome: UndoOutcome;
  /** Why it was refused, in plain words. */
  readonly message: string | null;
  readonly action: ActionRecord;
}

/** Only the merchant can undo. It works while the agent is paused. */
export function undoAction(store: Store, actionId: string): UndoResult {
  const { outcome, message } = inTransaction(store, (): Omit<UndoResult, "action"> => {
    const done = findAction(store, actionId);
    if (!done) throw new ServiceError("not_found", "Action not found");
    if (done.state === "undone") return { outcome: "already_undone", message: null };
    if (done.state !== "executed") return { outcome: "refused", message: "This never ran, so there is nothing to undo." };

    const problem = revert(store, done);
    if (problem !== null) return { outcome: "refused", message: problem };
    moveTo(store, actionId, "undone", "merchant");
    return { outcome: "undone", message: null };
  });
  return { outcome, message, action: getAction(store, actionId) };
}

/** Reverses the change, or returns the reason it cannot. Checks come before writes. */
function revert(store: Store, done: ActionRecord): string | null {
  switch (done.action.type) {
    case "refund":
      return "Refunds cannot be undone. The money has already gone back to the customer.";
    case "discount":
      return endDiscount(store, done.id);
    case "price_change":
      return restorePrice(store, done, done.action);
  }
}

function endDiscount({ db, clock }: Store, actionId: string): string | null {
  const now = clock();
  const { changes } = db
    .prepare(
      `UPDATE discounts SET status = 'ended', ends_at = ?
       WHERE action_id = ? AND status = 'active' AND (ends_at IS NULL OR ends_at > ?)`,
    )
    .run(now, actionId, now);
  return changes === 1 ? null : "This discount has already ended.";
}

function restorePrice(store: Store, done: ActionRecord, action: PriceChangeAction): string | null {
  const product = findProduct(store, action.productId);
  if (!product || done.oldPriceCents === null) throw new Error("Missing product or old price");
  if (product.priceCents !== action.newPriceCents || changedAgain(store, done.id, action.productId)) {
    return "The price has been changed again since, so undo would overwrite that newer change.";
  }
  if (previewPriceChange(product, done.oldPriceCents, loadActiveDiscounts(store)).belowCost.length > 0) {
    return "The old price would now sell below cost. If a discount is running, end it first.";
  }
  setPrice(store, action.productId, done.oldPriceCents);
  return null;
}

/**
 * Comparing prices is not enough: a price can go 10 -> 9 -> 8 -> 9. This finds a
 * later price change that is still in place.
 */
function changedAgain({ db }: Store, actionId: string, productId: string): boolean {
  const later = db
    .prepare(
      `SELECT 1 FROM actions later
       JOIN audit ran ON ran.action_id = later.id AND ran.event = 'executed'
       WHERE later.state = 'executed' AND later.type = 'price_change'
         AND json_extract(later.payload_json, '$.productId') = ?
         AND ran.id > (SELECT id FROM audit WHERE action_id = ? AND event = 'executed')`,
    )
    .get(productId, actionId);
  return later !== undefined;
}
