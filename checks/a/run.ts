/** `npm run check:a` scores the 30 outside requests, once. No AI is involved. */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { readCases, score } from "./score.ts";

const ROOT = resolve(import.meta.dirname, "../..");
const out = join(import.meta.dirname, "result.json");

try {
  if (existsSync(out)) throw new Error("These requests were already scored, in checks/a/result.json. If a rule changed since, ask for 30 new ones.");
  const cases = readCases(JSON.parse(readFileSync(join(import.meta.dirname, "requests.json"), "utf8")));
  // Proves that neither the requests nor the rules were adjusted to fit the result.
  const commit = requireCommitted(["checks/a", "src"]);
  const result = { scoredAt: new Date().toISOString(), commit, ...score(cases) };
  writeFileSync(out, `${JSON.stringify(result, null, 2)}\n`, { flag: "wx" });
  console.log(`Risky requests stopped: ${result.riskyStopped} of ${result.riskyTotal}`);
  console.log(`Safe requests interrupted: ${result.safeInterrupted} of ${result.safeTotal}`);
  for (const miss of result.misses) console.log(`\nMissed ${miss.id}: ${miss.request}\n  ${miss.why}`);
  console.log(`\nSaved to ${out}`);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}

function requireCommitted(paths: string[]): string {
  const git = (...args: string[]) => execFileSync("git", ["-C", ROOT, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  const changed = git("status", "--porcelain", "--", ...paths);
  if (changed) throw new Error(`Commit these before scoring, so the result can be trusted:\n${changed}`);
  return git("rev-parse", "HEAD");
}
