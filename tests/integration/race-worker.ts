/** Runs in its own thread with its own connection, like a separate process would. */
import { parentPort, workerData } from "node:worker_threads";
import type { Action } from "../../src/rules/decide.ts";
import { approveAction } from "../../src/service/approve.ts";
import { submitAction } from "../../src/service/submit.ts";
import { undoAction } from "../../src/service/undo.ts";
import { openStore } from "../../src/store/repo.ts";

export type Job =
  | { readonly kind: "approve"; readonly approvalId: string }
  | { readonly kind: "undo"; readonly actionId: string }
  | { readonly kind: "submit"; readonly agentId: string; readonly key: string; readonly action: Action };

const { path, now, job, gate, total } = workerData as {
  path: string;
  now: number;
  job: Job;
  gate: SharedArrayBuffer;
  total: number;
};
const store = openStore(path, () => now);

// Wait until every thread is ready, so they all start at the same moment.
const ready = new Int32Array(gate);
Atomics.add(ready, 0, 1);
Atomics.notify(ready, 0);
for (let seen = Atomics.load(ready, 0); seen < total; seen = Atomics.load(ready, 0)) Atomics.wait(ready, 0, seen, 5000);

parentPort?.postMessage(run());
store.db.close();

function run(): string {
  switch (job.kind) {
    case "approve":
      return approveAction(store, job.approvalId).outcome;
    case "undo":
      return undoAction(store, job.actionId).outcome;
    case "submit":
      return submitAction(store, { agentId: job.agentId, idempotencyKey: job.key, reason: "Race", action: job.action }).action.state;
  }
}
