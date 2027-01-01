/**
 * Merchant sign-in for a page that only runs on this computer. A one-time link
 * is printed in the terminal. Sessions live in memory, so a restart ends them.
 */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

const COOKIE = "preflight_session";

interface Auth {
  /** null once the link has been used. */
  token: string | null;
  readonly sessions: Set<string>;
}

// Next.js bundles startup code and routes separately, so they share this object.
const shared = globalThis as typeof globalThis & { preflightAuth?: Auth };

function auth(): Auth {
  return (shared.preflightAuth ??= { token: null, sessions: new Set() });
}

const newSecret = () => randomBytes(32).toString("base64url");
const digest = (text: string) => createHash("sha256").update(text).digest();

export function createSignInToken(): string {
  const token = newSecret();
  auth().token = token;
  return token;
}

/** Returns a cookie the first time the right token is used, and null after that. */
export function signIn(token: string): string | null {
  const state = auth();
  if (state.token === null || !timingSafeEqual(digest(token), digest(state.token))) return null;
  state.token = null;
  const session = newSecret();
  state.sessions.add(session);
  return `${COOKIE}=${session}; Path=/; HttpOnly; SameSite=Strict`;
}

type Refusal = { readonly status: 401 | 403; readonly message: string };

/**
 * Checks who is asking and from where. Checking Host stops a website that
 * points its own domain at 127.0.0.1. Checking Origin stops other pages from
 * sending a change.
 */
export function refuse(headers: Headers, kind: "read" | "change"): Refusal | null {
  const host = headers.get("host") ?? "";
  if (!/^127\.0\.0\.1:\d+$/.test(host)) return { status: 403, message: "Open Preflight at 127.0.0.1." };
  if (kind === "change" && headers.get("origin") !== `http://${host}`) {
    return { status: 403, message: "Changes can only be made from the Preflight page." };
  }
  const session = readCookie(headers.get("cookie") ?? "");
  if (session === undefined || !auth().sessions.has(session)) {
    return { status: 401, message: "You are signed out. Restart Preflight to get a new sign-in link." };
  }
  return null;
}

function readCookie(header: string): string | undefined {
  const prefix = `${COOKIE}=`;
  return header
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(prefix))
    ?.slice(prefix.length);
}
