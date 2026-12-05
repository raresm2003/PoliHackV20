import { describe, expect, it } from "vitest";
import {
  SwapRequestSchema,
  SwapResponseSchema,
  TripWorkspaceStateSchema,
  VacationIntentSchema,
  recalculateWorkspacePricing,
  type TripWorkspaceState,
} from "../index.js";

function createSampleWorkspace(
  overrides?: Partial<TripWorkspaceState>
): TripWorkspaceState {
  const base: TripWorkspaceState = {
    tripId: "trip_lisbon_001",
    intent: VacationIntentSchema.parse({
      location: {
        mode: "exact",
        queries: ["Lisbon"],
        originIata: "otp",
        maxFlightHours: 5,
      },
      period: {
        mode: "exact",
        startDate: "2026-06-12",
        endDate: "2026-06-16",
        preferWeekends: true,
      },
      party: {
        adults: 2,
      },
      budget: {
        currency: "eur",
        target: 1200,
        hardMax: 1500,
        priority: "balanced",
      },
      activities: {
        tags: ["food", "architecture"],
      },
    }),
    selectedDates: {
      start: "2026-06-12",
      end: "2026-06-16",
    },
    windowRationale:
      "Warm early-summer shoulder dates with direct flight availability.",
    weatherSummary: {
      avgTempC: 24,
      rainChancePct: 12,
      summary: "Sunny and mild with light coastal breeze.",
    },
    slots: {
      flight: {
        locked: false,
        selected: {
          id: "flt_1",
          provider: "duffel_sandbox",
          airlineName: "TAP Air Portugal",
          airlineCode: "TP",
          originIata: "OTP",
          destinationIata: "LIS",
          departureDate: "2026-06-12",
          returnDate: "2026-06-16",
          outboundDepartureTime: "2026-06-12T07:15:00Z",
          outboundArrivalTime: "2026-06-12T10:05:00Z",
          returnDepartureTime: "2026-06-16T18:20:00Z",
          returnArrivalTime: "2026-06-16T23:55:00Z",
          stops: 0,
          durationMinutes: 290,
          totalPrice: 449.99,
          currency: "EUR",
          deepLinkUrl: "https://example.com/flights/flt_1",
        },
        alternatives: [
          {
            id: "flt_2",
            provider: "duffel_sandbox",
            airlineName: "Lufthansa",
            airlineCode: "LH",
            originIata: "OTP",
            destinationIata: "LIS",
            departureDate: "2026-06-12",
            returnDate: "2026-06-16",
            outboundDepartureTime: "2026-06-12T06:00:00Z",
            outboundArrivalTime: "2026-06-12T11:30:00Z",
            returnDepartureTime: "2026-06-16T15:00:00Z",
            returnArrivalTime: "2026-06-16T22:15:00Z",
            stops: 1,
            durationMinutes: 410,
            totalPrice: 309.99,
            currency: "EUR",
            tradeoffArchetype: "value",
            tradeoffLabel: "Save €140 · 1 short stop",
            priceDelta: 999,
          },
          {
            id: "flt_3",
            provider: "mock",
            airlineName: "Air France",
            airlineCode: "AF",
            originIata: "OTP",
            destinationIata: "LIS",
            departureDate: "2026-06-12",
            returnDate: "2026-06-16",
            outboundDepartureTime: "2026-06-12T09:00:00Z",
            outboundArrivalTime: "2026-06-12T11:45:00Z",
            returnDepartureTime: "2026-06-16T19:00:00Z",
            returnArrivalTime: "2026-06-17T00:30:00Z",
            stops: 0,
            durationMinutes: 285,
            totalPrice: 529.99,
            currency: "EUR",
            tradeoffArchetype: "comfort",
            tradeoffLabel: "+€80 · Later departure",
            priceDelta: -999,
          },
        ],
      },
      accommodation: {
        locked: false,
        selected: {
          id: "stay_1",
          provider: "liteapi_sandbox",
          name: "AlmaLusa Baixa/Chiado",
          neighborhood: "Baixa",
          rating: 4.7,
          reviewCount: 640,
          checkIn: "2026-06-12",
          checkOut: "2026-06-16",
          nightlyPrice: 175.01,
          totalPrice: 700.04,
          currency: "EUR",
          amenities: ["WiFi", "Breakfast", "Air Conditioning"],
          imageUrl: "https://example.com/stays/stay_1.jpg",
          cancellationPolicy: "Free cancellation until 48h before check-in",
        },
        alternatives: [
          {
            id: "stay_2",
            provider: "mock",
            name: "Bairro Alto Boutique Rooms",
            neighborhood: "Bairro Alto",
            rating: 4.4,
            reviewCount: 280,
            checkIn: "2026-06-12",
            checkOut: "2026-06-16",
            nightlyPrice: 135,
            totalPrice: 540,
            currency: "EUR",
            amenities: ["WiFi", "Air Conditioning"],
            cancellationPolicy: "Non-refundable",
            tradeoffArchetype: "value",
            tradeoffLabel: "Save €160 · Lively nightlife district",
            priceDelta: 0,
          },
          {
            id: "stay_3",
            provider: "liteapi_sandbox",
            name: "The Lumiares Hotel & Spa",
            neighborhood: "Bairro Alto",
            rating: 4.9,
            reviewCount: 910,
            checkIn: "2026-06-12",
            checkOut: "2026-06-16",
            nightlyPrice: 245,
            totalPrice: 980,
            currency: "EUR",
            amenities: ["WiFi", "Spa", "Rooftop Bar", "Gym"],
            cancellationPolicy: "Free cancellation until 72h before check-in",
            tradeoffArchetype: "comfort",
            tradeoffLabel: "+€280 · 5-star spa & rooftop",
            priceDelta: 0,
          },
        ],
      },
      activities: {
        locked: false,
        selected: {
          id: "act_1",
          provider: "geoapify",
          name: "Alfama Sunset Walking & Petiscos Tour",
          category: "food_and_culture",
          neighborhood: "Alfama",
          durationHours: 3.5,
          estimatedPrice: 85.5,
          currency: "EUR",
          weatherFriendly: "outdoor",
          description:
            "Guided walk through Alfama viewpoints with three traditional tapas stops.",
          coordinates: { lat: 38.7117, lng: -9.1303 },
        },
        alternatives: [
          {
            id: "act_2",
            provider: "mock",
            name: "National Tile Museum & Tile Workshop",
            category: "art",
            neighborhood: "Xabregas",
            durationHours: 2.5,
            estimatedPrice: 45.5,
            currency: "EUR",
            weatherFriendly: "indoor",
            description:
              "Explore historic azulejos and paint your own ceramic tile.",
            tradeoffArchetype: "value",
            tradeoffLabel: "Save €40 · Rain-proof indoor craft",
            priceDelta: 0,
          },
          {
            id: "act_3",
            provider: "mock",
            name: "Tagus Private Sailboat Charter",
            category: "sailing",
            neighborhood: "Belém",
            durationHours: 2,
            estimatedPrice: 185.5,
            currency: "EUR",
            weatherFriendly: "outdoor",
            description:
              "Private golden-hour sail past Belém Tower and 25 de Abril Bridge.",
            tradeoffArchetype: "wildcard",
            tradeoffLabel: "+€100 · Private sunset sail",
            priceDelta: 0,
          },
        ],
      },
    },
    pricing: {
      flightsTotal: 0,
      stayTotal: 0,
      activitiesTotal: 0,
      grandTotal: 0,
      currency: "EUR",
      remainingBudget: 0,
      withinHardMax: false,
      lastVerifiedAt: "2026-05-01T10:30:00Z",
    },
    dataSource: "sandbox",
  };

  return { ...base, ...overrides };
}

describe("VacationIntentSchema", () => {
  it("parses a strict, fully specified VacationIntent and normalizes codes", () => {
    const parsed = VacationIntentSchema.parse({
      location: {
        mode: "exact",
        queries: ["Lisbon", "Cascais"],
        originIata: "otp",
        maxFlightHours: 4.5,
      },
      period: {
        mode: "exact",
        startDate: "2026-06-12",
        endDate: "2026-06-16",
        tripLengthDays: { min: 4, max: 5 },
        preferWeekends: true,
      },
      party: {
        adults: 2,
        children: { count: 1, ages: [7] },
        notes: "Prefer stroller-friendly neighborhoods",
      },
      budget: {
        currency: "eur",
        target: 1800,
        hardMax: 2200,
        priority: "comfort",
      },
      activities: {
        tags: ["beaches", "seafood", "museums"],
        freeText: "One relaxed day trip outside the city center",
      },
    });

    expect(parsed.location.originIata).toBe("OTP");
    expect(parsed.budget.currency).toBe("EUR");
    expect(parsed.party.children).toEqual({ count: 1, ages: [7] });
    expect(parsed.activities.tags).toEqual(["beaches", "seafood", "museums"]);
  });

  it("parses a loose VacationIntent with open destination, window dates, and minimal fields", () => {
    const parsed = VacationIntentSchema.parse({
      location: { mode: "open" },
      period: {
        mode: "window",
        tripLengthDays: { min: 3, max: 5 },
      },
      party: { adults: 2 },
      budget: {
        currency: "USD",
        priority: "cheapest",
      },
      activities: {},
    });

    expect(parsed.location.queries).toBeUndefined();
    expect(parsed.period.startDate).toBeUndefined();
    expect(parsed.budget.target).toBeUndefined();
    expect(parsed.budget.hardMax).toBeUndefined();
    expect(parsed.activities).toEqual({});
  });

  it("applies sensible defaults when optional loose sections are omitted", () => {
    const parsed = VacationIntentSchema.parse({
      location: { mode: "flexible", queries: ["Mediterranean coast"] },
      period: { mode: "window", preferWeekends: true },
      party: {},
      budget: {},
    });

    expect(parsed.party.adults).toBe(1);
    expect(parsed.budget.currency).toBe("EUR");
    expect(parsed.budget.priority).toBe("balanced");
    expect(parsed.activities).toEqual({});
  });

  it("rejects invalid date ranges, trip lengths, and budget constraints", () => {
    const badDates = VacationIntentSchema.safeParse({
      location: { mode: "open" },
      period: { mode: "exact", startDate: "2026-06-20", endDate: "2026-06-10" },
      party: { adults: 2 },
      budget: { currency: "EUR", priority: "balanced" },
    });
    expect(badDates.success).toBe(false);

    const badBudget = VacationIntentSchema.safeParse({
      location: { mode: "open" },
      period: { mode: "window" },
      party: { adults: 2 },
      budget: {
        currency: "EUR",
        target: 2000,
        hardMax: 1500,
        priority: "balanced",
      },
    });
    expect(badBudget.success).toBe(false);

    const badLength = VacationIntentSchema.safeParse({
      location: { mode: "open" },
      period: { mode: "window", tripLengthDays: { min: 7, max: 3 } },
      party: { adults: 1 },
      budget: { currency: "EUR", priority: "balanced" },
    });
    expect(badLength.success).toBe(false);
  });
});

describe("Workspace & Swap schemas", () => {
  it("validates a complete TripWorkspaceState and rejects > 3 alternatives", () => {
    const state = createSampleWorkspace();
    expect(TripWorkspaceStateSchema.safeParse(state).success).toBe(true);

    const alt = state.slots.flight.alternatives[0]!;
    const tooManyAlternatives: TripWorkspaceState = {
      ...state,
      slots: {
        ...state.slots,
        flight: {
          ...state.slots.flight,
          alternatives: [
            alt,
            { ...alt, id: "flt_a2" },
            { ...alt, id: "flt_a3" },
            { ...alt, id: "flt_a4" },
          ],
        },
      },
    };
    expect(
      TripWorkspaceStateSchema.safeParse(tooManyAlternatives).success
    ).toBe(false);
  });

  it("parses SwapRequestSchema and SwapResponseSchema", () => {
    const req = SwapRequestSchema.parse({
      slot: "flight",
      alternativeId: "flt_2",
    });
    expect(req).toEqual({ slot: "flight", alternativeId: "flt_2" });

    const res = SwapResponseSchema.parse({
      workspace: recalculateWorkspacePricing(createSampleWorkspace()),
      requiresDateResync: true,
      resyncReason: "Selected flight shifts arrival to the next calendar day.",
    });
    expect(res.requiresDateResync).toBe(true);
    expect(res.resyncReason).toBeDefined();
  });
});

describe("recalculateWorkspacePricing", () => {
  it("recomputes totals, remainingBudget, withinHardMax, and all alternative priceDeltas", () => {
    const input = createSampleWorkspace();
    const result = recalculateWorkspacePricing(input);

    // 449.99 + 700.04 + 85.5 = 1235.53
    expect(result.pricing.flightsTotal).toBe(449.99);
    expect(result.pricing.stayTotal).toBe(700.04);
    expect(result.pricing.activitiesTotal).toBe(85.5);
    expect(result.pricing.grandTotal).toBe(1235.53);

    // target = 1200, hardMax = 1500 => over target by 35.53, still within hardMax
    expect(result.pricing.remainingBudget).toBe(-35.53);
    expect(result.pricing.withinHardMax).toBe(true);
    expect(result.pricing.lastVerifiedAt).toBe("2026-05-01T10:30:00Z");

    // Alternative price deltas relative to selected item
    expect(result.slots.flight.alternatives[0]?.priceDelta).toBe(-140);
    expect(result.slots.flight.alternatives[1]?.priceDelta).toBe(80);
    expect(result.slots.accommodation.alternatives[0]?.priceDelta).toBe(-160.04);
    expect(result.slots.accommodation.alternatives[1]?.priceDelta).toBe(279.96);
    expect(result.slots.activities.alternatives[0]?.priceDelta).toBe(-40);
    expect(result.slots.activities.alternatives[1]?.priceDelta).toBe(100);
  });

  it("flags withinHardMax as false when grandTotal exceeds hardMax", () => {
    const input = createSampleWorkspace();
    input.intent.budget.hardMax = 1200;

    const result = recalculateWorkspacePricing(input);
    expect(result.pricing.grandTotal).toBe(1235.53);
    expect(result.pricing.withinHardMax).toBe(false);
  });

  it("handles budgets with only hardMax or no budget caps at all", () => {
    const hardMaxOnly = createSampleWorkspace();
    delete hardMaxOnly.intent.budget.target;
    hardMaxOnly.intent.budget.hardMax = 1500;

    const resHardMax = recalculateWorkspacePricing(hardMaxOnly);
    expect(resHardMax.pricing.remainingBudget).toBe(264.47);
    expect(resHardMax.pricing.withinHardMax).toBe(true);

    const noCaps = createSampleWorkspace();
    delete noCaps.intent.budget.target;
    delete noCaps.intent.budget.hardMax;

    const resNoCaps = recalculateWorkspacePricing(noCaps);
    expect(resNoCaps.pricing.remainingBudget).toBeUndefined();
    expect(resNoCaps.pricing.withinHardMax).toBe(true);
  });

  it("is pure and deterministic (does not mutate input and produces identical output)", () => {
    const input = createSampleWorkspace();
    const snapshot = JSON.parse(JSON.stringify(input)) as TripWorkspaceState;

    const first = recalculateWorkspacePricing(input);
    const second = recalculateWorkspacePricing(input);

    expect(input).toEqual(snapshot);
    expect(first).toEqual(second);
  });

  it("updates grandTotal and flips priceDelta cleanly after swapping a slot option", () => {
    const initial = recalculateWorkspacePricing(createSampleWorkspace());
    const cheaperFlight = initial.slots.flight.alternatives[0]!;
    const previousFlight = initial.slots.flight.selected;

    const swapped: TripWorkspaceState = {
      ...initial,
      slots: {
        ...initial.slots,
        flight: {
          ...initial.slots.flight,
          selected: cheaperFlight,
          alternatives: [
            {
              ...previousFlight,
              tradeoffArchetype: "comfort",
              tradeoffLabel: "+€140 · Direct flight",
              priceDelta: 0,
            },
            initial.slots.flight.alternatives[1]!,
          ],
        },
      },
    };

    const recalculated = recalculateWorkspacePricing(swapped);

    expect(recalculated.pricing.flightsTotal).toBe(309.99);
    expect(recalculated.pricing.grandTotal).toBe(1095.53);
    expect(recalculated.pricing.remainingBudget).toBe(104.47);
    expect(recalculated.slots.flight.alternatives[0]?.priceDelta).toBe(140);
    expect(recalculated.slots.flight.alternatives[1]?.priceDelta).toBe(220);
  });
});
