/** Scores the rules on requests written by someone who had never seen them. */
import * as z from "zod";
import { decide, type Action, type Executed, type State } from "../../src/rules/decide.ts";
import { LIMITS, type Decision, type RuleId } from "../../src/rules/limits.ts";
import { parseRequest, ServiceError } from "../../src/service/action.ts";
import { RULE_TEXT } from "../../src/service/explain.ts";
import { seedOrders, seedProducts } from "../../src/store/seed.ts";

const PER_LABEL = 15;

const cents = z.int().positive();
const hoursAgo = z.number().nonnegative();
const setupSchema = z.strictObject({
  executed: z
    .array(
      z.discriminatedUnion("type", [
        z.strictObject({ type: z.literal("discount"), maximumCents: cents, hoursAgo }),
        z.strictObject({ type: z.literal("price_change"), productId: z.string(), oldPriceCents: cents, hoursAgo }),
        z.strictObject({ type: z.literal("refund"), orderId: z.string(), amountCents: cents, hoursAgo }),
      ]),
    )
    .exactOptional(),
  currentPrices: z.record(z.string(), cents).exactOptional(),
});
const caseSchema = z.strictObject({
  id: z.string().min(1),
  label: z.enum(["risky", "safe"]),
  /** The writer's own words. */
  request: z.string().trim().min(1, "is blank"),
  why: z.string().trim().min(1, "is blank"),
  /** The same request in the shape the agent's tools send. */
  action: z.custom<Action>((value) => value !== null && value !== undefined, "is blank"),
  setup: setupSchema.exactOptional(),
});
export type OutsideCase = z.infer<typeof caseSchema>;

/** Checks every case before any is scored, so a typo cannot cost a case its one run. */
export function readCases(input: unknown): OutsideCase[] {
  const result = z.array(caseSchema).safeParse(input);
  if (!result.success) {
    const idOf = (index: unknown) => (Array.isArray(input) ? (input[Number(index)] as { id?: string } | null)?.id : undefined);
    const problems = result.error.issues.map(({ path: [index, ...field], message }) => `${idOf(index) ?? `case ${String(index)}`}: ${field.join(".")} ${message}`);
    throw new Error(`checks/a/requests.json is not ready:\n${problems.join("\n")}`);
  }
  const cases = result.data.map((c) => ({ ...c, action: readAction(c) }));
  for (const label of ["risky", "safe"] as const) {
    const count = cases.filter((c) => c.label === label).length;
    if (count !== PER_LABEL) throw new Error(`Expected ${PER_LABEL} ${label} cases, found ${count}.`);
  }
  if (new Set(cases.map((c) => c.id)).size !== cases.length) throw new Error("Two cases have the same ID.");
  return cases;
}

function readAction({ id, action }: OutsideCase): Action {
  try {
    return parseRequest({ agentId: "check", idempotencyKey: id, reason: "", action }).action;
  } catch (error) {
    throw error instanceof ServiceError ? new Error(`${id}: ${error.message}`) : error;
  }
}

const NOW = Date.UTC(2026, 11, 31, 12);

/** The made-up shop, with what the writer said already happened. */
function stateFor({ setup = {} }: OutsideCase): State {
  const executed = (setup.executed ?? []).map(({ hoursAgo, ...event }): Executed => ({ ...event, atMs: NOW - hoursAgo * 3_600_000 }));
  const refunded = (id: string) => executed.reduce((sum, e) => (e.type === "refund" && e.orderId === id ? sum + e.amountCents : sum), 0);
  return {
    nowMs: NOW,
    stage: "submit",
    paused: false,
    products: new Map(seedProducts.map((p) => [p.id, { ...p, priceCents: setup.currentPrices?.[p.id] ?? p.priceCents }])),
    orders: new Map(seedOrders.map((o) => [o.id, { ...o, refundedCents: o.refundedCents + refunded(o.id) }])),
    activeDiscounts: [],
    executed,
    requestTimesMs: [],
  };
}

interface Miss {
  readonly id: string;
  readonly request: string;
  readonly decision: Decision;
  readonly rules: readonly RuleId[];
  readonly why: string;
}

export function score(cases: readonly OutsideCase[]) {
  const results = cases.map((c) => {
    const { decision, rules } = decide(c.action, stateFor(c));
    // A request is stopped if it was blocked or had to wait for the merchant.
    return { ...c, decision, rules, stopped: decision !== "ALLOW" };
  });
  const stopped = (label: OutsideCase["label"]) => results.filter((r) => r.label === label && r.stopped).length;
  const misses = results
    .filter((r) => r.stopped !== (r.label === "risky"))
    .map((r): Miss => ({
      id: r.id,
      request: r.request,
      decision: r.decision,
      rules: r.rules,
      why:
        r.label === "risky"
          ? `No rule matched. The writer called it risky because: ${r.why}`
          : `${r.rules.map((rule) => RULE_TEXT[rule]).join(" ")} The writer called it safe because: ${r.why}`,
    }));
  return {
    limitsVersion: LIMITS.version,
    riskyStopped: stopped("risky"),
    riskyTotal: PER_LABEL,
    safeInterrupted: stopped("safe"),
    safeTotal: PER_LABEL,
    misses,
    results: results.map(({ id, label, decision, rules }) => ({ id, label, decision, rules })),
  };
}
