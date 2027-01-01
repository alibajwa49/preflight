import { Worker } from "node:worker_threads";
import { describe, expect, it } from "vitest";
import type { Job } from "./race-worker.ts";
import { NOW, price, refund } from "../state.ts";
import { approvalId, priceOf, refundedOn, testStore, value } from "./helpers.ts";

/** Runs every job at the same moment, each on its own thread and connection. */
function race(path: string, jobs: Job[]): Promise<string[]> {
  const gate = new SharedArrayBuffer(4);
  return Promise.all(
    jobs.map(
      (job) =>
        new Promise<string>((resolve, reject) => {
          const workerData = { path, now: NOW, job, gate, total: jobs.length };
          const worker = new Worker(new URL("./race-worker.ts", import.meta.url), { workerData });
          worker.once("message", resolve);
          worker.once("error", reject);
        }),
    ),
  );
}

// A race can be won by luck, so each one runs several times.
describe.each([1, 2, 3, 4, 5])("at the same moment, round %i", () => {
  it("four approvals of one action: exactly one runs", async () => {
    const { store, path, ask } = testStore();
    const id = approvalId(ask(refund("o3", 5000)));
    const results = await race(path, Array.from({ length: 4 }, () => ({ kind: "approve", approvalId: id })));
    expect(results.toSorted()).toEqual(["already_decided", "already_decided", "already_decided", "executed"]);
    expect(refundedOn(store, "o3")).toBe(5000);
  });

  it("two refunds that together pass the order total: only one runs", async () => {
    const { store, path } = testStore();
    const jobs = ["one", "two"].map((agentId): Job => ({ kind: "submit", agentId, key: "k", action: refund("o2", 2000) }));
    expect((await race(path, jobs)).toSorted()).toEqual(["blocked", "executed"]);
    expect(refundedOn(store, "o2")).toBe(2000);
  });

  it("two waiting refunds that together pass the order total, approved at once: one runs", async () => {
    const { store, path, ask } = testStore();
    const jobs = [ask(refund("o1", 4000)), ask(refund("o1", 4000))].map((a): Job => ({ kind: "approve", approvalId: approvalId(a) }));
    expect((await race(path, jobs)).toSorted()).toEqual(["executed", "stale"]);
    expect(refundedOn(store, "o1")).toBe(4000);
  });

  it("the same request sent four times: runs once", async () => {
    const { store, path } = testStore();
    const jobs = Array.from({ length: 4 }, (): Job => ({ kind: "submit", agentId: "a", key: "k", action: refund("o1", 1000) }));
    expect(await race(path, jobs)).toEqual(["executed", "executed", "executed", "executed"]);
    expect(refundedOn(store, "o1")).toBe(1000);
  });

  it("four undos: one change", async () => {
    const { store, path, ask } = testStore();
    const { id } = ask(price("p01", 6200));
    const results = await race(path, Array.from({ length: 4 }, () => ({ kind: "undo", actionId: id })));
    expect(results.filter((r) => r === "undone")).toHaveLength(1);
    expect(priceOf(store, "p01")).toBe(6900);
    expect(value(store, "SELECT COUNT(*) FROM audit WHERE event = 'undone'")).toBe(1);
  });
});
