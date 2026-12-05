import {
  TripWorkspaceStateSchema,
  type ActivityOption,
  type FlightOption,
  type StayOption,
  type VacationIntent,
} from "@vacation/contracts";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockGenerateStructured } = vi.hoisted(() => ({
  mockGenerateStructured: vi.fn(),
}));

vi.mock("../../llm/client.js", () => ({
  generateStructured: mockGenerateStructured,
}));

import { curateWorkspace, CuratorSelectionSchema } from "../curatorAgent.js";
import { filterAndScoreCandidates } from "../feasibilityEngine.js";

function makeIntent(): VacationIntent {
  return {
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
      tags: ["food", "coast"],
    },
  };
}

function makeFlights(): FlightOption[] {
  return [
    {
      id: "flt_main",
      provider: "duffel_sandbox",
      airlineName: "TAP Air Portugal",
      airlineCode: "TP",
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
      totalPrice: 420.5,
      currency: "EUR",
    },
    {
      id: "flt_cheap",
      provider: "duffel_sandbox",
      airlineName: "Duffel Air",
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
      durationMinutes: 340,
      totalPrice: 289.99,
      currency: "EUR",
    },
    {
      id: "flt_comfort",
      provider: "duffel_sandbox",
      airlineName: "TAP Air Portugal",
      airlineCode: "TP",
      originIata: "OTP",
      destinationIata: "LIS",
      departureDate: "2027-05-11",
      returnDate: "2027-05-15",
      outboundDepartureTime: "2027-05-11T08:00:00+03:00",
      outboundArrivalTime: "2027-05-11T10:25:00+01:00",
      returnDepartureTime: "2027-05-15T11:15:00+01:00",
      returnArrivalTime: "2027-05-15T17:25:00+03:00",
      stops: 0,
      durationMinutes: 265,
      totalPrice: 560.75,
      currency: "EUR",
    },
    {
      id: "flt_shifted",
      provider: "duffel_sandbox",
      airlineName: "TAP Air Portugal",
      airlineCode: "TP",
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
      totalPrice: 360.0,
      currency: "EUR",
    },
  ];
}

function makeStays(): StayOption[] {
  return [
    {
      id: "stay_chiado",
      provider: "liteapi_sandbox",
      name: "Casa do Chiado",
      neighborhood: "Chiado",
      rating: 9.1,
      reviewCount: 1200,
      checkIn: "2027-05-11",
      checkOut: "2027-05-15",
      nightlyPrice: 160,
      totalPrice: 640,
      currency: "EUR",
      amenities: ["Free Wi-Fi", "Rooftop terrace"],
      cancellationPolicy: "Free cancellation",
    },
    {
      id: "stay_budget",
      provider: "liteapi_sandbox",
      name: "Alfama Guesthouse",
      neighborhood: "Alfama",
      rating: 8.2,
      reviewCount: 410,
      checkIn: "2027-05-11",
      checkOut: "2027-05-15",
      nightlyPrice: 110,
      totalPrice: 440,
      currency: "EUR",
      amenities: ["Free Wi-Fi"],
      cancellationPolicy: "Free cancellation",
    },
    {
      id: "stay_luxury",
      provider: "liteapi_sandbox",
      name: "Avenida Palace",
      neighborhood: "Avenida",
      rating: 9.6,
      reviewCount: 2100,
      checkIn: "2027-05-11",
      checkOut: "2027-05-15",
      nightlyPrice: 230,
      totalPrice: 920,
      currency: "EUR",
      amenities: ["Spa", "Breakfast", "Pool"],
      cancellationPolicy: "Free cancellation",
    },
    {
      id: "stay_cascais_shifted",
      provider: "liteapi_sandbox",
      name: "Cascais Eco Lodge",
      neighborhood: "Cascais",
      rating: 8.9,
      reviewCount: 300,
      checkIn: "2027-05-16",
      checkOut: "2027-05-20",
      nightlyPrice: 150,
      totalPrice: 600,
      currency: "EUR",
      amenities: ["Garden", "Bike rental"],
      cancellationPolicy: "Free cancellation",
    },
  ];
}

function makeActivities(): ActivityOption[] {
  return [
    {
      id: "act_food",
      provider: "geoapify",
      name: "Alfama Food Walk",
      category: "food",
      neighborhood: "Alfama",
      durationHours: 3,
      estimatedPrice: 90,
      currency: "EUR",
      weatherFriendly: "outdoor",
      description: "Guided local food tasting walk.",
    },
    {
      id: "act_sail",
      provider: "geoapify",
      name: "Tagus Sunset Sail",
      category: "coast",
      neighborhood: "Belém",
      durationHours: 2,
      estimatedPrice: 80.5,
      currency: "EUR",
      weatherFriendly: "outdoor",
      description: "Evening sailboat cruise along the coast.",
    },
    {
      id: "act_market",
      provider: "geoapify",
      name: "Mercado Viewpoints Walk",
      category: "sightseeing",
      neighborhood: "Cais do Sodré",
      durationHours: 4,
      estimatedPrice: 30,
      currency: "EUR",
      weatherFriendly: "both",
      description: "Hilltop viewpoints and food hall tastings.",
    },
    {
      id: "act_wine",
      provider: "mock",
      name: "Private Wine Tasting",
      category: "food-and-drink",
      neighborhood: "Bairro Alto",
      durationHours: 2.5,
      estimatedPrice: 240,
      currency: "EUR",
      weatherFriendly: "indoor",
      description: "Sommelier-led private tasting.",
    },
    {
      id: "act_tiles",
      provider: "mock",
      name: "Azulejo Tile Workshop",
      category: "workshop",
      neighborhood: "Alfama",
      durationHours: 2.5,
      estimatedPrice: 110,
      currency: "EUR",
      weatherFriendly: "indoor",
      description: "Hands-on tile painting class.",
    },
  ];
}

describe("curateWorkspace", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("hydrates valid LLM ID selections into a TripWorkspaceState with exact pricing and priceDeltas", async () => {
    const intent = makeIntent();
    const feasibility = filterAndScoreCandidates({
      intent,
      flights: makeFlights(),
      stays: makeStays(),
      activities: makeActivities(),
    });

    mockGenerateStructured.mockResolvedValueOnce({
      primaryFlightId: "flt_main",
      flightAlternatives: [
        {
          id: "flt_cheap",
          tradeoffArchetype: "value",
          tradeoffLabel: "1 stop · earlier departure",
        },
        {
          id: "flt_comfort",
          tradeoffArchetype: "comfort",
          tradeoffLabel: "Direct morning · +bags",
        },
        {
          id: "flt_shifted",
          tradeoffArchetype: "wildcard",
          tradeoffLabel: "Shifted May 16-20 dates",
        },
      ],
      primaryStayId: "stay_chiado",
      stayAlternatives: [
        {
          id: "stay_budget",
          tradeoffArchetype: "value",
          tradeoffLabel: "Simpler Alfama guesthouse",
        },
        {
          id: "stay_luxury",
          tradeoffArchetype: "comfort",
          tradeoffLabel: "5-star palace + spa",
        },
        {
          id: "stay_cascais_shifted",
          tradeoffArchetype: "wildcard",
          tradeoffLabel: "Coastal Cascais lodge",
        },
      ],
      primaryActivityIds: ["act_food", "act_sail"],
      activityAlternatives: [
        {
          id: "act_market",
          tradeoffArchetype: "value",
          tradeoffLabel: "Low-cost viewpoints & market",
        },
        {
          id: "act_wine",
          tradeoffArchetype: "comfort",
          tradeoffLabel: "Private sommelier tasting",
        },
        {
          id: "act_tiles",
          tradeoffArchetype: "wildcard",
          tradeoffLabel: "Indoor tile workshop",
        },
      ],
      windowRationale:
        "May 11-15 pairs a direct flight with a central Chiado boutique stay under your target budget.",
    });

    const workspace = await curateWorkspace({
      tripId: "trip_test_01",
      intent,
      feasibility,
      weatherSummary: {
        avgTempC: 22,
        rainChancePct: 8,
        summary: "Sunny and warm.",
      },
    });

    expect(TripWorkspaceStateSchema.safeParse(workspace).success).toBe(true);
    expect(mockGenerateStructured).toHaveBeenCalledWith(
      expect.objectContaining({
        schema: CuratorSelectionSchema,
      })
    );

    expect(workspace.selectedDates).toEqual({
      start: "2027-05-11",
      end: "2027-05-15",
    });
    expect(workspace.slots.flight.selected.id).toBe("flt_main");
    expect(workspace.slots.accommodation.selected.id).toBe("stay_chiado");
    expect(workspace.slots.activities.selected.category).toBe("curated-bundle");
    expect(workspace.slots.activities.selected.estimatedPrice).toBe(170.5);

    // Exact pricing totals
    // 420.5 + 640 + 170.5 = 1231
    expect(workspace.pricing.flightsTotal).toBe(420.5);
    expect(workspace.pricing.stayTotal).toBe(640);
    expect(workspace.pricing.activitiesTotal).toBe(170.5);
    expect(workspace.pricing.grandTotal).toBe(1231);
    expect(workspace.pricing.remainingBudget).toBe(169); // target 1400 - 1231
    expect(workspace.pricing.withinHardMax).toBe(true);

    // Exact priceDelta checks across all 3 slots
    expect(workspace.slots.flight.alternatives.map((a) => a.priceDelta)).toEqual([
      -130.51, // 289.99 - 420.50
      140.25, // 560.75 - 420.50
      -60.5, // 360.00 - 420.50
    ]);
    expect(
      workspace.slots.accommodation.alternatives.map((a) => a.priceDelta)
    ).toEqual([
      -200, // 440 - 640
      280, // 920 - 640
      -40, // 600 - 640
    ]);
    expect(
      workspace.slots.activities.alternatives.map((a) => a.priceDelta)
    ).toEqual([
      -140.5, // 30 - 170.5
      69.5, // 240 - 170.5
      -60.5, // 110 - 170.5
    ]);
  });

  it("recovers from hallucinated IDs, misaligned primary flight/stay, and duplicates", async () => {
    const intent = makeIntent();
    const feasibility = filterAndScoreCandidates({
      intent,
      flights: makeFlights(),
      stays: makeStays(),
      activities: makeActivities(),
    });

    // LLM picks flt_main (May 11-15) + stay_cascais_shifted (May 16-20) -> MISALIGNED!
    // Also includes hallucinated IDs and duplicates in alternatives and primaryActivityIds
    mockGenerateStructured.mockResolvedValueOnce({
      primaryFlightId: "flt_main",
      flightAlternatives: [
        {
          id: "flt_hallucinated",
          tradeoffArchetype: "value",
          tradeoffLabel: "Fake flight",
        },
        {
          id: "flt_comfort",
          tradeoffArchetype: "comfort",
          tradeoffLabel: "Direct morning",
        },
        {
          id: "flt_comfort", // duplicate!
          tradeoffArchetype: "wildcard",
          tradeoffLabel: "Duplicate",
        },
      ],
      primaryStayId: "stay_cascais_shifted",
      stayAlternatives: [
        {
          id: "stay_fake",
          tradeoffArchetype: "value",
          tradeoffLabel: "Fake stay",
        },
      ],
      primaryActivityIds: ["act_nonexistent", "act_food", "act_food"],
      activityAlternatives: [
        {
          id: "act_food", // overlaps with primaryActivityIds -> must be excluded!
          tradeoffArchetype: "value",
          tradeoffLabel: "Overlap",
        },
        {
          id: "act_fake",
          tradeoffArchetype: "comfort",
          tradeoffLabel: "Fake",
        },
      ],
      windowRationale: "Fallback alignment test.",
    });

    const workspace = await curateWorkspace({
      intent,
      feasibility,
    });

    expect(TripWorkspaceStateSchema.safeParse(workspace).success).toBe(true);

    // Must fall back to top alignedPair (cheapest aligned pair: flt_cheap + stay_budget)
    const topPair = feasibility.alignedPairs[0]!;
    expect(workspace.slots.flight.selected.id).toBe(topPair.flightId);
    expect(workspace.slots.accommodation.selected.id).toBe(topPair.stayId);
    expect(workspace.selectedDates).toEqual({
      start: workspace.slots.flight.selected.departureDate,
      end: workspace.slots.flight.selected.returnDate,
    });

    // Flight alternatives: deduplicated, never includes primary, backfilled up to 3
    const flightAltIds = workspace.slots.flight.alternatives.map((a) => a.id);
    expect(flightAltIds).toHaveLength(3);
    expect(new Set(flightAltIds).size).toBe(3);
    expect(flightAltIds).not.toContain(workspace.slots.flight.selected.id);
    expect(flightAltIds).not.toContain("flt_hallucinated");
    // Shifted flight should be preserved during backfill
    expect(flightAltIds).toContain("flt_shifted");

    // Stay alternatives: deduplicated, never includes primary, backfilled up to 3
    const stayAltIds = workspace.slots.accommodation.alternatives.map(
      (a) => a.id
    );
    expect(stayAltIds).toHaveLength(3);
    expect(new Set(stayAltIds).size).toBe(3);
    expect(stayAltIds).not.toContain(
      workspace.slots.accommodation.selected.id
    );
    expect(stayAltIds).not.toContain("stay_fake");

    // Activity alternatives: must not contain any activity bundled into primary ("act_food")
    const actAltIds = workspace.slots.activities.alternatives.map((a) => a.id);
    expect(actAltIds).toHaveLength(3);
    expect(new Set(actAltIds).size).toBe(3);
    expect(actAltIds).not.toContain("act_food");
    expect(actAltIds).not.toContain("act_fake");
  });

  it("recalculates priceDelta accurately even when primary falls back to another aligned pair", async () => {
    const intent = makeIntent();
    const feasibility = filterAndScoreCandidates({
      intent,
      flights: makeFlights(),
      stays: makeStays(),
      activities: makeActivities(),
    });

    mockGenerateStructured.mockResolvedValueOnce({
      primaryFlightId: "flt_nonexistent",
      flightAlternatives: [],
      primaryStayId: "stay_nonexistent",
      stayAlternatives: [],
      primaryActivityIds: ["act_market", "act_tiles"],
      activityAlternatives: [],
      windowRationale: "Fallback recalculation test.",
    });

    const workspace = await curateWorkspace({
      intent,
      feasibility,
    });

    const selectedFlightPrice = workspace.slots.flight.selected.totalPrice;
    for (const alt of workspace.slots.flight.alternatives) {
      expect(alt.priceDelta).toBe(
        Math.round((alt.totalPrice - selectedFlightPrice + Number.EPSILON) * 100) /
          100
      );
    }

    const selectedStayPrice = workspace.slots.accommodation.selected.totalPrice;
    for (const alt of workspace.slots.accommodation.alternatives) {
      expect(alt.priceDelta).toBe(
        Math.round((alt.totalPrice - selectedStayPrice + Number.EPSILON) * 100) /
          100
      );
    }

    const selectedActPrice = workspace.slots.activities.selected.estimatedPrice;
    expect(selectedActPrice).toBe(140); // 30 + 110
    for (const alt of workspace.slots.activities.alternatives) {
      expect(alt.priceDelta).toBe(
        Math.round((alt.estimatedPrice - selectedActPrice + Number.EPSILON) * 100) /
          100
      );
    }
  });
});
