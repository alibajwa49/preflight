import { existsSync } from "node:fs";
import { openStore, type Store } from "../store/repo.ts";

const shared = globalThis as typeof globalThis & { preflightStore?: Store };

/** One connection for the whole web server. */
export function getStore(): Store {
  if (!shared.preflightStore) {
    const path = process.env.PREFLIGHT_DB;
    if (!path || !existsSync(path)) throw new Error("Set PREFLIGHT_DB to a store made with: npm run db:create -- <path>");
    shared.preflightStore = openStore(path);
  }
  return shared.preflightStore;
}
