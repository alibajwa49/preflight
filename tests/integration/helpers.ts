import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { onTestFinished } from "vitest";
import type { Action } from "../../src/rules/decide.ts";
import { submitAction } from "../../src/service/submit.ts";
import { seedStore } from "../../src/store/fill.ts";
import { openStore, type Store } from "../../src/store/repo.ts";
import { NOW } from "../state.ts";

export const MINUTE = 60_000;

/** A real database file with the seed data and a clock the test controls. */
export function testStore() {
  const folder = mkdtempSync(join(tmpdir(), "preflight-test-"));
  const path = join(folder, "store.db");
  const time = { now: NOW };
  const store = openStore(path, () => time.now);
  seedStore(store);
  onTestFinished(() => {
    store.db.close();
    rmSync(folder, { recursive: true });
  });
  return { store, path, time, ask: asker(store) };
}

function asker(store: Store) {
  let count = 0;
  return (action: Action, options: { key?: string; agentId?: string; reason?: string } = {}) =>
    submitAction(store, {
      agentId: options.agentId ?? "agent",
      idempotencyKey: options.key ?? `key-${++count}`,
      reason: options.reason ?? "Test",
      action,
    }).action;
}

export function approvalId(action: { approval: { id: string } | null }): string {
  if (!action.approval) throw new Error("Expected a waiting approval");
  return action.approval.id;
}

/** One value from the database, for checking what was really saved. */
export function value(store: Store, sql: string, ...params: unknown[]): unknown {
  return store.db.prepare(sql).pluck().get(...params);
}

export const priceOf = (store: Store, id: string) => value(store, "SELECT price_cents FROM products WHERE id = ?", id);
export const refundedOn = (store: Store, id: string) => value(store, "SELECT refunded_cents FROM orders WHERE id = ?", id);
export const events = (store: Store, actionId: string) =>
  store.db.prepare("SELECT event FROM audit WHERE action_id = ? ORDER BY id").pluck().all(actionId);

/** Every table except the ones that only record requests. */
export function storeContents({ db }: Store) {
  const tables = ["products", "orders", "discounts", "discount_products", "price_history", "ledger"];
  return tables.map((table) => db.prepare(`SELECT * FROM ${table}`).all());
}
