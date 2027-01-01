/** Reads the expected figures from SPEC.md, so none can be copied wrongly. */
import { readFileSync } from "node:fs";
import { join } from "node:path";

const plan = readFileSync(join(import.meta.dirname, "../SPEC.md"), "utf8");

/** Every table row whose first cell matches, as trimmed cells. */
export function planRows(firstCell: RegExp): string[][] {
  return plan
    .split("\n")
    .filter((line) => line.startsWith("|"))
    .map((line) => line.split("|").slice(1, -1).map((cell) => cell.trim()))
    .filter(([first]) => first !== undefined && firstCell.test(first));
}

/** "-$11,464.90" becomes -1146490. */
export function cents(text: string | undefined): number {
  const match = /^([+-]?)\$([\d,]+)\.(\d\d)$/.exec(text ?? "");
  if (!match) throw new Error(`Not an amount: ${text ?? "nothing"}`);
  const amount = Number(`${(match[2] ?? "").replaceAll(",", "")}${match[3] ?? ""}`);
  return match[1] === "-" ? -amount : amount;
}
