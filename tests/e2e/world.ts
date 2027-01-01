/** Starts the whole system: a real MCP client asks, and a real browser answers. */
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { test as base } from "@playwright/test";
import { seedStore } from "../../src/store/fill.ts";
import { openStore } from "../../src/store/repo.ts";

const ROOT = new URL("../..", import.meta.url).pathname;

export interface World {
  readonly signInLink: string;
  readonly origin: string;
  /** Sends one agent request and returns the state it ended in. */
  readonly ask: (tool: string, args: Record<string, unknown>) => Promise<string>;
}

/** Every test gets its own store, page server and agent. */
export const test = base.extend<{ world: World }>({
  // Playwright needs the first argument to be destructured, even when it is empty.
  world: async ({}, use) => {
    const folder = mkdtempSync(join(tmpdir(), "preflight-e2e-"));
    const path = join(folder, "store.db");
    const store = openStore(path);
    seedStore(store);
    store.db.close();

    const port = await freePort();
    const web = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", String(port)], {
      cwd: ROOT,
      env: { ...process.env, PREFLIGHT_DB: path, NEXT_TELEMETRY_DISABLED: "1" },
    });
    const signInLink = await new Promise<string>((resolve, reject) => {
      let output = "";
      const read = (chunk: Buffer) => {
        output += chunk.toString();
        const link = /http:\S+token=\S+/.exec(output)?.[0];
        if (link && output.includes("Ready")) resolve(link);
      };
      web.stdout.on("data", read);
      web.stderr.on("data", read);
      web.once("exit", () => { reject(new Error(`The web server stopped:\n${output}`)); });
    });

    const client = new Client({ name: "e2e", version: "1.0.0" }, { versionNegotiation: { mode: { pin: "2026-07-28" } } });
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [join(ROOT, "src/mcp/server.ts")],
        env: { PREFLIGHT_AGENT_ID: "shop-agent", PREFLIGHT_DB: path },
        stderr: "ignore",
      }),
    );
    let key = 0;
    await use({
      signInLink,
      origin: `http://127.0.0.1:${port}`,
      ask: async (tool, args) => {
        const result = await client.callTool({ name: tool, arguments: { idempotency_key: `k${++key}`, reason: "Test", ...args } });
        return (result.structuredContent as { state: string }).state;
      },
    });
    await client.close();
    web.kill();
    rmSync(folder, { recursive: true });
  },
  baseURL: async ({ world }, use) => { await use(world.origin); },
});

function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const server = createServer().listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() => { resolve(typeof address === "object" && address ? address.port : 0); });
    });
  });
}
