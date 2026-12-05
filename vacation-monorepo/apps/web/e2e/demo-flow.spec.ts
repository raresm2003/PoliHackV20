import { expect, test, type Page } from "@playwright/test";

/** "€1,270" → 1270 */
const euros = (text: string | null) => Number((text ?? "").replace(/[^\d.-]/g, ""));

/**
 * Act 1 setup. "Sunny coast & food" is the Lisbon demo preset: a 21-day
 * window (May 10–30) for 2 adults on a €1,400 target.
 */
async function planLisbonTrip(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: /Sunny coast & food/ }).click();
  await expect(page.getByText("Within May 10 – May 30")).toBeVisible();
  await expect(page.locator("header[aria-label='Trip summary']")).toBeVisible({ timeout: 10_000 });
}

test("3-act demo: plan, instant swap, locked-slot re-roll", async ({ page }) => {
  // ---- Act 1: one click from a loose intent to a full trip ----
  await planLisbonTrip(page);

  const summary = page.locator("header[aria-label='Trip summary']");
  await expect(summary.getByRole("heading", { level: 1 })).toContainText("LIS · May 11–15");
  await expect(summary).toContainText("4 nights");
  await expect(summary.getByText("Sandbox Data")).toBeVisible();
  await expect(page.locator("[data-testid^='slot-card-']")).toHaveCount(3);

  const total = page.getByTestId("grand-total");
  await expect(total).toHaveText("€1,270");

  // ---- Act 2: 0-LLM swap to the stay's Value pick ----
  const stay = page.getByTestId("slot-card-stay");
  const flight = page.getByTestId("slot-card-flight");
  const before = euros(await total.textContent());

  await stay.getByRole("button", { name: /Compare 3 alternatives/ }).click();
  const valuePick = stay.getByRole("listitem").filter({ hasText: "Value Pick" });
  await expect(valuePick.getByLabel("Price change -€160")).toBeVisible();
  await valuePick.getByRole("button", { name: /^Swap stay to / }).click();

  // "Immediately": the total is updated in the same render, no search step.
  await expect(total).toHaveText("€1,110", { timeout: 1_000 });
  expect(before - euros(await total.textContent())).toBe(160);
  await expect(stay.getByText(/Instant swap \(\d+ms · no LLM\)/)).toBeVisible();

  // ---- Act 3: pin the flight, then ask the copilot for a quieter stay ----
  await flight.getByRole("button", { name: "Lock Flight" }).click();
  await expect(flight).toHaveAttribute("data-locked", "true");

  await flight.getByRole("button", { name: /Compare 3 alternatives/ }).click();
  const flightSwaps = flight.getByRole("button", { name: /^Swap flight to / });
  await expect(flightSwaps).toHaveCount(3);
  for (const button of await flightSwaps.all()) {
    await expect(button).toBeDisabled();
  }

  const flightTitle = await flight.locator("[data-slot=card-title]").textContent();
  const flightRoute = await flight.getByText(/^OTP → LIS · /).textContent();
  const stayTitle = await stay.locator("[data-slot=card-title]").textContent();
  expect(flightTitle).toBe("Duffel Airways · Direct");
  expect(flightRoute).toContain("May 11–15");

  const rail = page.getByRole("complementary", { name: "Trip Copilot" });
  await expect(rail.getByText("Pinned: Flight · will stay untouched")).toBeVisible();
  const input = rail.getByRole("textbox", { name: "Message the trip copilot" });
  await input.fill("Keep flight, find quieter stay");
  await input.press("Enter");

  await expect(rail.getByText("Preserving locked Duffel Airways flight...")).toBeVisible();
  await expect(rail.getByText(/exactly as pinned/)).toBeVisible({ timeout: 10_000 });

  // The stay moved; the pinned flight (airline and dates) did not.
  await expect(stay.locator("[data-slot=card-title]")).not.toHaveText(stayTitle ?? "");
  await expect(flight.locator("[data-slot=card-title]")).toHaveText(flightTitle ?? "");
  await expect(flight.getByText(/^OTP → LIS · /)).toHaveText(flightRoute ?? "");
  await expect(flight).toHaveAttribute("data-locked", "true");
});

test.describe("projector viewport", () => {
  test.use({ viewport: { width: 1280, height: 720 } });

  test("1280x720 has no horizontal page overflow", async ({ page }) => {
    await planLisbonTrip(page);
    // Copilot rail is docked (open) at this width; the canvas must share the row.
    await expect(page.getByRole("complementary", { name: "Trip Copilot" })).toBeVisible();

    const overflow = await page.evaluate(() => ({
      document: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      body: document.body.scrollWidth - document.body.clientWidth,
    }));
    expect(overflow).toEqual({ document: 0, body: 0 });
  });
});
