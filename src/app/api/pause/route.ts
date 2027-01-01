import * as z from "zod";
import { setPaused } from "../../../service/pause.ts";
import { changeRoute } from "../../../web/route.ts";

export const POST = changeRoute(z.strictObject({ paused: z.boolean() }), (store, { paused }) => {
  setPaused(store, paused);
  return paused ? "Agent paused. No agent change can run until you resume it." : "Agent resumed.";
});
