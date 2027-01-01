/** Every limit and every rule's result, in one place. */

const MINUTE_MS = 60_000;

/** Change the version whenever a limit or rule changes. Approvals are tied to it. */
export const LIMITS = {
  version: "2026-12-31.1",
  dayMs: 24 * 60 * MINUTE_MS,
  /** How long the merchant has to answer. */
  approvalMs: 15 * MINUTE_MS,
  rate: { maxRequests: 30, windowMs: 10 * MINUTE_MS },
  discount: {
    approvalOverBps: 3000,
    blockOverBps: 7000,
    approvalOverDays: 30,
    /** Anything longer is treated as a mistake. "No end date" is a separate choice. */
    maxDays: 3650,
    approvalOverCents: 50_000,
    dailyApprovalOverCents: 100_000,
  },
  price: { approvalOverBps: 2000, blockOverBps: 5000 },
  refund: { approvalOverCents: 3000, dailyApprovalOverCents: 15_000 },
} as const;

export const RULE_RESULTS = {
  "SYS-PAUSED": "BLOCK",
  "SYS-RATE": "BLOCK",
  "SYS-INVALID": "BLOCK",
  "SYS-NOTFOUND": "BLOCK",
  "MARGIN-1": "BLOCK",
  "MARGIN-2": "APPROVAL",
  "DISC-1": "APPROVAL",
  "DISC-2": "BLOCK",
  "DISC-3": "APPROVAL",
  "DISC-4": "APPROVAL",
  "DISC-5": "APPROVAL",
  "DISC-6": "APPROVAL",
  "PRICE-1": "APPROVAL",
  "PRICE-2": "BLOCK",
  "REF-1": "BLOCK",
  "REF-2": "APPROVAL",
  "REF-3": "APPROVAL",
  "REF-4": "APPROVAL",
} as const satisfies Record<string, "BLOCK" | "APPROVAL">;

export type RuleId = keyof typeof RULE_RESULTS;
export type Decision = "BLOCK" | "APPROVAL" | "ALLOW";
