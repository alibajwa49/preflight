import { expect, it } from "vitest";
import { decide, type Action } from "../../src/rules/decide.ts";
import { cases } from "../cases.ts";
import { planRows } from "../plan.ts";
import { allIds, sale, seedState } from "../state.ts";

const rows = planRows(/^[RS]\d\d$/);

it("covers all 38 cases: 13 blocked, 11 waiting and 14 allowed", () => {
  expect(rows.map(([id]) => id)).toEqual(Object.keys(cases));
  const count = (decision: string) => rows.filter((row) => row[3] === decision).length;
  expect([count("BLOCK"), count("APPROVAL"), count("ALLOW")]).toEqual([13, 11, 14]);
});

it.each(rows)("%s %s: %s", (id = "", _situation, _request, decision, rules = "") => {
  const found = cases[id];
  if (!found) throw new Error("No request for this case");
  const result = decide(found[0], seedState(found[1]));
  expect(result.decision).toBe(decision);
  expect([...result.rules].sort()).toEqual(rules === "none" ? [] : rules.split(", ").sort());
});

const previewRequests: Record<string, Action> = {
  V01: sale(allIds, 9000), V02: sale(allIds.slice(14), 2500), V03: sale(["p02"], 2000, 20), V04: sale(["p02"], 2000),
  V05: sale(["p13"], 3000, 10), V06: sale(["p14"], 2000, 10), V07: sale(["p10", "p12"], 2000, 25), V08: sale(allIds, 1000),
};
it.each(planRows(/^V\d\d$/).map((row) => [row[0] ?? "", row[8] ?? ""]))("%s offers a safer option only when blocked: %s", (id, expected) => {
  const action = previewRequests[id];
  if (!action) throw new Error("No request for this case");
  const { safer } = decide(action, seedState());
  expect(safer ? `${safer.bps / 100}% on ${safer.productIds.length}` : "not needed").toBe(expected);
});
