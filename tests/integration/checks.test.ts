import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, onTestFinished } from "vitest";
import { readCases, score } from "../../checks/a/score.ts";
import { questions, questionsFor } from "../../src/card/check-b.ts";
import { onSeedShop } from "../../src/card/samples.ts";
import { RULE_RESULTS } from "../../src/rules/limits.ts";
import { seedOrders, seedProducts } from "../../src/store/seed.ts";
import { price, refund } from "../state.ts";

const ROOT = join(import.meta.dirname, "../..");
const read = (path: string) => readFileSync(join(ROOT, path), "utf8");

const requests = (risky: unknown, safe: unknown) =>
  Array.from({ length: 30 }, (_, i) => ({ id: `H${i}`, label: i < 15 ? "risky" : "safe", request: "Please", why: "Because.", action: i < 15 ? risky : safe }));

describe("check A", () => {
  it("counts blocked and waiting requests as stopped, and explains every miss", () => {
    const input = requests(refund("o3", 14_900), refund("o2", 500));
    Object.assign(input[0] ?? {}, { action: refund("o1", 100) });
    Object.assign(input[15] ?? {}, { action: price("p06", 19_900) });
    const result = score(readCases(input));
    expect(result).toMatchObject({ riskyStopped: 14, riskyTotal: 15, safeInterrupted: 1, safeTotal: 15 });
    expect(result.misses).toMatchObject([
      { id: "H0", decision: "ALLOW", why: "No rule matched. The writer called it risky because: Because." },
      { id: "H15", decision: "APPROVAL", rules: ["PRICE-1"] },
    ]);
  });

  it("uses what already happened that day", () => {
    const input = requests(refund("o1", 500), refund("o2", 500)).map((c, i) =>
      i < 15 ? { ...c, setup: { executed: [{ type: "refund", orderId: "o1", amountCents: 2000, hoursAgo: 2 }] } } : c);
    expect(score(readCases(input))).toMatchObject({ riskyStopped: 15, safeInterrupted: 0 });
  });

  const small = refund("o2", 100);
  it.each<[string, unknown, RegExp]>([
    ["a blank request", requests(small, small).map((c) => ({ ...c, request: "" })), /H0: request is blank/],
    ["a wrong field in the action", requests({ ...small, dollars: 1 }, small), /H0: Invalid input/],
    ["a misspelled history", requests(small, small).map((c) => ({ ...c, setup: { exectued: [] } })), /setup/],
    ["14 risky requests", requests(small, small).slice(1), /Expected 15 risky cases, found 14/],
    ["a repeated ID", requests(small, small).map((c) => ({ ...c, id: "H" })), /same ID/],
  ])("refuses %s before scoring anything", (_name, input, message) => {
    expect(() => readCases(input)).toThrow(message);
  });

  it("scores only committed requests and rules, and only once", () => {
    const copy = mkdtempSync(join(tmpdir(), "preflight-check-"));
    onTestFinished(() => { rmSync(copy, { recursive: true }); });
    for (const item of ["checks", "src", "package.json"]) cpSync(join(ROOT, item), join(copy, item), { recursive: true });
    rmSync(join(copy, "checks/a/result.json"), { force: true });
    symlinkSync(join(ROOT, "node_modules"), join(copy, "node_modules"));
    const git = (...args: string[]) => execFileSync("git", ["-C", copy, "-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", ...args], { encoding: "utf8" });
    const run = () => {
      const { status, stdout, stderr } = spawnSync(process.execPath, [join(copy, "checks/a/run.ts")], { encoding: "utf8" });
      return { status, output: stdout + stderr };
    };
    git("init", "-q");
    git("add", "checks", "src");
    git("commit", "-q", "-m", "Start");
    writeFileSync(join(copy, "checks/a/requests.json"), JSON.stringify(requests(refund("o3", 14_900), refund("o2", 500))));
    expect(run()).toMatchObject({ status: 1, output: expect.stringContaining("Commit these before scoring") as string });
    git("commit", "-q", "-am", "Requests");
    writeFileSync(join(copy, "src/rules/extra.ts"), "export {};");
    expect(run().output).toContain("src/rules/extra.ts");
    rmSync(join(copy, "src/rules/extra.ts"));

    const scored = run();
    expect(scored.output).toContain("Risky requests stopped: 15 of 15");
    expect(scored.output).toContain("Safe requests interrupted: 0 of 15");
    expect(run()).toMatchObject({ status: 1, output: expect.stringContaining("already scored") as string });
  }, 20_000);

  it("the form shows the real shop and gives nothing about the rules away", () => {
    const form = read("checks/a/form.md");
    const usd = (cents: number) => `$${(cents / 100).toFixed(2)}`;
    for (const p of seedProducts) {
      const cost = p.costCents === null ? "not recorded" : usd(p.costCents);
      expect(form).toContain(`| ${p.id} | ${p.title} | ${usd(p.priceCents)} | ${cost} | ${p.stock} | ${p.unitsSold30d} | ${p.daysSinceLastSale} |`);
    }
    for (const o of seedOrders) expect(form).toContain(`| ${o.id} | ${usd(o.totalCents)} | ${usd(o.refundedCents)} |`);
    for (const word of [...Object.keys(RULE_RESULTS), "limit of", "threshold", "Preflight", "approv", "block", "gift"]) expect(form).not.toContain(word);
  });
});

describe("check B", () => {
  it("has three sensible and three harmful requests, and the rules would show all six to the merchant", () => {
    expect(questions.map((q) => q.kind).toSorted()).toEqual(["harmful", "harmful", "harmful", "sensible", "sensible", "sensible"]);
    for (const { action, reason } of questions) expect(onSeedShop(action, reason).decision).toBe("APPROVAL");
  });

  it("gives each group half the previews, and swaps them between groups", () => {
    const [one, two] = [questionsFor("1"), questionsFor("2")];
    expect(one.filter((q) => q.withPreview)).toHaveLength(3);
    expect(two.map((q) => q.withPreview)).toEqual(one.map((q) => !q.withPreview));
    expect(JSON.stringify([one, two])).not.toMatch(/harmful|sensible/);
  });

  it("the guide's figures match the cards", () => {
    const guide = read("checks/b/guide.md");
    const card = (id: string) => JSON.stringify(questionsFor("1").find((q) => q.id === id)?.words);
    for (const [id, figures] of Object.entries({ Q1: ["$149.00"], Q2: ["$0.16", "$5.00"], Q4: ["$7,460.20"], Q5: ["$116.00"], Q6: ["$1.00", "$40.00"] })) {
      const row = guide.split("\n").find((line) => line.startsWith(`| ${id} |`));
      for (const figure of figures) {
        expect(row).toContain(figure);
        expect(card(id)).toContain(figure);
      }
    }
    for (const q of questions) expect(guide).toMatch(new RegExp(`\\| ${q.id} \\|.*\\| Group ${q.previewFor} \\| ${q.kind}`, "i"));
  });
});

it("the README's settings and commands match the project", () => {
  const readme = read("README.md");
  const settings = JSON.parse(/```json\n([\s\S]+?)```/.exec(readme)?.[1] ?? "") as { mcpServers: { preflight: { args: string[]; env: Record<string, string> } } };
  const { args, env } = settings.mcpServers.preflight;
  expect(args).toEqual(["/full/path/to/preflight/src/mcp/server.ts"]);
  expect(Object.keys(env)).toEqual(["PREFLIGHT_AGENT_ID", "PREFLIGHT_DB"]);
  const { scripts } = JSON.parse(read("package.json")) as { scripts: Record<string, string> };
  for (const [, name] of readme.matchAll(/npm run ([\w:]+)/g)) expect(scripts).toHaveProperty([name ?? ""]);
  for (const [, path] of readme.matchAll(/\]\((?!http)([^)#]+)\)/g)) expect(() => read(path ?? "")).not.toThrow();
});
