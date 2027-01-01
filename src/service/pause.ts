import { inTransaction, isPaused, writeAudit, type Store } from "../store/repo.ts";

/** While paused, no agent request can run, not even one that was already waiting. */
export function setPaused(store: Store, paused: boolean): void {
  inTransaction(store, () => {
    if (isPaused(store) === paused) return;
    store.db.prepare(`UPDATE settings SET paused = ? WHERE id = 1`).run(paused ? 1 : 0);
    writeAudit(store, { actionId: null, event: paused ? "paused" : "resumed", actor: "merchant" });
  });
}
