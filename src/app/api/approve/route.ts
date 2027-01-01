import * as z from "zod";
import { approveAction } from "../../../service/approve.ts";
import { approveMessage, shortName } from "../../../web/messages.ts";
import { changeRoute } from "../../../web/route.ts";

/** Takes an approval ID, not an action ID, so it can only approve the card that was shown. */
export const POST = changeRoute(z.strictObject({ approvalId: z.string().max(64) }), (store, { approvalId }) => {
  const { outcome, action } = approveAction(store, approvalId);
  return approveMessage(outcome, shortName(store, action.action));
});
