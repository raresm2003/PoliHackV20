import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  TripWorkspaceStateSchema,
  recalculateWorkspacePricing,
  type TripWorkspaceState,
} from "../index.js";

function readFixture(name: string): unknown {
  const url = new URL(`../../fixtures/${name}`, import.meta.url);
  return JSON.parse(readFileSync(url, "utf8"));
}

function loadFixture(name: string): TripWorkspaceState {
  return TripWorkspaceStateSchema.parse(readFixture(name));
}

function nightsBetween(start: string, end: string): number {
  return (Date.parse(end) - Date.parse(start)) / 86_400_000;
}

describe.each(["mock-trip.json", "mock-trip-resync.json"])("%s", (name) => {
  it("parses without Zod stripping, defaulting or transforming anything", () => {
    expect(loadFixture(name)).toEqual(readFixture(name));
  });

  it("matches recalculateWorkspacePricing() for all totals and price deltas", () => {
    const state = loadFixture(name);
    expect(recalculateWorkspacePricing(state)).toEqual(state);
  });

  it("keeps dates and nightly prices consistent across slots", () => {
    const { intent, selectedDates, slots } = loadFixture(name);
    const flight = slots.flight.selected;

    expect(flight.departureDate).toBe(selectedDates.start);
    expect(flight.returnDate).toBe(selectedDates.end);
    expect(nightsBetween(selectedDates.start, selectedDates.end)).toBe(4);
    expect(selectedDates.start >= intent.period.startDate!).toBe(true);
    expect(selectedDates.end <= intent.period.endDate!).toBe(true);

    const stays = [
      slots.accommodation.selected,
      ...slots.accommodation.alternatives,
    ];
    for (const stay of stays) {
      expect(stay.checkIn).toBe(selectedDates.start);
      expect(stay.checkOut).toBe(selectedDates.end);
      expect(stay.totalPrice).toBe(
        stay.nightlyPrice * nightsBetween(stay.checkIn, stay.checkOut)
      );
    }
  });

  it("lists 8 activities and one alternative per archetype for flight and stay", () => {
    const { slots } = loadFixture(name);
    expect(slots.activities.items).toHaveLength(8);
    for (const slot of [slots.flight, slots.accommodation]) {
      expect(slot.alternatives.map((alt) => alt.tradeoffArchetype)).toEqual([
        "value",
        "comfort",
        "wildcard",
      ]);
    }
  });
});

describe("flight alternative #3 re-sync", () => {
  it("selects and locks the shifted flight and moves the stay to match", () => {
    const before = loadFixture("mock-trip.json");
    const after = loadFixture("mock-trip-resync.json");
    const picked = before.slots.flight.alternatives[2]!;

    // The selected option drops the alternative-only metadata.
    const { tradeoffArchetype, tradeoffLabel, priceDelta, ...option } = picked;
    expect(after.slots.flight.selected).toEqual(option);
    expect(after.slots.flight.locked).toBe(true);
    expect(after.selectedDates).toEqual({
      start: picked.departureDate,
      end: picked.returnDate,
    });
    expect(after.selectedDates).not.toEqual(before.selectedDates);
    expect(after.slots.accommodation.selected.id).toBe(
      before.slots.accommodation.selected.id
    );
    expect(after.pricing.grandTotal - before.pricing.grandTotal).toBe(
      priceDelta
    );
  });
});
