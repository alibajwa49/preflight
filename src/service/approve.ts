import { decide, type Evaluation } from "../rules/decide.ts";
import { LIMITS } from "../rules/limits.ts";
import { isWorse } from "../rules/worse.ts";
import {
  findAction,
  getAction,
  inTransaction,
  listPending,
  loadState,
  loadVersions,
  moveTo,
  writeAudit,
  type ActionRecord,
  type Store,
} from "../store/repo.ts";
import { hashPayload, ServiceError, toCanonicalJson } from "./action.ts";
import { execute } from "./execute.ts";
import { describe, expireOverdue, failClosed, openApproval } from "./lifecycle.ts";

const MERCHANT = "merchant";

export type ApproveOutcome =
  | "executed"
  /** The numbers got worse, so the merchant must approve again. */
  | "asked_again"
  /** The agent is paused. The request keeps waiting until it expires. */
  | "paused"
  | "blocked"
  | "stale"
  | "expired"
  | "failed"
  /** This approval was used, or the action was decided another way. */
  | "already_decided";

export interface ApproveResult {
  readonly outcome: ApproveOutcome;
  readonly action: ActionRecord;
}

interface ApprovalRow {
  id: string;
  action_id: string;
  payload_hash: string;
  versions_json: string;
  policy_version: string;
  expires_at: number;
  used_at: number | null;
}

/**
 * The merchant approves what one approval card showed. Everything is checked
 * again here, because the store may have changed since the card was made.
 */
export function approveAction(store: Store, approvalId: string): ApproveResult {
  const actionId = getApproval(store, approvalId).action_id;
  const outcome = failClosed(
    () => inTransaction(store, () => approveInTransaction(store, approvalId)),
    (error) =>
      inTransaction(store, (): ApproveOutcome => {
        if (getAction(store, actionId).state !== "pending") return "already_decided";
        moveTo(store, actionId, "failed", "system", describe(error));
        return "failed";
      }),
  );
  return { outcome, action: getAction(store, actionId) };
}

function approveInTransaction(store: Store, approvalId: string): ApproveOutcome {
  const approval = getApproval(store, approvalId);
  const shown = getAction(store, approval.action_id);
  if (approval.used_at !== null || shown.state !== "pending") return "already_decided";

  if (store.clock() >= approval.expires_at) {
    moveTo(store, shown.id, "expired", "system");
    return "expired";
  }
  if (hasChanged(store, approval, shown)) {
    moveTo(store, shown.id, "stale", "system");
    return "stale";
  }

  const now = decide(shown.action, loadState(store, shown.agentId, "approve"));
  if (now.decision === "BLOCK") {
    if (now.rules.includes("SYS-PAUSED")) return "paused";
    saveEvaluation(store, shown.id, now);
    moveTo(store, shown.id, "blocked", "rules", { rules: now.rules });
    return "blocked";
  }

  useApproval(store, approval.id);
  if (isWorse(now, shown)) {
    saveEvaluation(store, shown.id, now);
    openApproval(store, shown.id, shown.action);
    writeAudit(store, { actionId: shown.id, event: "asked_again", actor: "rules", detail: { rules: now.rules } });
    return "asked_again";
  }
  writeAudit(store, { actionId: shown.id, event: "approved", actor: MERCHANT, detail: { approvalId: approval.id } });
  execute(store, shown.id, shown.action, now.preview, MERCHANT);
  return "executed";
}

/**
 * Marks waiting requests whose products or order have changed. The page calls
 * this, so the merchant never reads a card with out-of-date numbers.
 */
export function markChanged(store: Store): void {
  inTransaction(store, () => {
    for (const action of listPending(store)) {
      if (action.approval && hasChanged(store, getApproval(store, action.approval.id), action)) moveTo(store, action.id, "stale", "system");
    }
  });
}

export function rejectAction(store: Store, actionId: string): { rejected: boolean; action: ActionRecord } {
  expireOverdue(store);
  const rejected = inTransaction(store, () => {
    const found = findAction(store, actionId);
    if (!found) throw new ServiceError("not_found", "Action not found");
    if (found.state !== "pending") return false;
    moveTo(store, actionId, "rejected", MERCHANT);
    return true;
  });
  return { rejected, action: getAction(store, actionId) };
}

function getApproval({ db }: Store, id: string): ApprovalRow {
  const row = db.prepare<[string], ApprovalRow>(`SELECT * FROM approvals WHERE id = ?`).get(id);
  if (!row) throw new ServiceError("not_found", "Approval not found");
  return row;
}

function useApproval({ db, clock }: Store, id: string): void {
  db.prepare(`UPDATE approvals SET used_at = ? WHERE id = ?`).run(clock(), id);
}

function hasChanged(store: Store, approval: ApprovalRow, shown: ActionRecord): boolean {
  return (
    approval.policy_version !== LIMITS.version ||
    approval.payload_hash !== hashPayload(toCanonicalJson(shown.action)) ||
    approval.versions_json !== JSON.stringify(loadVersions(store, shown.action))
  );
}

function saveEvaluation({ db }: Store, id: string, result: Evaluation): void {
  db.prepare(`UPDATE actions SET decision = ?, rules_json = ?, preview_json = ?, safer_json = ? WHERE id = ?`).run(
    result.decision,
    JSON.stringify(result.rules),
    JSON.stringify(result.preview),
    JSON.stringify(result.safer),
    id,
  );
}
