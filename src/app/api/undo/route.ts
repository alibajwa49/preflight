import * as z from "zod";
import { undoAction } from "../../../service/undo.ts";
import { shortName } from "../../../web/messages.ts";
import { changeRoute } from "../../../web/route.ts";

export const POST = changeRoute(z.strictObject({ actionId: z.string().max(64) }), (store, { actionId }) => {
  const { outcome, message, action } = undoAction(store, actionId);
  const what = shortName(store, action.action);
  if (outcome === "refused") return `Not undone: ${what}. ${message ?? ""}`;
  return outcome === "undone" ? `Undone: ${what}.` : `Already undone: ${what}.`;
});
