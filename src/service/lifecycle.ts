/** Steps that submitting and approving share. */
import { randomUUID } from "node:crypto";
import type { Action } from "../rules/decide.ts";
import { LIMITS } from "../rules/limits.ts";
import { inTransaction, loadVersions, moveTo, type Store } from "../store/repo.ts";
import { hashPayload, ServiceError, toCanonicalJson } from "./action.ts";

/** Ties an approval to the exact payload, the rows it touches and the rules version. */
export function openApproval(store: Store, actionId: string, action: Action): void {
  store.db
    .prepare(
      `INSERT INTO approvals (id, action_id, payload_hash, versions_json, policy_version, expires_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(
      randomUUID(),
      actionId,
      hashPayload(toCanonicalJson(action)),
      JSON.stringify(loadVersions(store, action)),
      LIMITS.version,
      store.clock() + LIMITS.approvalMs,
    );
}

/** Marks every waiting action whose approval ran out of time. */
export function expireOverdue(store: Store): void {
  inTransaction(store, () => {
    const overdue = store.db
      .prepare<[number], { id: string }>(
        `SELECT a.id FROM actions a JOIN approvals p ON p.action_id = a.id AND p.used_at IS NULL
         WHERE a.state = 'pending' AND p.expires_at <= ?`,
      )
      .all(store.clock());
    for (const { id } of overdue) moveTo(store, id, "expired", "system");
  });
}

/**
 * Runs `work`. If it breaks, its transaction has already been rolled back, so
 * the store is unchanged and `onFailure` records that. Expected errors and a
 * busy database are passed on instead: the caller can safely try again.
 */
export function failClosed<T>(work: () => T, onFailure: (error: unknown) => T): T {
  try {
    return work();
  } catch (error) {
    if (error instanceof ServiceError || isBusy(error)) throw error;
    return onFailure(error);
  }
}

function isBusy(error: unknown): boolean {
  return error instanceof Error && "code" in error && String(error.code).startsWith("SQLITE_BUSY");
}

export function describe(error: unknown): { error: string } {
  return { error: error instanceof Error ? error.message : "Unknown error" };
}
