/** Checks a request's shape and turns it into one canonical form with a hash. */
import { createHash } from "node:crypto";
import * as z from "zod";
import { cleanText } from "../card/words.ts";
import type { Action } from "../rules/decide.ts";

export type ServiceErrorCode = "invalid_input" | "idempotency_conflict" | "not_found";

/** An expected problem with the request. Messages never repeat the input. */
export class ServiceError extends Error {
  readonly code: ServiceErrorCode;
  constructor(code: ServiceErrorCode, message: string) {
    super(message);
    this.name = "ServiceError";
    this.code = code;
  }
}

/** Longest text allowed, shared with the agent's tool descriptions. */
export const MAX_LENGTH = { id: 64, key: 128, reason: 500 } as const;
export const MAX_PRODUCTS = 500;

const id = z.string().min(1).max(MAX_LENGTH.id);

// Shape only: types, lengths and no unknown fields. Zero and negative amounts
// pass through, so the rules block them as SYS-INVALID and they are audited.
const actionSchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("discount"),
    productIds: z.array(id).max(MAX_PRODUCTS),
    bps: z.int(),
    maxUnits: z.int().nullable(),
    durationDays: z.int().nullable(),
  }),
  z.strictObject({ type: z.literal("price_change"), productId: id, newPriceCents: z.int() }),
  z.strictObject({ type: z.literal("refund"), orderId: id, amountCents: z.int() }),
]);

const requestSchema = z.strictObject({
  agentId: id,
  idempotencyKey: z.string().min(1).max(MAX_LENGTH.key),
  reason: z.string().max(MAX_LENGTH.reason).transform(cleanText),
  action: actionSchema,
});

export interface Request {
  readonly agentId: string;
  readonly idempotencyKey: string;
  readonly reason: string;
  readonly action: Action;
}

export function parseRequest(input: unknown): Request {
  const result = requestSchema.safeParse(input);
  if (!result.success) {
    const fields = [...new Set(result.error.issues.map((issue) => issue.path.join(".") || "request"))];
    throw new ServiceError("invalid_input", `Invalid input in: ${fields.join(", ")}`);
  }
  return { ...result.data, action: canonical(result.data.action) };
}

function canonical(action: Action): Action {
  return action.type === "discount" ? { ...action, productIds: [...new Set(action.productIds)].sort() } : action;
}

/** Same meaning, same text: keys are always in the same order. Actions are flat. */
export function toCanonicalJson(action: Action): string {
  return JSON.stringify(Object.fromEntries(Object.entries(action).sort(([a], [b]) => (a < b ? -1 : 1))));
}

export function hashPayload(payloadJson: string): string {
  return createHash("sha256").update(payloadJson).digest("hex");
}
