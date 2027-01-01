/** Decides if the merchant has to look again before their approval counts. */
import type { BreakEven } from "../preview/prices.ts";
import type { Preview } from "./decide.ts";
import type { RuleId } from "./limits.ts";

export interface Shown {
  readonly rules: readonly RuleId[];
  readonly preview: Preview | null;
}

/** Worse means a rule the merchant has not seen, or any figure that costs more. */
export function isWorse(now: Shown, shown: Shown): boolean {
  if (now.rules.some((rule) => !shown.rules.includes(rule))) return true;
  if (!now.preview || !shown.preview || now.preview.type !== shown.preview.type) return true;
  const before = costs(shown.preview);
  return costs(now.preview).some((cost, i) => cost > (before[i] ?? -Infinity));
}

/** The figures on the card, turned round where needed so that higher is always worse. */
function costs(preview: Preview): number[] {
  switch (preview.type) {
    case "discount":
      return [preview.maximumCents, preview.usualPaceCents, lost(preview.profitLeftCents), timesNeeded(preview.breakEven), preview.todayAfterCents];
    case "price_change":
      return [lost(preview.profitAfterCents), lost(preview.profitChangeCents), timesNeeded(preview.breakEven)];
    case "refund":
      return [preview.amountCents, preview.todayAfterCents];
  }
}

/** An unknown profit is as bad as it gets, so a known one is never worse. */
function lost(profitCents: number | null): number {
  return profitCents === null ? Infinity : -profitCents;
}

function timesNeeded(breakEven: BreakEven | null): number {
  if (!breakEven) return 0;
  return breakEven.timesHundredths ?? Infinity;
}
