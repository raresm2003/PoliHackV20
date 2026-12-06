import {
  TripWorkspaceStateSchema,
  recalculateWorkspacePricing,
  type StayOption,
  type TripWorkspaceState,
} from "@vacation/contracts";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockGenerateStructured } = vi.hoisted(() => ({
  mockGenerateStructured: vi.fn(),
}));

vi.mock("../../llm/client.js", () => ({
  generateStructured: mockGenerateStructured,
}));

import { createOrchestratorApp } from "../../index.js";
import { createSessionStore } from "../../store/sessions.js";
import {
  SwapError,
  executeInstantSwap,
  resyncForShiftedDates,
  type ResyncToolProvider,
} from "../swapEngine.js";

function createSampleWorkspace(): TripWorkspaceState {
  const base: TripWorkspaceState = {
    tripId: "trip_swap_test",
    intent: {
      location: {
        mode: "flexible",
        queries: ["Lisbon"],
        originIata: "OTP",
        maxFlightHours: 6,
      },
      period: {
        mode: "window",
        startDate: "2027-05-10",
        endDate: "2027-05-30",
        tripLengthDays: { min: 3, max: 5 },
        preferWeekends: false,
      },
      party: { adults: 2 },
      budget: {
        currency: "EUR",
        target: 1400,
        hardMax: 1650,
        priority: "balanced",
      },
      activities: {
        tags: ["coast", "food"],
      },
    },
    selectedDates: {
      start: "2027-05-11",
      end: "2027-05-15",
    },
    windowRationale: "May 11-15 pairs low fares with sunny weather.",
    weatherSummary: {
      avgTempC: 22,
      rainChancePct: 8,
      summary: "Sunny and 22°C.",
    },
    slots: {
      flight: {
        selected: {
          id: "flt_direct_0511",
          provider: "duffel_sandbox",
          airlineName: "Duffel Airways",
          airlineCode: "ZZ",
          originIata: "OTP",
          destinationIata: "LIS",
          departureDate: "2027-05-11",
          returnDate: "2027-05-15",
          outboundDepartureTime: "2027-05-11T12:40:00+03:00",
          outboundArrivalTime: "2027-05-11T15:05:00+01:00",
          returnDepartureTime: "2027-05-15T16:10:00+01:00",
          returnArrivalTime: "2027-05-15T22:20:00+03:00",
          stops: 0,
          durationMinutes: 265,
          totalPrice: 420,
          currency: "EUR",
        },
        alternatives: [
          {
            id: "flt_onestop_0511",
            provider: "duffel_sandbox",
            airlineName: "Duffel Airways",
            airlineCode: "ZZ",
            originIata: "OTP",
            destinationIata: "LIS",
            departureDate: "2027-05-11",
            returnDate: "2027-05-15",
            outboundDepartureTime: "2027-05-11T06:15:00+03:00",
            outboundArrivalTime: "2027-05-11T12:45:00+01:00",
            returnDepartureTime: "2027-05-15T13:30:00+01:00",
            returnArrivalTime: "2027-05-15T23:55:00+03:00",
            stops: 1,
            durationMinutes: 510,
            totalPrice: 290,
            currency: "EUR",
            tradeoffArchetype: "value",
            tradeoffLabel: "-€130 · 1 stop, same dates",
            priceDelta: -130,
          },
          {
            id: "flt_direct_0516",
            provider: "duffel_sandbox",
            airlineName: "Duffel Airways",
            airlineCode: "ZZ",
            originIata: "OTP",
            destinationIata: "LIS",
            departureDate: "2027-05-16",
            returnDate: "2027-05-20",
            outboundDepartureTime: "2027-05-16T12:40:00+03:00",
            outboundArrivalTime: "2027-05-16T15:05:00+01:00",
            returnDepartureTime: "2027-05-20T16:10:00+01:00",
            returnArrivalTime: "2027-05-20T22:20:00+03:00",
            stops: 0,
            durationMinutes: 265,
            totalPrice: 360,
            currency: "EUR",
            tradeoffArchetype: "wildcard",
            tradeoffLabel: "-€60 · Shifted May 16-20",
            priceDelta: -60,
          },
        ],
        locked: false,
      },
      accommodation: {
        selected: {
          id: "stay_chiado_boutique",
          provider: "liteapi_sandbox",
          name: "Casa do Chiado",
          neighborhood: "Chiado",
          rating: 9.1,
          reviewCount: 1284,
          checkIn: "2027-05-11",
          checkOut: "2027-05-15",
          nightlyPrice: 160,
          totalPrice: 640,
          currency: "EUR",
          amenities: ["Free Wi-Fi", "Rooftop terrace"],
          cancellationPolicy: "Free cancellation",
        },
        alternatives: [
          {
            id: "stay_graca_guesthouse",
            provider: "liteapi_sandbox",
            name: "Miradouro da Graça",
            neighborhood: "Graça",
            rating: 8.6,
            reviewCount: 642,
            checkIn: "2027-05-11",
            checkOut: "2027-05-15",
            nightlyPrice: 120,
            totalPrice: 480,
            currency: "EUR",
            amenities: ["Free Wi-Fi"],
            cancellationPolicy: "Free cancellation",
            tradeoffArchetype: "value",
            tradeoffLabel: "-€160 · Graça guesthouse",
            priceDelta: -160,
          },
          {
            id: "stay_riverside_5star",
            provider: "liteapi_sandbox",
            name: "Tejo Riverside Palace",
            neighborhood: "Belém",
            rating: 9.4,
            reviewCount: 2057,
            checkIn: "2027-05-11",
            checkOut: "2027-05-15",
            nightlyPrice: 220,
            totalPrice: 880,
            currency: "EUR",
            amenities: ["Spa", "Breakfast"],
            cancellationPolicy: "Free cancellation",
            tradeoffArchetype: "comfort",
            tradeoffLabel: "+€240 · 5-star riverside",
            priceDelta: 240,
          },
        ],
        locked: false,
      },
      activities: {
        items: [
          {
            id: "act_food_walk",
            provider: "mock",
            name: "Alfama Food Walk",
            category: "food",
            neighborhood: "Alfama",
            durationHours: 3,
            estimatedPrice: 90,
            currency: "EUR",
            weatherFriendly: "outdoor",
            description: "Food walk.",
            coordinates: { lat: 38.7118, lng: -9.13 },
          },
          {
            id: "act_sunset_sail",
            provider: "mock",
            name: "Sunset Sail",
            category: "boat-tour",
            neighborhood: "Belém",
            durationHours: 2,
            estimatedPrice: 120,
            currency: "EUR",
            weatherFriendly: "outdoor",
            description: "Sunset sail on the Tagus.",
          },
        ],
        locked: false,
      },
    },
    pricing: {
      flightsTotal: 420,
      stayTotal: 640,
      activitiesTotal: 210,
      grandTotal: 1270,
      currency: "EUR",
      remainingBudget: 130,
      withinHardMax: true,
      lastVerifiedAt: "2026-12-05T14:00:00Z",
    },
    dataSource: "sandbox",
  };

  return recalculateWorkspacePricing(base);
}

describe("executeInstantSwap", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("executes a same-date hotel swap with 0 LLM calls and updates grandTotal and priceDelta accurately", () => {
    const initial = createSampleWorkspace();

    const response = executeInstantSwap(initial, {
      slot: "accommodation",
      alternativeId: "stay_graca_guesthouse",
    });

    expect(mockGenerateStructured).not.toHaveBeenCalled();
    expect(response.requiresDateResync).toBe(false);
    expect(response.resyncReason).toBeUndefined();

    // 420 + 480 + 210 = 1110 (was 1270)
    expect(response.workspace.slots.accommodation.selected.id).toBe(
      "stay_graca_guesthouse"
    );
    expect(response.workspace.pricing.stayTotal).toBe(480);
    expect(response.workspace.pricing.grandTotal).toBe(1110);
    expect(response.workspace.pricing.remainingBudget).toBe(290); // 1400 - 1110
    expect(response.workspace.pricing.withinHardMax).toBe(true);

    const alts = response.workspace.slots.accommodation.alternatives;
    expect(alts[0]?.id).toBe("stay_chiado_boutique");
    expect(alts[0]?.tradeoffLabel).toBe("Previous pick");
    expect(alts[0]?.priceDelta).toBe(160); // 640 - 480
    expect(alts[1]?.id).toBe("stay_riverside_5star");
    expect(alts[1]?.priceDelta).toBe(400); // 880 - 480
  });

  it("restores the exact original grandTotal and priceDeltas when swapping back", () => {
    const initial = createSampleWorkspace();

    const firstSwap = executeInstantSwap(initial, {
      slot: "accommodation",
      alternativeId: "stay_graca_guesthouse",
    });
    expect(firstSwap.workspace.pricing.grandTotal).toBe(1110);

    const swappedBack = executeInstantSwap(firstSwap.workspace, {
      slot: "accommodation",
      alternativeId: "stay_chiado_boutique",
    });

    expect(mockGenerateStructured).not.toHaveBeenCalled();
    expect(swappedBack.requiresDateResync).toBe(false);
    expect(swappedBack.workspace.slots.accommodation.selected.id).toBe(
      "stay_chiado_boutique"
    );
    expect(swappedBack.workspace.pricing.grandTotal).toBe(
      initial.pricing.grandTotal
    );
    expect(swappedBack.workspace.pricing.stayTotal).toBe(
      initial.pricing.stayTotal
    );
    expect(swappedBack.workspace.pricing.remainingBudget).toBe(
      initial.pricing.remainingBudget
    );
    expect(
      swappedBack.workspace.slots.accommodation.alternatives.map(
        (a) => a.priceDelta
      )
    ).toEqual([-160, 240]);
  });

  it("sets requiresDateResync, locks the flight, and updates selectedDates on a shifted-date flight swap", () => {
    const initial = createSampleWorkspace();

    const response = executeInstantSwap(initial, {
      slot: "flight",
      alternativeId: "flt_direct_0516",
    });

    expect(mockGenerateStructured).not.toHaveBeenCalled();
    expect(response.requiresDateResync).toBe(true);
    expect(response.resyncReason).toContain("2027-05-16");
    expect(response.workspace.slots.flight.locked).toBe(true);
    expect(response.workspace.slots.flight.selected.id).toBe("flt_direct_0516");
    expect(response.workspace.selectedDates).toEqual({
      start: "2027-05-16",
      end: "2027-05-20",
    });
    // 360 + 640 + 210 = 1210
    expect(response.workspace.pricing.flightsTotal).toBe(360);
    expect(response.workspace.pricing.grandTotal).toBe(1210);
    expect(
      response.workspace.slots.flight.alternatives.find(
        (a) => a.id === "flt_direct_0511"
      )?.priceDelta
    ).toBe(60); // 420 - 360
  });

  it("rejects activity swaps (activities are a list) and throws 404/400 SwapError on invalid inputs", () => {
    const initial = createSampleWorkspace();

    try {
      executeInstantSwap(initial, { slot: "activities", alternativeId: "act_food_walk" });
      expect.unreachable("Should have thrown SwapError 400");
    } catch (err) {
      expect(err).toBeInstanceOf(SwapError);
      expect((err as SwapError).statusCode).toBe(400);
    }

    try {
      executeInstantSwap(initial, {
        slot: "accommodation",
        alternativeId: "missing_stay",
      });
      expect.unreachable("Should have thrown SwapError 404");
    } catch (err) {
      expect(err).toBeInstanceOf(SwapError);
      expect((err as SwapError).statusCode).toBe(404);
    }

    try {
      executeInstantSwap(initial, {
        slot: "invalid_slot" as "flight",
        alternativeId: "x",
      });
      expect.unreachable("Should have thrown SwapError 400");
    } catch (err) {
      expect(err).toBeInstanceOf(SwapError);
      expect((err as SwapError).statusCode).toBe(400);
    }
  });
});

describe("resyncForShiftedDates", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("freezes flight & activities, filters stays against remaining hardMax, and re-curates accommodation & weather", async () => {
    const initial = createSampleWorkspace();
    const afterFlightShift = executeInstantSwap(initial, {
      slot: "flight",
      alternativeId: "flt_direct_0516",
    }).workspace;

    // Flight is 360, hardMax is 1650 => remainingBudget for stay = 1290
    const shiftedStays: StayOption[] = [
      {
        id: "stay_chiado_0516",
        provider: "liteapi_sandbox",
        name: "Casa do Chiado",
        neighborhood: "Chiado",
        rating: 9.1,
        reviewCount: 1284,
        checkIn: "2027-05-16",
        checkOut: "2027-05-20",
        nightlyPrice: 160,
        totalPrice: 640,
        currency: "EUR",
        amenities: ["Free Wi-Fi", "Rooftop terrace"],
        cancellationPolicy: "Free cancellation",
      },
      {
        id: "stay_graca_0516",
        provider: "liteapi_sandbox",
        name: "Graça Guesthouse",
        neighborhood: "Graça",
        rating: 8.6,
        reviewCount: 642,
        checkIn: "2027-05-16",
        checkOut: "2027-05-20",
        nightlyPrice: 115,
        totalPrice: 460,
        currency: "EUR",
        amenities: ["Free Wi-Fi"],
        cancellationPolicy: "Free cancellation",
      },
      {
        id: "stay_too_expensive_0516",
        provider: "liteapi_sandbox",
        name: "Over Budget Suite",
        neighborhood: "Avenida",
        rating: 9.9,
        reviewCount: 900,
        checkIn: "2027-05-16",
        checkOut: "2027-05-20",
        nightlyPrice: 350,
        totalPrice: 1400, // > 1290 remainingBudget -> must be pruned!
        currency: "EUR",
        amenities: ["Spa"],
        cancellationPolicy: "Free cancellation",
      },
    ];

    const tools: ResyncToolProvider = {
      searchStays: vi.fn(async () => shiftedStays),
      getWeather: vi.fn(async () => [
        { date: "2027-05-16", avgTempC: 24, rainChancePct: 10 },
        { date: "2027-05-17", avgTempC: 25, rainChancePct: 12 },
      ]),
    };

    mockGenerateStructured.mockResolvedValueOnce({
      primaryStayId: "stay_chiado_0516",
      stayAlternatives: [
        {
          id: "stay_graca_0516",
          tradeoffArchetype: "value",
          tradeoffLabel: "Simpler Graça stay",
        },
        {
          id: "stay_too_expensive_0516", // pruned by hardMax -> must be ignored!
          tradeoffArchetype: "comfort",
          tradeoffLabel: "Luxury suite",
        },
      ],
      windowRationale:
        "May 16-20 keeps your locked direct flight and updates Casa do Chiado to the new dates.",
    });

    // A week before the shifted dates: inside the 2-week forecast horizon.
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-05-09T09:00:00Z") });
    const resynced = await resyncForShiftedDates({
      workspace: afterFlightShift,
      tools,
    }).finally(() => vi.useRealTimers());

    expect(TripWorkspaceStateSchema.safeParse(resynced).success).toBe(true);
    expect(tools.searchStays).toHaveBeenCalledWith(
      expect.objectContaining({
        checkIn: "2027-05-16",
        checkOut: "2027-05-20",
      })
    );
    expect(resynced.slots.flight).toEqual(afterFlightShift.slots.flight);
    expect(resynced.slots.activities).toEqual(
      afterFlightShift.slots.activities
    );
    expect(resynced.slots.accommodation.selected.id).toBe("stay_chiado_0516");
    expect(
      resynced.slots.accommodation.alternatives.map((a) => a.id)
    ).toEqual(["stay_graca_0516"]);
    expect(resynced.weatherSummary?.avgTempC).toBe(24.5);
    expect(resynced.weatherSummary?.rainChancePct).toBe(11);
    expect(resynced.pricing.grandTotal).toBe(1210); // 360 + 640 + 210

    // Months ahead, the forecast is dropped rather than guessed.
    mockGenerateStructured.mockResolvedValueOnce({
      primaryStayId: "stay_chiado_0516",
      stayAlternatives: [],
      windowRationale: "May 16-20 keeps your locked flight.",
    });
    vi.mocked(tools.getWeather).mockClear();
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-10T09:00:00Z") });
    const farAhead = await resyncForShiftedDates({
      workspace: afterFlightShift,
      tools,
    }).finally(() => vi.useRealTimers());
    expect(tools.getWeather).not.toHaveBeenCalled();
    expect(farAhead.weatherSummary).toBeUndefined();
  });
});

describe("HTTP routes /api/swap, /api/lock, /api/resync", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("handles POST /api/swap, POST /api/lock, and POST /api/resync backed by session store", async () => {
    const sessions = createSessionStore();
    const initial = createSampleWorkspace();
    initial.destinationCity = "Lisbon";
    initial.intent.location.queries = ["somewhere sunny"];
    sessions.set(initial);

    const tools: ResyncToolProvider = {
      searchStays: vi.fn(async (): Promise<StayOption[]> => [
        {
          id: "stay_resynced",
          provider: "liteapi_sandbox",
          name: "Resynced Chiado Hotel",
          neighborhood: "Chiado",
          rating: 9.0,
          reviewCount: 500,
          checkIn: "2027-05-16",
          checkOut: "2027-05-20",
          nightlyPrice: 150,
          totalPrice: 600,
          currency: "EUR",
          amenities: ["Free Wi-Fi"],
          cancellationPolicy: "Free cancellation",
        },
      ]),
      getWeather: vi.fn(async () => [
        { date: "2027-05-16", avgTempC: 23, rainChancePct: 5 },
      ]),
    };

    const app = createOrchestratorApp({ sessions, tools });

    // 1. POST /api/lock
    const lockRes = await app.request("/api/lock", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        tripId: initial.tripId,
        slot: "accommodation",
        locked: true,
      }),
    });
    expect(lockRes.status).toBe(200);
    const lockData = (await lockRes.json()) as {
      workspace: TripWorkspaceState;
    };
    expect(lockData.workspace.slots.accommodation.locked).toBe(true);

    // 2. POST /api/swap (shifted flight -> triggers requiresDateResync)
    const swapRes = await app.request("/api/swap", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        tripId: initial.tripId,
        slot: "flight",
        alternativeId: "flt_direct_0516",
      }),
    });
    expect(swapRes.status).toBe(200);
    const swapData = (await swapRes.json()) as {
      workspace: TripWorkspaceState;
      requiresDateResync: boolean;
    };
    expect(swapData.requiresDateResync).toBe(true);
    expect(swapData.workspace.slots.flight.locked).toBe(true);
    expect(sessions.get(initial.tripId)?.selectedDates).toEqual({
      start: "2027-05-16",
      end: "2027-05-20",
    });

    // 3. POST /api/resync
    mockGenerateStructured.mockResolvedValueOnce({
      primaryStayId: "stay_resynced",
      stayAlternatives: [],
      windowRationale: "Updated stay for May 16-20.",
    });

    const resyncRes = await app.request("/api/resync", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tripId: initial.tripId }),
    });
    expect(resyncRes.status).toBe(200);
    const resyncData = (await resyncRes.json()) as {
      workspace: TripWorkspaceState;
    };
    expect(resyncData.workspace.slots.accommodation.selected.id).toBe(
      "stay_resynced"
    );
    expect(tools.searchStays).toHaveBeenCalledWith(expect.objectContaining({ destination: "Lisbon" }));
    expect(resyncData.workspace.destinationCity).toBe("Lisbon");
    expect(resyncData.workspace.pricing.grandTotal).toBe(1170); // 360 + 600 + 210

    // 4. 404 on unknown tripId
    const missingRes = await app.request("/api/swap", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        tripId: "unknown_trip",
        slot: "flight",
        alternativeId: "flt_direct_0516",
      }),
    });
    expect(missingRes.status).toBe(404);
  });

  it("swaps against the client's workspace when one is sent, and rejects a mismatched tripId", async () => {
    const sessions = createSessionStore();
    const stale = createSampleWorkspace();
    sessions.set(stale);
    // The client locked the stay locally; the session never heard about it.
    const client: TripWorkspaceState = {
      ...stale,
      slots: {
        ...stale.slots,
        accommodation: { ...stale.slots.accommodation, locked: true },
      },
    };

    const app = createOrchestratorApp({ sessions, tools: {} });
    const swapRes = await app.request("/api/swap", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        tripId: client.tripId,
        slot: "flight",
        alternativeId: "flt_direct_0516",
        workspace: client,
      }),
    });
    expect(swapRes.status).toBe(200);
    const swapData = (await swapRes.json()) as { workspace: TripWorkspaceState };
    expect(swapData.workspace.slots.accommodation.locked).toBe(true);
    expect(sessions.get(client.tripId)?.slots.accommodation.locked).toBe(true);

    const mismatchRes = await app.request("/api/swap", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        tripId: "other_trip",
        slot: "flight",
        alternativeId: "flt_direct_0516",
        workspace: client,
      }),
    });
    expect(mismatchRes.status).toBe(400);
  });
});
