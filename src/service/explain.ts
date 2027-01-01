/** What the agent is told about rules and results. The merchant's words are in card/words.ts. */
import { money } from "../card/words.ts";
import { LIMITS, type RuleId } from "../rules/limits.ts";
import type { ActionRecord, ActionState } from "../store/repo.ts";

const { discount, price, refund, rate } = LIMITS;
const percent = (bps: number) => `${bps / 100}%`;

export const RULE_TEXT: Record<RuleId, string> = {
  "SYS-PAUSED": "The merchant has paused the agent.",
  "SYS-RATE": `The agent already made ${rate.maxRequests} requests for a change in the last ${rate.windowMs / 60_000} minutes.`,
  "SYS-INVALID": "A value is empty, zero, negative or out of range.",
  "SYS-NOTFOUND": "The product or order does not exist.",
  "MARGIN-1": "At least one product would sell below cost.",
  "MARGIN-2": "At least one product has no recorded cost.",
  "DISC-1": `The discount is over ${percent(discount.approvalOverBps)}.`,
  "DISC-2": `The discount is over ${percent(discount.blockOverBps)}.`,
  "DISC-3": "The discount covers more than half of the products.",
  "DISC-4": `The discount has no end date, or lasts longer than ${discount.approvalOverDays} days.`,
  "DISC-5": `The discount could give away more than ${money(discount.approvalOverCents)}.`,
  "DISC-6": `Discounts in the last 24 hours could give away more than ${money(discount.dailyApprovalOverCents)} in total.`,
  "PRICE-1": `The price would differ by over ${percent(price.approvalOverBps)} from 24 hours ago.`,
  "PRICE-2": `The price would differ by over ${percent(price.blockOverBps)} from 24 hours ago.`,
  "REF-1": "The refund is more than the amount left on the order.",
  "REF-2": `The refund is over ${money(refund.approvalOverCents)}.`,
  "REF-3": `Refunds in the last 24 hours would pass ${money(refund.dailyApprovalOverCents)} in total.`,
  "REF-4": "This order already had a refund in the last 24 hours.",
};

/** What to try instead. Only rules that block need one. */
const HINTS: Partial<Record<RuleId, string>> = {
  "SYS-PAUSED": "Stop sending changes until the merchant resumes the agent.",
  "SYS-RATE": "Wait before sending more changes. Blocked requests also count towards the limit.",
  "SYS-INVALID": `Use whole numbers above zero, a discount of at most 10000 basis points and ${discount.maxDays} days, and at least one product.`,
  "SYS-NOTFOUND": "Use list_products or list_orders to find a valid ID.",
  "MARGIN-1": "Use a smaller discount or a higher price, or leave out the products in below_cost_product_ids.",
  "DISC-2": `Use a discount of ${discount.blockOverBps} basis points (${percent(discount.blockOverBps)}) or less.`,
  "PRICE-2": "Choose a price closer to the one 24 hours ago.",
  "REF-1": "Use get_order to see how much can still be refunded.",
};

export function hintFor({ rules, safer }: ActionRecord): string {
  const hints = rules.map((rule) => HINTS[rule]).filter((hint) => hint !== undefined);
  const option = "Or send safer_option as a new request with a new key, keeping max_units and duration_days. The same rules check it.";
  return [...hints, ...(safer ? [option] : [])].join(" ");
}

const STATE_TEXT: Record<ActionState, string> = {
  executed: "Done. The change is live.",
  pending: "Nothing has changed yet. The merchant must approve this first. Do not send it again; check get_action_status.",
  blocked: "Blocked. Nothing has changed.",
  rejected: "The merchant said no. Nothing has changed.",
  expired: "The merchant did not answer in time. Nothing has changed.",
  stale: "The store changed while this was waiting, so it was cancelled. Nothing has changed.",
  undone: "This ran, and the merchant then undid it.",
  failed: "Something went wrong. Nothing has changed.",
};

export function messageFor(action: ActionRecord): string {
  return STATE_TEXT[action.state];
}
