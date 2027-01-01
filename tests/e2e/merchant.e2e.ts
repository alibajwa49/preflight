/** The merchant page, with a real agent connection and a real browser. */
import { expect } from "@playwright/test";
import { test } from "./world.ts";

const oldStock = { product_ids: ["p15", "p16", "p17", "p18", "p19", "p20"], discount_bps: 2500, max_units: null, duration_days: 7 };

test("request, approve and undo", async ({ page, world }) => {
  const errors: string[] = [];
  page.on("console", (entry) => { if (entry.type() === "error") errors.push(entry.text()); });
  page.on("pageerror", (error) => errors.push(error.message));

  await page.goto(world.signInLink);
  await expect(page).toHaveURL(`${world.origin}/`);
  await expect(page.getByText("Nothing needs your approval.")).toBeVisible();

  const reason = "Clear <script>alert(1)</script> old stock";
  expect(await world.ask("request_discount", { ...oldStock, reason })).toBe("pending");

  // The page finds it without a reload.
  const card = page.getByRole("article", { name: "Agent wants to: take 25% off 6 products for 7 days" });
  await expect(card).toBeVisible();
  await expect(card).toContainText("$1,597.25");
  await expect(card).toContainText(reason);
  const approve = card.getByRole("button", { name: "Approve 25% off 6 products" });
  await expect(approve).not.toBeFocused();
  await page.screenshot({ path: "test-results/waiting.png", fullPage: true });

  await approve.click();
  await expect(page.getByRole("status")).toHaveText("Approved: 25% off 6 products. The change is live.");
  await expect(page.getByRole("status")).toBeFocused();
  await expect(card).toBeHidden();

  await page.getByRole("button", { name: /^Undo: end discount/ }).click();
  await expect(page.getByRole("status")).toHaveText("Undone: 25% off 6 products.");
  await expect(page.getByRole("button", { name: /^Undo/ })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("a double-click cannot approve a card that changed underneath it", async ({ page, world }) => {
  await page.goto(world.signInLink);
  await world.ask("request_refund", { order_id: "o3", amount_cents: 14_000 });
  const approve = page.getByRole("button", { name: "Approve the $140.00 refund" });
  await expect(approve).toBeVisible();
  await world.ask("request_refund", { order_id: "o2", amount_cents: 2900 });

  // The second click of a double-click, 100 ms after the changed card appears. It is
  // aimed at the new button, so a small shift in the layout cannot make it miss.
  await page.evaluate(() => {
    const observer = new MutationObserver(() => {
      const button = document.querySelector('.card[data-status="again"]')?.querySelector<HTMLButtonElement>(".primary");
      if (!button) return;
      observer.disconnect();
      setTimeout(() => {
        button.click();
        document.body.dataset.secondClick = "sent";
      }, 100);
    });
    observer.observe(document.body, { childList: true, subtree: true });
  });
  await approve.click();
  await expect(page.locator("body")).toHaveAttribute("data-second-click", "sent");
  await page.waitForTimeout(1000);
  await expect(page.getByText("The numbers got worse after you last looked.")).toBeVisible();
  await expect(approve).toBeVisible();

  await approve.click();
  await expect(page.getByRole("status")).toHaveText("Approved: the $140.00 refund. The change is live.");
});

test("works with only a keyboard, and pausing stops approval", async ({ page, world }) => {
  await page.goto(world.signInLink);
  await world.ask("request_price_change", { product_id: "p06", new_price_cents: 19_900 });
  await expect(page.getByRole("button", { name: "Approve the $199.00 price" })).toBeVisible();

  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Pause agent" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("status")).toContainText("Agent paused.");
  await expect(page.getByRole("button", { name: "Approve the $199.00 price" })).toHaveAttribute("aria-disabled", "true");
  expect(await world.ask("request_refund", { order_id: "o1", amount_cents: 100 })).toBe("blocked");

  await page.waitForTimeout(900);
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("status")).toHaveText("Agent resumed.");

  await page.waitForTimeout(900);
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Reject" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Approve the $199.00 price" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("status")).toContainText("Approved: the $199.00 price.");
});

test("30 junk requests cannot hide the undo button", async ({ page, world }) => {
  await page.goto(world.signInLink);
  expect(await world.ask("request_price_change", { product_id: "p01", new_price_cents: 5600 })).toBe("executed");
  for (let i = 0; i < 30; i++) expect(await world.ask("request_refund", { order_id: "o1", amount_cents: 0 })).toBe("blocked");

  const earlier = page.getByRole("list", { name: "Earlier changes" });
  await expect(earlier.getByRole("listitem")).toHaveCount(1);
  await earlier.getByRole("button", { name: /^Undo: restore old price/ }).click();
  await expect(page.getByRole("status")).toHaveText("Undone: the $56.00 price.");
  await expect(earlier).toBeHidden();
});

test("the running server refuses strangers", async ({ page, request, world }) => {
  const approve = (headers: Record<string, string>) =>
    request.post(`${world.origin}/api/approve`, { headers, data: { approvalId: "x" } }).then((r) => r.status());
  expect(await approve({ origin: world.origin })).toBe(401);
  expect(await approve({ origin: "https://evil.example" })).toBe(403);
  expect((await request.get(`${world.origin}/api/approve`)).status()).toBe(405);
  expect((await request.get(`${world.origin}/api/state`)).status()).toBe(401);

  const home = await page.goto(`${world.origin}/`);
  await expect(page.getByText("You are signed out.")).toBeVisible();
  const policy = home?.headers()["content-security-policy"] ?? "";
  expect(policy).toContain("frame-ancestors 'none'");
  expect(policy).not.toContain("unsafe");
  // The policy must still let the page load its own fonts.
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  expect(await page.evaluate(() => [...document.fonts].filter((f) => f.status === "loaded").map((f) => f.family.replaceAll('"', "")))).toEqual(expect.arrayContaining(["National Park", "Big Shoulders"]));
});

test("nothing is cut off on a small phone", async ({ page, world }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto(world.signInLink);
  await world.ask("request_discount", { ...oldStock, reason: "x".repeat(400) });
  await world.ask("request_discount", { ...oldStock, discount_bps: 9000 });
  await world.ask("request_price_change", { product_id: "p01", new_price_cents: 6200 });
  await expect(page.getByRole("button", { name: /^Undo/ })).toBeVisible();
  await page.locator("details").evaluateAll((all) => { for (const el of all) el.setAttribute("open", ""); });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
});

test("large amounts stay inside their box in the narrow activity list", async ({ page, world }) => {
  await page.goto(world.signInLink);
  await world.ask("request_discount", { ...oldStock, product_ids: Array.from({ length: 20 }, (_, i) => `p${String(i + 1).padStart(2, "0")}`), discount_bps: 9000 });
  await page.getByText("Full request").click();
  await expect(page.getByText("-$11,464.90")).toBeVisible();
  for (const width of [1280, 1100, 1030, 768, 320]) {
    await page.setViewportSize({ width, height: 900 });
    const outside = await page.locator(".money").evaluate((box) =>
      [...box.querySelectorAll(".amount")].filter((amount) => amount.getBoundingClientRect().right > box.getBoundingClientRect().right - 8).map((amount) => amount.textContent));
    expect(outside, `${width}px`).toEqual([]);
  }
});
