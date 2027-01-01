/** Everything the merchant page shows, as plain text and numbers. */
import { cardWords, describeRequest, ruleWarnings, type CardStatus, type CardWords } from "../card/words.ts";
import type { Action, State } from "../rules/decide.ts";
import { LIMITS } from "../rules/limits.ts";
import { markChanged } from "../service/approve.ts";
import { expireOverdue } from "../service/lifecycle.ts";
import { isPaused, listChanges, listPending, listRecent, loadState, wasAskedAgain, type ActionRecord, type ActionState, type Store } from "../store/repo.ts";

const RECENT_LIMIT = 30;

export interface WaitingCard {
  readonly actionId: string;
  readonly approvalId: string;
  readonly status: CardStatus;
  readonly words: CardWords;
  readonly minutesLeft: number;
}

export interface Activity {
  readonly actionId: string;
  readonly status: CardStatus;
  readonly change: string;
  /** Why it was blocked. Empty for anything else. */
  readonly why: readonly string[];
  readonly minutesAgo: number;
  /** null when there is nothing to undo. */
  readonly undoButton: string | null;
  /** The card as it was. null if the request was not valid. */
  readonly words: CardWords | null;
}

export interface View {
  readonly paused: boolean;
  readonly waiting: readonly WaitingCard[];
  readonly recent: readonly Activity[];
  /** Changes too old for `recent`, so newer requests can never hide an undo button. */
  readonly earlier: readonly Activity[];
}

export function loadView(store: Store): View {
  expireOverdue(store);
  markChanged(store);
  // Only used for product names and stock. No agent has an empty name.
  const state = loadState(store, "", "approve");
  const recent = listRecent(store, RECENT_LIMIT);
  const shown = new Set(recent.map((action) => action.id));
  const earlier = listChanges(store, state.nowMs - LIMITS.dayMs).filter((action) => !shown.has(action.id));
  return {
    paused: isPaused(store),
    waiting: listPending(store).map((action) => toCard(store, action, state)),
    recent: recent.map((action) => toActivity(action, state)),
    earlier: earlier.map((action) => toActivity(action, state)),
  };
}

function toCard(store: Store, record: ActionRecord, state: State): WaitingCard {
  const { approval } = record;
  const words = wordsFor(record, state);
  if (!approval || !words) throw new Error("A waiting action needs an approval and a cost preview");
  return {
    actionId: record.id,
    approvalId: approval.id,
    status: wasAskedAgain(store, record.id) ? "again" : "waiting",
    words,
    minutesLeft: Math.max(1, Math.ceil((approval.expiresAt - state.nowMs) / 60_000)),
  };
}

const STATUS: Record<ActionState, CardStatus> = {
  pending: "waiting",
  executed: "done",
  blocked: "blocked",
  rejected: "rejected",
  expired: "expired",
  stale: "changed",
  undone: "undone",
  failed: "failed",
};

const UNDO_BUTTON: Record<Action["type"], string | null> = {
  discount: "Undo: end discount",
  price_change: "Undo: restore old price",
  refund: null,
};

function toActivity(record: ActionRecord, state: State): Activity {
  const words = wordsFor(record, state);
  return {
    actionId: record.id,
    status: STATUS[record.state],
    change: (words ?? describeRequest(record.action, state, null)).change,
    why: record.state === "blocked" ? (words?.warnings ?? ruleWarnings(record.rules)) : [],
    minutesAgo: Math.max(0, Math.floor((state.nowMs - (record.executedAt ?? record.createdAt)) / 60_000)),
    undoButton: record.state === "executed" ? UNDO_BUTTON[record.action.type] : null,
    words,
  };
}

function wordsFor({ action, preview, rules, safer, decision, reason }: ActionRecord, state: State): CardWords | null {
  if (!preview || !decision) return null;
  return cardWords(action, { decision, rules, preview, safer, version: LIMITS.version }, state, reason);
}
