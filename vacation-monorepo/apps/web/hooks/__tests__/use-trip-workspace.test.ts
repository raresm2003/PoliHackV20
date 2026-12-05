import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TripWorkspaceStateSchema, type TripWorkspaceState } from "@vacation/contracts";
import mockTripResyncJson from "@vacation/contracts/fixtures/mock-trip-resync.json";
import { useTripWorkspace } from "@/hooks/use-trip-workspace";
import { DEMO_PRESETS } from "@/lib/intent-draft";

const RESYNC_FIXTURE = TripWorkspaceStateSchema.parse(mockTripResyncJson);
const LISBON = DEMO_PRESETS.find((preset) => preset.id === "lisbon-food")!.intent;

/** Mounts the hook and runs the mock search (3 steps × 500ms) to completion. */
async function plannedTrip() {
  const hook = renderHook(() => useTripWorkspace());
  await act(async () => {
    const search = hook.result.current.submitIntent(LISBON);
    await vi.advanceTimersByTimeAsync(2000);
    await search;
  });
  expect(hook.result.current.workspace).not.toBeNull();
  return hook;
}

const workspaceOf = (hook: Awaited<ReturnType<typeof plannedTrip>>): TripWorkspaceState => {
  const { workspace } = hook.result.current;
  if (!workspace) throw new Error("no workspace");
  return workspace;
};

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("useTripWorkspace (mock mode)", () => {
  it("swaps a Value pick stay in place and re-prices the whole slot", async () => {
    const hook = await plannedTrip();
    const before = workspaceOf(hook);
    const stay = before.slots.accommodation;
    const index = stay.alternatives.findIndex((alt) => alt.tradeoffArchetype === "value");
    const valueAlt = stay.alternatives[index]!;
    expect(valueAlt.priceDelta).toBe(-160);

    await act(async () => {
      await hook.result.current.swapSlot("accommodation", valueAlt.id);
    });
    const after = workspaceOf(hook);
    const nextStay = after.slots.accommodation;

    // The picked alternative becomes the selection, and the previous pick
    // takes its exact place in the list; the rest keep their positions.
    expect(nextStay.selected.id).toBe(valueAlt.id);
    expect(nextStay.alternatives.map((alt) => alt.id)).toEqual(
      stay.alternatives.map((alt, i) => (i === index ? stay.selected.id : alt.id))
    );

    // The total moves by exactly the advertised delta.
    expect(after.pricing.grandTotal).toBe(before.pricing.grandTotal + valueAlt.priceDelta);
    expect(after.pricing.stayTotal).toBe(before.pricing.stayTotal + valueAlt.priceDelta);

    // Every alternative's delta is now relative to the new selection.
    for (const alt of nextStay.alternatives) {
      expect(alt.priceDelta).toBe(alt.totalPrice - nextStay.selected.totalPrice);
    }
    const unchangedIds = stay.alternatives.filter((_, i) => i !== index).map((alt) => alt.id);
    for (const id of unchangedIds) {
      const was = stay.alternatives.find((alt) => alt.id === id)!.priceDelta;
      const now = nextStay.alternatives.find((alt) => alt.id === id)!.priceDelta;
      expect(now).toBe(was + 160);
    }
    expect(nextStay.alternatives[index]!.priceDelta).toBe(160);

    // Instant path: no resync, and the card gets its 0-LLM badge.
    expect(hook.result.current.resyncingSlots).toEqual([]);
    expect(hook.result.current.swapFeedback).toMatchObject({ slot: "accommodation" });
    expect(hook.result.current.swapFeedback?.label).toMatch(/^Instant swap \(\d+ms · no LLM\)$/);
  });

  it("re-syncs stay and activities when a Wildcard flight shifts the dates", async () => {
    const hook = await plannedTrip();
    const before = workspaceOf(hook);
    const shifted = before.slots.flight.alternatives.find(
      (alt) => alt.tradeoffArchetype === "wildcard" && alt.departureDate !== before.selectedDates.start
    )!;
    expect(shifted.id).toBe(RESYNC_FIXTURE.slots.flight.selected.id);

    let swap!: Promise<void>;
    await act(async () => {
      swap = hook.result.current.swapSlot("flight", shifted.id);
    });

    // Immediately: the new flight is selected and pinned, the rest re-syncs.
    const during = workspaceOf(hook);
    expect(during.slots.flight.selected.id).toBe(shifted.id);
    expect(during.slots.flight.locked).toBe(true);
    expect(hook.result.current.resyncingSlots).toEqual(["accommodation", "activities"]);
    expect(hook.result.current.resyncNotice).toMatch(/Re-syncing/);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(900);
      await swap;
    });

    // Then: mock-trip-resync.json is loaded, flight still locked.
    const after = workspaceOf(hook);
    expect(hook.result.current.resyncingSlots).toEqual([]);
    expect(after.selectedDates).toEqual(RESYNC_FIXTURE.selectedDates);
    expect(after.slots.flight.selected.id).toBe(RESYNC_FIXTURE.slots.flight.selected.id);
    expect(after.slots.flight.locked).toBe(true);
    expect(after.slots.accommodation.selected).toEqual(RESYNC_FIXTURE.slots.accommodation.selected);
    expect(after.slots.activities.selected).toEqual(RESYNC_FIXTURE.slots.activities.selected);
    expect(after.pricing.grandTotal).toBe(RESYNC_FIXTURE.pricing.grandTotal);
    expect(after.intent).toEqual(before.intent);
  });

  it("blocks flight swaps while the flight is locked", async () => {
    const hook = await plannedTrip();
    const original = workspaceOf(hook).slots.flight.selected.id;
    const cheaper = workspaceOf(hook).slots.flight.alternatives.find((alt) => alt.tradeoffArchetype === "value")!;

    act(() => hook.result.current.toggleLock("flight"));
    expect(workspaceOf(hook).slots.flight.locked).toBe(true);

    const lockedSnapshot = workspaceOf(hook);
    await act(async () => {
      await hook.result.current.swapSlot("flight", cheaper.id);
    });
    expect(workspaceOf(hook)).toBe(lockedSnapshot);
    expect(workspaceOf(hook).slots.flight.selected.id).toBe(original);

    act(() => hook.result.current.toggleLock("flight"));
    expect(workspaceOf(hook).slots.flight.locked).toBe(false);

    await act(async () => {
      await hook.result.current.swapSlot("flight", cheaper.id);
    });
    expect(workspaceOf(hook).slots.flight.selected.id).toBe(cheaper.id);
  });
});
