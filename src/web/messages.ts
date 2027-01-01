/** What the merchant reads after pressing a button. */
import { describeRequest } from "../card/words.ts";
import type { Action } from "../rules/decide.ts";
import type { ApproveOutcome } from "../service/approve.ts";
import { loadState, type Store } from "../store/repo.ts";

/** For example "25% off 6 products", as on the approve button. */
export function shortName(store: Store, action: Action): string {
  return describeRequest(action, loadState(store, "", "approve"), null).shortName;
}

export function approveMessage(outcome: ApproveOutcome, what: string): string {
  switch (outcome) {
    case "executed":
      return `Approved: ${what}. The change is live.`;
    case "asked_again":
      return `Not run yet: ${what}. The numbers got worse while it was waiting. Check them and approve again.`;
    case "paused":
      return `Not run: ${what}. The agent is paused. Resume it first.`;
    case "blocked":
      return `Not run: ${what}. Your limits now block it, and approving cannot override that.`;
    case "stale":
      return `Not run: ${what}. Your store changed while it was waiting. The agent can ask again.`;
    case "expired":
      return `Not run: ${what}. It ran out of time. The agent can ask again.`;
    case "failed":
      return `Not run: ${what}. Something went wrong, and nothing changed.`;
    case "already_decided":
      return `No change: ${what}. This request was already decided.`;
  }
}
