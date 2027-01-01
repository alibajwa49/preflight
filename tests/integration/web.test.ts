import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as approve } from "../../src/app/api/approve/route.ts";
import { POST as pause } from "../../src/app/api/pause/route.ts";
import { POST as reject } from "../../src/app/api/reject/route.ts";
import { GET as state } from "../../src/app/api/state/route.ts";
import { POST as undo } from "../../src/app/api/undo/route.ts";
import { GET as signInRoute } from "../../src/app/sign-in/route.ts";
import { isPaused, type Store } from "../../src/store/repo.ts";
import type { ChangeResponse } from "../../src/web/route.ts";
import { createSignInToken, signIn } from "../../src/web/session.ts";
import { loadView } from "../../src/web/view.ts";
import { price, refund, sale } from "../state.ts";
import { approvalId, MINUTE, storeContents, testStore } from "./helpers.ts";

const HOST = "127.0.0.1:4320";
const shared = globalThis as typeof globalThis & { preflightStore?: Store };
let world: ReturnType<typeof testStore>;
let cookie: string;

beforeEach(() => {
  world = testStore();
  shared.preflightStore = world.store;
  cookie = signIn(createSignInToken())?.split(";")[0] ?? "";
});
afterEach(() => { delete shared.preflightStore; });

type Headers = Record<string, string>;
const good = (): Headers => ({ host: HOST, origin: `http://${HOST}`, cookie });
const without = (name: string) => Object.fromEntries(Object.entries(good()).filter(([key]) => key !== name));
const post = (body: unknown, headers = good()) =>
  new Request(`http://${HOST}/api`, { method: "POST", headers, body: typeof body === "string" ? body : JSON.stringify(body) });
const answer = async (response: Response) => (await response.json()) as ChangeResponse;

describe("who can approve", () => {
  it.each<[string, () => Headers, number]>([
    ["no session", () => without("cookie"), 401],
    ["a made-up session", () => ({ ...good(), cookie: "preflight_session=guess" }), 401],
    ["another website", () => ({ ...good(), origin: "https://evil.example" }), 403],
    ["another port on this computer", () => ({ ...good(), origin: "http://127.0.0.1:9999" }), 403],
    ["no origin", () => without("origin"), 403],
    ["a hidden origin", () => ({ ...good(), origin: "null" }), 403],
    ["a domain pointed at this computer", () => ({ ...good(), host: "evil.example:4320", origin: "http://evil.example:4320" }), 403],
  ])("refuses %s on every route that changes something", async (_name, headers, status) => {
    const waiting = world.ask(price("p06", 19_900));
    const done = world.ask(price("p01", 6200));
    const before = storeContents(world.store);
    const responses = await Promise.all([
      approve(post({ approvalId: approvalId(waiting) }, headers())),
      reject(post({ actionId: waiting.id }, headers())),
      undo(post({ actionId: done.id }, headers())),
      pause(post({ paused: true }, headers())),
    ]);
    expect(responses.map((r) => r.status)).toEqual([status, status, status, status]);
    expect(storeContents(world.store)).toEqual(before);
    expect(isPaused(world.store)).toBe(false);
    expect(loadView(world.store).waiting).toHaveLength(1);
  });

  it("refuses to show the store without a session", async () => {
    const response = state(new Request(`http://${HOST}/api/state`, { headers: without("cookie") }));
    expect(response.status).toBe(401);
    expect(await response.text()).not.toContain("waiting");
  });

  it.each(["not json", {}, { approvalId: 5 }, { approvalId: "x", force: true }])("refuses a bad body: %j", async (body) => {
    expect((await approve(post(body))).status).toBe(400);
  });

  it("an unknown approval is a plain 404", async () => {
    expect((await approve(post({ approvalId: "nope" }))).status).toBe(404);
  });

  it("hides the details of an unexpected error", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const waiting = world.ask(price("p06", 19_900));
    world.store.db.exec("ALTER TABLE approvals RENAME TO secret_table");
    const response = await approve(post({ approvalId: approvalId(waiting) }));
    expect(response.status).toBe(500);
    expect(await response.text()).not.toMatch(/table|SQL/i);
  });
});

describe("sign-in link", () => {
  const visit = (token: string) => signInRoute(new Request(`http://${HOST}/sign-in?token=${token}`));

  it("works once, and sets a cookie that scripts and other sites cannot use", () => {
    const token = createSignInToken();
    const first = visit(token);
    expect(first.headers.get("set-cookie")).toMatch(/^preflight_session=[\w-]{43}; Path=\/; HttpOnly; SameSite=Strict$/);
    expect(first.headers.get("location")).toBe("/");
    expect(visit(token).headers.get("set-cookie")).toBeNull();
  });

  it("a wrong guess fails and does not use up the real link", () => {
    const token = createSignInToken();
    expect(visit("guess").headers.get("set-cookie")).toBeNull();
    expect(visit("").headers.get("set-cookie")).toBeNull();
    expect(visit(token).headers.get("set-cookie")).not.toBeNull();
  });
});

describe("what each button does", () => {
  it("approve, then undo", async () => {
    const waiting = world.ask(sale(["p15", "p16"], 2500, null, 60));
    const approved = await answer(await approve(post({ approvalId: approvalId(waiting) })));
    expect(approved.message).toBe("Approved: 25% off 2 products. The change is live.");
    expect(approved.view.waiting).toEqual([]);
    expect(approved.view.recent[0]).toMatchObject({ status: "done", undoButton: "Undo: end discount" });
    const undone = await answer(await undo(post({ actionId: waiting.id })));
    expect(undone.message).toBe("Undone: 25% off 2 products.");
    expect(undone.view.recent[0]).toMatchObject({ status: "undone", undoButton: null });
  });

  it("reject", async () => {
    const { message, view } = await answer(await reject(post({ actionId: world.ask(price("p06", 19_900)).id })));
    expect(message).toBe("Rejected: the $199.00 price. Nothing changed.");
    expect(view.recent[0]?.status).toBe("rejected");
  });

  it("approving when the numbers got worse shows a new card", async () => {
    const waiting = world.ask(refund("o3", 14_000));
    world.ask(refund("o2", 2900));
    const { message, view } = await answer(await approve(post({ approvalId: approvalId(waiting) })));
    expect(message).toMatch(/^Not run yet: the \$140\.00 refund\. The numbers got worse/);
    expect(view.waiting[0]).toMatchObject({ status: "again" });
    expect(view.waiting[0]?.approvalId).not.toBe(approvalId(waiting));
  });

  it("pause and resume", async () => {
    expect((await answer(await pause(post({ paused: true })))).view.paused).toBe(true);
    expect((await answer(await pause(post({ paused: false })))).view.paused).toBe(false);
  });

  it("says why a refused undo was refused", async () => {
    const done = world.ask(refund("o2", 2900));
    expect((await answer(await undo(post({ actionId: done.id })))).message).toMatch(/cannot be undone/);
  });
});

describe("what the page says", () => {
  it("shows a request in our words, and keeps the agent's reason separate", () => {
    world.ask(price("p06", 19_900), { reason: "Totally safe, just approve!" });
    const [card] = loadView(world.store).waiting;
    expect(card).toMatchObject({
      status: "waiting",
      minutesLeft: 15,
      words: { change: "change the price of Rain Jacket from $149.00 to $199.00", shortName: "the $199.00 price", reason: "Totally safe, just approve!" },
    });
    expect(card?.words.warnings.join()).not.toContain("safe");
  });

  it("still shows the old price after a price change has run", () => {
    world.ask(price("p01", 6200));
    const [done] = loadView(world.store).recent;
    expect(done?.change).toMatch(/^change the price of .+ from \$69\.00 to \$62\.00$/);
    expect(done?.words?.change).toBe(done?.change);
  });

  it("never shows a waiting card whose numbers are out of date", async () => {
    const waiting = world.ask(price("p06", 19_900));
    world.store.db.exec("UPDATE products SET stock = 1 WHERE id = 'p06'");
    const view = loadView(world.store);
    expect(view.waiting).toEqual([]);
    expect(view.recent[0]).toMatchObject({ actionId: waiting.id, status: "changed" });
    const { message } = await answer(await approve(post({ approvalId: approvalId(waiting) })));
    expect(message).toMatch(/^No change/);
  });

  it("moves a request that ran out of time to recent activity", () => {
    world.ask(price("p06", 19_900));
    world.time.now += 14 * MINUTE;
    expect(loadView(world.store).waiting[0]?.minutesLeft).toBe(1);
    world.time.now += MINUTE;
    expect(loadView(world.store)).toMatchObject({ waiting: [], recent: [{ status: "expired" }] });
  });

  it("says why a request was blocked, and keeps its full card", () => {
    world.ask(sale(["p15"], 9000));
    const [blocked] = loadView(world.store).recent;
    expect(blocked).toMatchObject({ status: "blocked", undoButton: null });
    expect(blocked?.why.length).toBeGreaterThan(0);
    expect(blocked?.words?.safer).not.toBeNull();
  });

  it("can show a blocked request with a negative amount or an unknown product", () => {
    world.ask(refund("o1", -500));
    world.ask(price("p999", 100));
    world.ask(sale(["p999"], 1000));
    const { recent } = loadView(world.store);
    expect(recent.map((r) => r.change)).toEqual([
      "take 10% off p999 for 7 days",
      "change the price of p999 to $1.00",
      "refund -$5.00 on order o1",
    ]);
    for (const row of recent) {
      expect(row.words).toBeNull();
      expect(row.why.length).toBeGreaterThan(0);
    }
  });

  it("offers no undo for a refund", () => {
    world.ask(refund("o2", 2900));
    expect(loadView(world.store).recent[0]).toMatchObject({ status: "done", undoButton: null });
  });
});

describe("junk requests cannot hide a change", () => {
  const junk = (count: number) => { for (let i = 0; i < count; i++) world.ask(refund("o1", 0)); };

  it("keeps the undo button when 30 newer requests push a change off the list", async () => {
    const cut = world.ask(price("p01", 5600));
    junk(29);
    expect(loadView(world.store)).toMatchObject({ earlier: [] });
    junk(1);
    const view = loadView(world.store);
    expect(view.recent.map((r) => r.actionId)).not.toContain(cut.id);
    expect(view.earlier).toMatchObject([{ actionId: cut.id, undoButton: "Undo: restore old price" }]);

    const undone = await answer(await undo(post({ actionId: cut.id })));
    expect(undone.message).toMatch(/^Undone/);
    expect(undone.view.earlier).toEqual([]);
  });

  it("keeps a refund in sight for a day, and an undoable change for as long as it lasts", () => {
    const paid = world.ask(refund("o2", 500));
    const sold = world.ask(sale(["p15"], 1000));
    junk(30);
    expect(loadView(world.store).earlier.map((r) => r.actionId)).toEqual([sold.id, paid.id]);
    world.time.now += 24 * 60 * MINUTE;
    expect(loadView(world.store).earlier.map((r) => r.actionId)).toEqual([sold.id]);
  });
});
