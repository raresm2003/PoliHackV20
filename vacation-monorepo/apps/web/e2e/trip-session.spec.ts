import { expect, test } from "@playwright/test";

test("saves trips across refreshes and gates new searches until mock payment", async ({ page }) => {
  const externalRequests: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname.startsWith("/api/") || !["localhost", "127.0.0.1"].includes(url.hostname)) {
      externalRequests.push(request.url());
    }
  });
  await page.goto("/");
  const preset = page.getByRole("button", { name: /Sunny coast & food/ });
  const summary = page.locator("header[aria-label='Trip summary']");
  const paywall = page.getByRole("dialog", { name: "Unlock more trip searches" });
  const history = page.getByRole("dialog", { name: "Trip history" });
  const openHistory = () => page.getByRole("button", { name: "Trip history" }).click();

  await expect(page.getByText("5 free searches left")).toBeVisible();
  for (let remaining = 4; remaining >= 0; remaining--) {
    await preset.click();
    await expect(page.getByText(`${remaining} free ${remaining === 1 ? "search" : "searches"} left`)).toBeVisible();
  }
  await expect(summary).toBeVisible();
  await page.getByRole("button", { name: "Find Best Trip" }).click();
  await expect(paywall.getByText(/€4.99 service fee/)).toBeVisible();
  await expect(paywall.getByText(/No actual payment is processed/)).toBeVisible();
  await expect(page.getByText("Planning your trip")).toHaveCount(0);
  await paywall.getByRole("button", { name: "Cancel" }).click();
  await expect(summary).toBeVisible();

  await openHistory();
  await expect(history.getByRole("button", { name: /^LIS/ })).toHaveCount(5);
  await history.getByRole("button", { name: /^LIS/ }).last().click();
  await expect(summary).toBeVisible();
  await expect(page.getByText("0 free searches left")).toBeVisible();
  expect(externalRequests).toEqual([]);

  await preset.click();
  await paywall.getByRole("button", { name: /Simulate payment/ }).click();
  await expect(page.getByText("Unlimited searches")).toBeVisible();
  await preset.click();
  await expect(page.getByText("Planning your trip")).toBeVisible();
  await expect(summary).toBeVisible();

  await page.reload();
  await expect(page.getByText("5 free searches left")).toBeVisible();
  await openHistory();
  await expect(history.getByRole("button", { name: /^LIS/ })).toHaveCount(6);
  await history.getByRole("button", { name: /^Delete LIS/ }).first().click();
  await expect(history.getByRole("button", { name: /^LIS/ })).toHaveCount(5);
  await history.getByRole("button", { name: /^LIS/ }).first().click();
  await expect(summary).toBeVisible();
  await expect(page.getByText("5 free searches left")).toBeVisible();
  expect(externalRequests).toEqual([]);
});
