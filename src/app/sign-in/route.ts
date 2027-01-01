import { signIn } from "../../web/session.ts";

/** Swaps the one-time link for a session, then drops the token from the address bar. */
export function GET(request: Request): Response {
  const cookie = signIn(new URL(request.url).searchParams.get("token") ?? "");
  const headers = new Headers({ Location: "/" });
  if (cookie) headers.set("Set-Cookie", cookie);
  return new Response(null, { status: 303, headers });
}
