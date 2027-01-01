import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished } from "vitest";
import { approveAction } from "../../src/service/approve.ts";
import { undoAction } from "../../src/service/undo.ts";
import { openStore } from "../../src/store/repo.ts";
import { value } from "./helpers.ts";

const ROOT = join(import.meta.dirname, "../..");

function startDemo() {
  const folder = mkdtempSync(join(tmpdir(), "preflight-demo-"));
  const path = join(folder, "demo.db");
  spawnSync(process.execPath, [join(ROOT, "src/store/create.ts"), path, "--demo"]);
  const merchant = openStore(path);
  const agent = spawn(process.execPath, [join(ROOT, "demo/agent.ts"), path]);
  onTestFinished(() => { agent.kill(); merchant.db.close(); rmSync(folder, { recursive: true }); });
  const seen = { output: "" };
  for (const stream of [agent.stdout, agent.stderr]) stream.on("data", (chunk: Buffer) => { seen.output += chunk.toString(); });
  const ended = new Promise((resolve) => { agent.on("close", resolve); });
  const see = (text: string) => expect.poll(() => seen.output, { timeout: 10_000 }).toContain(text);
  return { merchant, agent, seen, ended, see };
}

it("the scripted agent shows the plan's numbers: one blocked, one waiting, five allowed", async () => {
  const { merchant, agent, seen, ended, see } = startDemo();
  await see("Press Enter: ask for 90% off everything");
  expect(seen.output).toContain("SCRIPTED AGENT. No AI is choosing these requests.");
  agent.stdin.write("\n");
  await see("request_discount: BLOCKED\n  It could give away $34,740.90.\n  Below cost: 19 products. No recorded cost: 1.\n  Safer option offered: 20% off 19 products.");
  agent.stdin.write("\n");
  await see("request_discount: PENDING\n  It could give away $1,597.25, with $2,242.75 profit left.");
  const { action } = approveAction(merchant, value(merchant, "SELECT id FROM approvals") as string);
  agent.stdin.write("\n");
  await see("The sale is now: EXECUTED");
  expect(undoAction(merchant, action.id).outcome).toBe("undone");
  agent.stdin.write("\n");
  expect(await ended).toBe(0);
  for (const [i, total] of ["$29.00", "$58.00", "$87.00", "$116.00", "$145.00"].entries()) {
    expect(seen.output).toContain(`request_refund d${i + 1}: EXECUTED\n  Refunds today: ${total}`);
  }
  expect(seen.output).toContain("request_refund d6: PENDING\n  Refunds today, if approved: $174.00");
}, 30_000);

it("carries on if the merchant has not answered", async () => {
  const { agent, seen, ended } = startDemo();
  agent.stdin.end("\n\n\n\n");
  expect(await ended).toBe(0);
  expect(seen.output).toContain("The sale is now: PENDING");
}, 30_000);
