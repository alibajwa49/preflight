import { refuse } from "../../../web/session.ts";
import { getStore } from "../../../web/store.ts";
import { loadView } from "../../../web/view.ts";

export function GET(request: Request): Response {
  const refusal = refuse(request.headers, "read");
  if (refusal) return Response.json({ message: refusal.message }, { status: refusal.status });
  return Response.json(loadView(getStore()));
}
