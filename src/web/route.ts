/** Shared by every route that changes something: same checks, same answer shape. */
import type * as z from "zod";
import { ServiceError } from "../service/action.ts";
import type { Store } from "../store/repo.ts";
import { refuse } from "./session.ts";
import { getStore } from "./store.ts";
import { loadView, type View } from "./view.ts";

export interface ChangeResponse {
  readonly message: string;
  readonly view: View;
}

export function changeRoute<T>(schema: z.ZodType<T>, work: (store: Store, input: T) => string) {
  return async (request: Request): Promise<Response> => {
    const refusal = refuse(request.headers, "change");
    if (refusal) return Response.json({ message: refusal.message }, { status: refusal.status });

    const body = schema.safeParse(await request.json().catch(() => undefined));
    if (!body.success) return Response.json({ message: "That request was not valid." }, { status: 400 });

    try {
      const store = getStore();
      const message = work(store, body.data);
      return Response.json({ message, view: loadView(store) } satisfies ChangeResponse);
    } catch (error) {
      if (error instanceof ServiceError) return Response.json({ message: error.message }, { status: 404 });
      console.error(error);
      return Response.json({ message: "Something went wrong. Check recent activity before trying again." }, { status: 500 });
    }
  };
}
