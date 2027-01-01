/** Starts the MCP server on stdio. Stdout belongs to the protocol: log to stderr only. */
import { existsSync } from "node:fs";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { MAX_LENGTH } from "../service/action.ts";
import { openStore } from "../store/repo.ts";
import { createServer } from "./tools.ts";

const { PREFLIGHT_AGENT_ID: agentId, PREFLIGHT_DB: path } = process.env;

if (!agentId || agentId.length > MAX_LENGTH.id) fail(`Set PREFLIGHT_AGENT_ID to a name of 1 to ${MAX_LENGTH.id} characters.`);
if (!path) fail("Set PREFLIGHT_DB to the path of the store database.");
if (!existsSync(path)) fail("No database at PREFLIGHT_DB. Create one with: npm run db:create -- <path>");

const store = openStore(path);
const handle = serveStdio(() => createServer(store, agentId), { onerror: (error) => { console.error(error); } });
console.error(`Preflight is ready for agent "${agentId}".`);

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    void handle.close().finally(() => {
      store.db.close();
      process.exit(0);
    });
  });
}

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}
