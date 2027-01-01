import { randomUUID } from "node:crypto";
import { decide, type Evaluation } from "../rules/decide.ts";
import {
  findByKey,
  getAction,
  inTransaction,
  loadState,
  moveTo,
  writeAudit,
  type ActionRecord,
  type Store,
} from "../store/repo.ts";
import { hashPayload, parseRequest, ServiceError, toCanonicalJson, type Request } from "./action.ts";
import { execute } from "./execute.ts";
import { describe, expireOverdue, failClosed, openApproval } from "./lifecycle.ts";

export interface SubmitResult {
  readonly action: ActionRecord;
  /** True if this key was used before, so nothing new happened. */
  readonly replayed: boolean;
}

/** An agent asks for a change. It runs, waits for the merchant or is blocked. */
export function submitAction(store: Store, input: unknown): SubmitResult {
  const request = parseRequest(input);
  expireOverdue(store);
  return failClosed(
    () => inTransaction(store, () => submitInTransaction(store, request)),
    (error) => inTransaction(store, () => recordFailure(store, request, error)),
  );
}

function submitInTransaction(store: Store, request: Request): SubmitResult {
  const replay = findReplay(store, request);
  if (replay) return replay;

  const { action, agentId } = request;
  const result = decide(action, loadState(store, agentId, "submit"));
  const id = insertAction(store, request, result);
  const detail = { decision: result.decision, rules: result.rules, limitsVersion: result.version };
  writeAudit(store, { actionId: id, event: "received", actor: agentActor(agentId), detail });

  switch (result.decision) {
    case "BLOCK":
      moveTo(store, id, "blocked", "rules");
      break;
    case "APPROVAL":
      moveTo(store, id, "pending", "rules");
      openApproval(store, id, action);
      break;
    case "ALLOW":
      execute(store, id, action, result.preview, "rules");
      break;
  }
  return { action: getAction(store, id), replayed: false };
}

function findReplay(store: Store, request: Request): SubmitResult | null {
  const earlier = findByKey(store, request.agentId, request.idempotencyKey);
  if (!earlier) return null;
  if (earlier.payloadHash !== hashPayload(toCanonicalJson(request.action))) {
    throw new ServiceError("idempotency_conflict", "This idempotency key was already used for a different request");
  }
  return { action: earlier, replayed: true };
}

/** Starts as "failed", so a row can never claim more than what really happened. */
function insertAction(store: Store, request: Request, result: Evaluation | null): string {
  const id = randomUUID();
  const payload = toCanonicalJson(request.action);
  store.db
    .prepare(
      `INSERT INTO actions (id, agent_id, idempotency_key, type, reason, payload_json, payload_hash,
         decision, rules_json, preview_json, safer_json, state, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'failed', ?)`,
    )
    .run(
      id,
      request.agentId,
      request.idempotencyKey,
      request.action.type,
      request.reason,
      payload,
      hashPayload(payload),
      result?.decision ?? null,
      JSON.stringify(result?.rules ?? []),
      JSON.stringify(result?.preview ?? null),
      JSON.stringify(result?.safer ?? null),
      store.clock(),
    );
  return id;
}

function recordFailure(store: Store, request: Request, error: unknown): SubmitResult {
  // Another process may have finished the same request in the meantime.
  const replay = findReplay(store, request);
  if (replay) return replay;
  const id = insertAction(store, request, null);
  moveTo(store, id, "failed", "system", describe(error));
  return { action: getAction(store, id), replayed: false };
}

function agentActor(agentId: string): string {
  return `agent:${agentId}`;
}
