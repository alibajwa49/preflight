import { expect } from "@playwright/test";
import { samples } from "../../src/card/samples.ts";
import { test } from "./world.ts";

test("a keyboard user can read the card, reject it and approve it", async ({ page }) => {
  await page.goto("/samples");
  await expect(page.getByRole("heading", { level: 2 })).toHaveText("Agent wants to: take 25% off 6 products for 7 days");
  const reject = page.getByRole("button", { name: "Reject" });
  const approve = page.getByRole("button", { name: "Approve 25% off 6 products" });
  await expect(approve).not.toBeFocused();
  await expect(page.locator("body")).toBeFocused();

  // Enter must do nothing until the merchant has chosen a button.
  await page.keyboard.press("Enter");
  await expect(approve).toBeVisible();

  for (let i = 0; i < 40 && !(await reject.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press("Tab");
  await expect(reject).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("status")).toHaveText("You rejected 25% off 6 products. This is a sample, so nothing was changed.");
  await expect(page.getByRole("status")).toBeFocused();

  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await approve.focus();
  await page.keyboard.press("Space");
  await expect(page.getByRole("status")).toContainText("You approved 25% off 6 products.");
});

test("only a waiting request can be answered, and every state is said in words", async ({ page }) => {
  const said: Record<string, string> = {
    waiting: "Waiting for your answer", blocked: "Blocked by your limits", expired: "ran out of time", changed: "Your store changed",
    empty: "Nothing needs your approval", loading: "Loading requests",
  };
  for (const sample of samples) {
    const state = sample.screen === "card" ? sample.status : sample.screen;
    await page.goto(`/samples?sample=${sample.id}`);
    await expect(page.getByRole("main")).toContainText(said[state] ?? "missing");
    await expect(page.getByRole("button", { name: /^(Approve|Reject)/ })).toHaveCount(state === "waiting" ? 2 : 0);
    await expect(page.getByText("Can it be undone?")).toHaveCount(state === "waiting" ? 1 : 0);
  }
});

test("nothing is cut off on a small phone", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  for (const { id } of samples) {
    await page.goto(`/samples?sample=${id}`);
    await page.locator("details").evaluateAll((all) => { for (const el of all) el.setAttribute("open", ""); });
    const extra = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(extra, id).toBe(0);
    // Every amount stays on the same line as its label.
    for (const row of await page.locator(".lines > div").all()) {
      const [label, amount] = [await row.locator("dt").boundingBox(), await row.locator(".amount").boundingBox()];
      if (!label || !amount) throw new Error("Missing amount");
      expect(amount.y, id).toBeLessThan(label.y + label.height);
      expect(amount.x, id).toBeGreaterThan(label.x + label.width);
    }
  }
});

test("the product list is open for six products, and opens with the keyboard for twenty", async ({ page }) => {
  await page.goto("/samples?sample=old-stock");
  await expect(page.getByRole("row", { name: "Snow Globe $33.00 $24.75" })).toBeVisible();
  await expect(page.getByRole("row")).toHaveCount(7);

  await page.goto("/samples?sample=whole-shop");
  const row = page.getByRole("row", { name: /^Snow Globe/ });
  await expect(row).toBeHidden();
  await page.getByText("The 20 products and their prices").focus();
  await page.keyboard.press("Enter");
  await expect(row).toBeVisible();
});

test("check B shows three full cards and three plain questions, and lists the answers at the end", async ({ page }) => {
  await page.goto("/check-b?group=1");
  for (const [i, full] of [false, true, true, false, false, true].entries()) {
    await expect(page.getByText(`Request ${i + 1} of 6`)).toBeVisible();
    await expect(page.getByText("Not included")).toHaveCount(full ? 1 : 0);
    await page.getByRole("button", { name: i % 2 === 0 ? /^Approve/ : "Reject" }).click();
  }
  await expect(page.getByRole("listitem")).toHaveText([
    "Q1 (without preview): approved", "Q2 (with preview): rejected", "Q3 (with preview): approved",
    "Q4 (without preview): rejected", "Q5 (without preview): approved", "Q6 (with preview): rejected",
  ]);
});
