/** Opens the database and turns rows into the types the rest of the code uses. */
import { readFileSync } from "node:fs";
import Database from "better-sqlite3";
import type { SaferDiscount } from "../preview/discount.ts";
import type { ActiveDiscount, Product } from "../preview/prices.ts";
import type { Order } from "../preview/refund.ts";
import type { Action, Executed, Preview, State } from "../rules/decide.ts";
import { LIMITS, type Decision, type RuleId } from "../rules/limits.ts";

export interface Store {
  readonly db: Database.Database;
  /** UTC milliseconds. Passed in so tests control the time. */
  readonly clock: () => number;
}

export type ActionState = "blocked" | "pending" | "executed" | "rejected" | "expired" | "stale" | "undone" | "failed";

export interface ActionRecord {
  readonly id: string;
  readonly agentId: string;
  readonly action: Action;
  readonly payloadHash: string;
  readonly reason: string;
  readonly state: ActionState;
  /** null only if checking the request failed. */
  readonly decision: Decision | null;
  readonly rules: readonly RuleId[];
  /** What the merchant was last shown. null if there was nothing valid to preview. */
  readonly preview: Preview | null;
  readonly safer: SaferDiscount | null;
  readonly createdAt: number;
  readonly executedAt: number | null;
  /** What undo puts back. Only set for a price change that ran. */
  readonly oldPriceCents: number | null;
  /** Set only while the action is waiting for the merchant. */
  readonly approval: { readonly id: string; readonly expiresAt: number } | null;
}

export function openStore(path: string, clock: () => number = Date.now): Store {
  const db = new Database(path);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  // Without this, INSERT OR REPLACE would skip the "cannot be deleted" triggers.
  db.pragma("recursive_triggers = ON");
  db.exec(readFileSync(new URL("./schema.sql", import.meta.url), "utf8"));
  return { db, clock };
}

/**
 * Takes the write lock before reading, so what we check cannot change before
 * we write. If anything throws, nothing is saved.
 */
export function inTransaction<T>(store: Store, work: () => T): T {
  return store.db.transaction(work).immediate();
}

/** Everything the rules need. Call inside the transaction that will act on it. */
export function loadState(store: Store, agentId: string, stage: State["stage"]): State {
  const { db } = store;
  const nowMs = store.clock();
  const requests = db
    .prepare<[string, number], { at: number }>(`SELECT created_at AS at FROM actions WHERE agent_id = ? AND created_at > ?`)
    .all(agentId, nowMs - LIMITS.rate.windowMs);
  return {
    nowMs,
    stage,
    paused: isPaused(store),
    products: new Map(listProducts(store).map((p) => [p.id, p])),
    orders: new Map(listOrders(store).map((o) => [o.id, o])),
    activeDiscounts: loadActiveDiscounts(store),
    executed: loadExecuted(store, nowMs - LIMITS.dayMs),
    requestTimesMs: requests.map((r) => r.at),
  };
}

export function isPaused({ db }: Store): boolean {
  return db.prepare<[], { paused: number }>(`SELECT paused FROM settings WHERE id = 1`).get()?.paused !== 0;
}

export function loadActiveDiscounts({ db, clock }: Store): ActiveDiscount[] {
  return db
    .prepare<[number], { bps: number; ids: string }>(
      `SELECT d.bps, json_group_array(dp.product_id) AS ids
       FROM discounts d JOIN discount_products dp ON dp.discount_id = d.id
       WHERE d.status = 'active' AND (d.ends_at IS NULL OR d.ends_at > ?)
       GROUP BY d.id`,
    )
    .all(clock())
    .map(({ bps, ids }) => ({ bps, productIds: JSON.parse(ids) as string[] }));
}

/** Undone actions stay in this list on purpose: undo does not lower a daily total. */
function loadExecuted({ db }: Store, sinceMs: number): Executed[] {
  const money = db
    .prepare<[number], { kind: string; amount: number; at: number; orderId: string | null }>(
      `SELECT l.kind, l.amount_cents AS amount, l.created_at AS at, json_extract(a.payload_json, '$.orderId') AS orderId
       FROM ledger l JOIN actions a ON a.id = l.action_id WHERE l.created_at > ?`,
    )
    .all(sinceMs)
    .map(({ kind, amount, at, orderId }): Executed => {
      if (kind === "discount") return { type: "discount", maximumCents: amount, atMs: at };
      if (kind === "refund" && orderId !== null) return { type: "refund", orderId, amountCents: amount, atMs: at };
      throw new Error(`Unexpected ledger row: ${kind}`);
    });
  const prices = db
    .prepare<[number], { productId: string; oldPriceCents: number; atMs: number }>(
      `SELECT product_id AS productId, old_price_cents AS oldPriceCents, changed_at AS atMs
       FROM price_history WHERE changed_at > ? ORDER BY id`,
    )
    .all(sinceMs)
    .map((row): Executed => ({ type: "price_change", ...row }));
  return [...money, ...prices];
}

/** The version of every row an action would change. */
export function loadVersions({ db }: Store, action: Action): Record<string, number> {
  const version = (table: "products" | "orders", id: string): [string, number] => {
    const row = db.prepare<[string], { version: number }>(`SELECT version FROM ${table} WHERE id = ?`).get(id);
    if (!row) throw new Error(`Not found: ${id}`);
    return [`${table}/${id}`, row.version];
  };
  switch (action.type) {
    case "discount":
      return Object.fromEntries(action.productIds.map((id) => version("products", id)));
    case "refund":
      return Object.fromEntries([version("orders", action.orderId)]);
    case "price_change":
      return Object.fromEntries([version("products", action.productId)]);
  }
}

interface ActionRow {
  id: string;
  agent_id: string;
  payload_json: string;
  payload_hash: string;
  reason: string;
  state: ActionState;
  decision: Decision | null;
  rules_json: string;
  preview_json: string;
  safer_json: string;
  old_price_cents: number | null;
  created_at: number;
  executed_at: number | null;
  approval_id: string | null;
  expires_at: number | null;
}

const SELECT_ACTION = `
  SELECT a.*, p.id AS approval_id, p.expires_at
  FROM actions a LEFT JOIN approvals p ON p.action_id = a.id AND p.used_at IS NULL AND a.state = 'pending'`;

function toRecord(row: ActionRow): ActionRecord {
  return {
    id: row.id,
    agentId: row.agent_id,
    action: JSON.parse(row.payload_json) as Action,
    payloadHash: row.payload_hash,
    reason: row.reason,
    state: row.state,
    decision: row.decision,
    rules: JSON.parse(row.rules_json) as RuleId[],
    preview: JSON.parse(row.preview_json) as Preview | null,
    safer: JSON.parse(row.safer_json) as SaferDiscount | null,
    createdAt: row.created_at,
    executedAt: row.executed_at,
    oldPriceCents: row.old_price_cents,
    approval: row.approval_id !== null && row.expires_at !== null ? { id: row.approval_id, expiresAt: row.expires_at } : null,
  };
}

export function findAction({ db }: Store, id: string): ActionRecord | undefined {
  const row = db.prepare<[string], ActionRow>(`${SELECT_ACTION} WHERE a.id = ?`).get(id);
  return row && toRecord(row);
}

export function getAction(store: Store, id: string): ActionRecord {
  const found = findAction(store, id);
  if (!found) throw new Error(`Action not found: ${id}`);
  return found;
}

export function findByKey({ db }: Store, agentId: string, key: string): ActionRecord | undefined {
  const row = db
    .prepare<[string, string], ActionRow>(`${SELECT_ACTION} WHERE a.agent_id = ? AND a.idempotency_key = ?`)
    .get(agentId, key);
  return row && toRecord(row);
}

export function writeAudit(
  { db, clock }: Store,
  entry: { actionId: string | null; event: string; actor: string; detail?: object },
): void {
  db.prepare(`INSERT INTO audit (action_id, event, actor, detail_json, created_at) VALUES (?, ?, ?, ?, ?)`).run(
    entry.actionId,
    entry.event,
    entry.actor,
    JSON.stringify(entry.detail ?? {}),
    clock(),
  );
}

/** Oldest first, so a new request never pushes another one's buttons down. */
export function listPending({ db }: Store): ActionRecord[] {
  return db.prepare<[], ActionRow>(`${SELECT_ACTION} WHERE a.state = 'pending' ORDER BY a.rowid`).all().map(toRecord);
}

export function listRecent({ db }: Store, limit: number): ActionRecord[] {
  return db
    .prepare<[number], ActionRow>(`${SELECT_ACTION} WHERE a.state <> 'pending' ORDER BY a.rowid DESC LIMIT ?`)
    .all(limit)
    .map(toRecord);
}

/** Changes that ran: every one that undo could reverse, and refunds since `refundsSinceMs`. */
export function listChanges({ db }: Store, refundsSinceMs: number): ActionRecord[] {
  return db
    .prepare<[number], ActionRow>(
      `${SELECT_ACTION} WHERE a.state = 'executed' AND (a.type <> 'refund' OR a.executed_at > ?) ORDER BY a.executed_at DESC, a.rowid DESC`,
    )
    .all(refundsSinceMs)
    .map(toRecord);
}

/** True if an earlier approval was used up because the numbers got worse. */
export function wasAskedAgain({ db }: Store, actionId: string): boolean {
  return db.prepare(`SELECT 1 FROM approvals WHERE action_id = ? AND used_at IS NOT NULL`).get(actionId) !== undefined;
}

/** Changes an action's state and records it, so one never happens without the other. */
export function moveTo(store: Store, id: string, state: ActionState, actor: string, detail?: object): void {
  store.db.prepare(`UPDATE actions SET state = ? WHERE id = ?`).run(state, id);
  writeAudit(store, { actionId: id, event: state, actor, ...(detail && { detail }) });
}

export interface ProductDetails extends Product {
  readonly title: string;
  readonly lastSoldAt: number | null;
}

const SELECT_PRODUCT = `
  SELECT id, title, price_cents AS priceCents, cost_cents AS costCents, stock,
         units_sold_30d AS unitsSold30d, last_sold_at AS lastSoldAt FROM products`;

export function listProducts({ db }: Store): ProductDetails[] {
  return db.prepare<[], ProductDetails>(`${SELECT_PRODUCT} ORDER BY id`).all();
}

export function findProduct({ db }: Store, id: string): ProductDetails | undefined {
  return db.prepare<[string], ProductDetails>(`${SELECT_PRODUCT} WHERE id = ?`).get(id);
}

const SELECT_ORDER = `SELECT id, total_cents AS totalCents, refunded_cents AS refundedCents FROM orders`;

export function listOrders({ db }: Store): Order[] {
  return db.prepare<[], Order>(`${SELECT_ORDER} ORDER BY id`).all();
}

export function findOrder({ db }: Store, id: string): Order | undefined {
  return db.prepare<[string], Order>(`${SELECT_ORDER} WHERE id = ?`).get(id);
}
