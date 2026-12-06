import { describe, expect, it } from "vitest";
import { isCheckoutReady, keepLockedActivities, MAX_ACTIVITIES, type ActivityOption } from "../index.js";

const activity = (id: string, locked?: boolean): ActivityOption => ({
  id,
  provider: "mock",
  name: `Activity ${id}`,
  category: "museum",
  neighborhood: "Centre",
  durationHours: 2,
  estimatedPrice: 10,
  currency: "EUR",
  weatherFriendly: "both",
  description: "A place.",
  ...(locked === undefined ? {} : { locked }),
});

describe("keepLockedActivities", () => {
  it("keeps locked activities first and drops their duplicates from the new list", () => {
    const current = [activity("a", true), activity("b"), activity("c", true)];
    const next = [activity("c"), activity("x"), activity("y")];
    expect(keepLockedActivities(current, next).map((item) => item.id)).toEqual(["a", "c", "x", "y"]);
  });

  it("caps the list at MAX_ACTIVITIES", () => {
    const next = Array.from({ length: MAX_ACTIVITIES + 3 }, (_, i) => activity(`n${i}`));
    expect(keepLockedActivities([activity("a", true)], next)).toHaveLength(MAX_ACTIVITIES);
  });
});

describe("isCheckoutReady", () => {
  it("needs the flight and stay locked, not the activities", () => {
    const slots = (flight: boolean, accommodation: boolean) =>
      ({ slots: { flight: { locked: flight }, accommodation: { locked: accommodation }, activities: { locked: false } } }) as never;
    expect(isCheckoutReady(slots(true, true))).toBe(true);
    expect(isCheckoutReady(slots(true, false))).toBe(false);
    expect(isCheckoutReady(slots(false, true))).toBe(false);
  });
});
