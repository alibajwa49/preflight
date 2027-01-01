import * as z from "zod";
import { rejectAction } from "../../../service/approve.ts";
import { shortName } from "../../../web/messages.ts";
import { changeRoute } from "../../../web/route.ts";

export const POST = changeRoute(z.strictObject({ actionId: z.string().max(64) }), (store, { actionId }) => {
  const { rejected, action } = rejectAction(store, actionId);
  const what = shortName(store, action.action);
  return rejected ? `Rejected: ${what}. Nothing changed.` : `No change: ${what}. This request was already decided.`;
});
