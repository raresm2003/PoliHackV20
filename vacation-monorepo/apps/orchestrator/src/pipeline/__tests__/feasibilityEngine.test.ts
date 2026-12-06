import type {
  ActivityOption,
  FlightOption,
  StayOption,
  VacationIntent,
} from "@vacation/contracts";
import { describe, expect, it } from "vitest";
import { filterAndScoreCandidates } from "../feasibilityEngine.js";

function makeIntent(overrides: Partial<VacationIntent> = {}): VacationIntent {
  return {
    location: {
      mode: "flexible",
      queries: ["Lisbon"],
      originIata: "OTP",
      ...overrides.location,
    },
    period: {
      mode: "window",
      startDate: "2027-05-10",
      endDate: "2027-05-30",
      tripLengthDays: { min: 3, max: 5 },
      preferWeekends: false,
      ...overrides.period,
    },
    party: {
      adults: 2,
      ...overrides.party,
    },
    budget: {
      currency: "EUR",
      priority: "balanced",
      ...overrides.budget,
    },
    activities: {
      tags: ["food", "museum"],
      ...overrides.activities,
    },
  };
}

function makeFlight(
  id: string,
  overrides: Partial<FlightOption> = {}
): FlightOption {
  return {
    id,
    provider: "duffel_sandbox",
    airlineName: "Duffel Airways",
    airlineCode: "ZZ",
    originIata: "OTP",
    destinationIata: "LIS",
    departureDate: "2027-05-11",
    returnDate: "2027-05-15",
    outboundDepartureTime: "2027-05-11T10:00:00+03:00",
    outboundArrivalTime: "2027-05-11T13:00:00+01:00",
    returnDepartureTime: "2027-05-15T14:00:00+01:00",
    returnArrivalTime: "2027-05-15T20:00:00+03:00",
    stops: 1,
    durationMinutes: 240,
    totalPrice: 250,
    currency: "EUR",
    ...overrides,
  };
}

function makeStay(id: string, overrides: Partial<StayOption> = {}): StayOption {
  return {
    id,
    provider: "liteapi_sandbox",
    name: `Stay ${id}`,
    neighborhood: "Chiado",
    rating: 8.5,
    reviewCount: 200,
    checkIn: "2027-05-11",
    checkOut: "2027-05-15",
    nightlyPrice: 125,
    totalPrice: 500,
    currency: "EUR",
    amenities: ["Wi-Fi"],
    cancellationPolicy: "Free cancellation",
    ...overrides,
  };
}

function makeActivity(
  id: string,
  overrides: Partial<ActivityOption> = {}
): ActivityOption {
  return {
    id,
    provider: "geoapify",
    name: `Activity ${id}`,
    category: "sightseeing",
    neighborhood: "Alfama",
    durationHours: 2,
    estimatedPrice: 30,
    currency: "EUR",
    weatherFriendly: "outdoor",
    description: "City tour",
    ...overrides,
  };
}

describe("filterAndScoreCandidates", () => {
  it("enforces exact date alignment and allows +1 day checkIn only on next-day arrival", () => {
    const sameDayFlight = makeFlight("flt_sameday", {
      departureDate: "2027-05-11",
      outboundArrivalTime: "2027-05-11T15:05:00+01:00",
      returnDate: "2027-05-15",
    });

    const nextDayFlight = makeFlight("flt_redeye", {
      departureDate: "2027-05-11",
      outboundDepartureTime: "2027-05-11T22:30:00+03:00",
      outboundArrivalTime: "2027-05-12T06:15:00+01:00",
      returnDate: "2027-05-15",
    });

    const stayExact = makeStay("stay_exact", {
      checkIn: "2027-05-11",
      checkOut: "2027-05-15",
    });
    const stayNextDay = makeStay("stay_nextday", {
      checkIn: "2027-05-12",
      checkOut: "2027-05-15",
    });
    const stayWrongOut = makeStay("stay_wrong_out", {
      checkIn: "2027-05-11",
      checkOut: "2027-05-16",
    });

    const result = filterAndScoreCandidates({
      intent: makeIntent(),
      flights: [sameDayFlight, nextDayFlight],
      stays: [stayExact, stayNextDay, stayWrongOut],
      activities: [makeActivity("act_1")],
    });

    // sameDayFlight matches ONLY stayExact
    // nextDayFlight matches stayExact and stayNextDay
    // stayWrongOut matches NOTHING and is pruned
    expect(result.feasibleStays.map((s) => s.id)).toEqual([
      "stay_exact",
      "stay_nextday",
    ]);
    expect(result.alignedPairs).toEqual([
      {
        flightId: "flt_redeye",
        stayId: "stay_exact",
        combinedCost: 750,
        remainingForActivities: 0,
      },
      {
        flightId: "flt_redeye",
        stayId: "stay_nextday",
        combinedCost: 750,
        remainingForActivities: 0,
      },
      {
        flightId: "flt_sameday",
        stayId: "stay_exact",
        combinedCost: 750,
        remainingForActivities: 0,
      },
    ]);
    expect(result.diagnostics.some((d) => d.includes("date mismatch"))).toBe(
      true
    );
  });

  it("drops flights exceeding maxFlightHours and preserves boundary duration", () => {
    const intent = makeIntent({
      location: { mode: "exact", queries: ["Lisbon"], maxFlightHours: 4 },
    });

    const exact4h = makeFlight("flt_4h", { durationMinutes: 240, totalPrice: 300 });
    const tooLong1 = makeFlight("flt_5h", { durationMinutes: 300, totalPrice: 120 });
    const tooLong2 = makeFlight("flt_6h", { durationMinutes: 360, totalPrice: 110 });
    const stay = makeStay("stay_1", { totalPrice: 400 });

    const result = filterAndScoreCandidates({
      intent,
      flights: [exact4h, tooLong1, tooLong2],
      stays: [stay],
      activities: [],
    });

    expect(result.feasibleFlights.map((f) => f.id)).toEqual(["flt_4h"]);
    expect(result.diagnostics).toContain(
      "Pruned 2 flights exceeding maxFlightHours (4h)"
    );
  });

  it("enforces hardMax across aligned pairs and reports within_target vs within_hard_max", () => {
    const intentWithTarget = makeIntent({
      budget: {
        currency: "EUR",
        target: 800,
        hardMax: 1000,
        priority: "balanced",
      },
    });

    const cheapFlight = makeFlight("flt_cheap", { totalPrice: 250 });
    const priceyFlight = makeFlight("flt_pricey", { totalPrice: 650 });
    const midStay = makeStay("stay_mid", { totalPrice: 500 }); // 250+500=750 <= 800; 650+500=1150 > 1000
    const luxuryStay = makeStay("stay_lux", { totalPrice: 800 }); // 250+800=1050 > 1000

    const withinTargetRes = filterAndScoreCandidates({
      intent: intentWithTarget,
      flights: [cheapFlight, priceyFlight],
      stays: [midStay, luxuryStay],
      activities: [makeActivity("act_1")],
    });

    expect(withinTargetRes.budgetStatus).toBe("within_target");
    expect(withinTargetRes.overBudgetBy).toBe(0);
    expect(withinTargetRes.feasibleFlights.map((f) => f.id)).toEqual([
      "flt_cheap",
    ]);
    expect(withinTargetRes.feasibleStays.map((s) => s.id)).toEqual([
      "stay_mid",
    ]);
    expect(withinTargetRes.alignedPairs).toEqual([
      {
        flightId: "flt_cheap",
        stayId: "stay_mid",
        combinedCost: 750,
        remainingForActivities: 250,
      },
    ]);

    // Now test within_hard_max when cheapest pair is > target (700) and <= hardMax (1000)
    const intentTightTarget = makeIntent({
      budget: {
        currency: "EUR",
        target: 700,
        hardMax: 1000,
        priority: "balanced",
      },
    });

    const withinHardMaxRes = filterAndScoreCandidates({
      intent: intentTightTarget,
      flights: [cheapFlight],
      stays: [midStay],
      activities: [],
    });

    expect(withinHardMaxRes.budgetStatus).toBe("within_hard_max");
    expect(withinHardMaxRes.overBudgetBy).toBe(0);
  });

  it("activates over_budget_fallback and returns cheapest 5 aligned pairs when zero fit hardMax", () => {
    const intent = makeIntent({
      budget: {
        currency: "EUR",
        target: 600,
        hardMax: 700,
        priority: "cheapest",
      },
    });

    // 3 flights x 3 stays = 9 aligned pairs, all > 700
    const flights = [
      makeFlight("f1", { totalPrice: 300 }),
      makeFlight("f2", { totalPrice: 350 }),
      makeFlight("f3", { totalPrice: 400 }),
    ];
    const stays = [
      makeStay("s1", { totalPrice: 450 }), // f1+s1 = 750 (over by 50)
      makeStay("s2", { totalPrice: 520 }), // f1+s2 = 820
      makeStay("s3", { totalPrice: 600 }), // f1+s3 = 900
    ];

    const result = filterAndScoreCandidates({
      intent,
      flights,
      stays,
      activities: [makeActivity("a1")],
    });

    expect(result.budgetStatus).toBe("over_budget_fallback");
    expect(result.overBudgetBy).toBe(50);
    expect(result.alignedPairs).toHaveLength(5);
    expect(result.alignedPairs.map((p) => p.combinedCost)).toEqual([
      750, // f1+s1
      800, // f2+s1
      820, // f1+s2
      850, // f3+s1
      870, // f2+s2
    ]);
    expect(result.feasibleFlights.length).toBeGreaterThan(0);
    expect(result.feasibleStays.length).toBeGreaterThan(0);
    expect(
      result.diagnostics.some((d) => d.includes("over budget by 50 EUR"))
    ).toBe(true);
  });

  it("preserves diversity and at least 2 secondary-date flights when trimming >12 candidates", () => {
    const intent = makeIntent({
      budget: {
        currency: "EUR",
        hardMax: 2000,
        priority: "balanced",
      },
    });

    // 15 primary-slice flights (cheap, 1 stop) + 1 primary-slice 0-stop expensive flight
    const primaryFlights: FlightOption[] = Array.from(
      { length: 15 },
      (_, idx) =>
        makeFlight(`flt_p_${idx + 1}`, {
          departureDate: "2027-05-11",
          returnDate: "2027-05-15",
          outboundArrivalTime: "2027-05-11T13:00:00+01:00",
          stops: 1,
          durationMinutes: 260,
          totalPrice: 120 + idx * 10,
        })
    );
    const directPrimaryFlight = makeFlight("flt_p_direct", {
      departureDate: "2027-05-11",
      returnDate: "2027-05-15",
      outboundArrivalTime: "2027-05-11T12:10:00+01:00",
      stops: 0,
      durationMinutes: 190,
      totalPrice: 390,
    });

    // 3 secondary-slice flights (more expensive than all 15 primary flights)
    const secondaryFlights: FlightOption[] = [
      makeFlight("flt_sec_1", {
        departureDate: "2027-05-18",
        returnDate: "2027-05-22",
        outboundArrivalTime: "2027-05-18T13:00:00+01:00",
        stops: 1,
        totalPrice: 410,
      }),
      makeFlight("flt_sec_2", {
        departureDate: "2027-05-18",
        returnDate: "2027-05-22",
        outboundArrivalTime: "2027-05-18T13:00:00+01:00",
        stops: 1,
        totalPrice: 430,
      }),
      makeFlight("flt_sec_3", {
        departureDate: "2027-05-24",
        returnDate: "2027-05-28",
        outboundArrivalTime: "2027-05-24T13:00:00+01:00",
        stops: 1,
        totalPrice: 450,
      }),
    ];

    // 14 primary stays + 2 secondary stays + 15 activities
    const primaryStays: StayOption[] = Array.from({ length: 14 }, (_, idx) =>
      makeStay(`stay_p_${idx + 1}`, {
        checkIn: "2027-05-11",
        checkOut: "2027-05-15",
        totalPrice: 300 + idx * 25,
        rating: idx === 13 ? 9.9 : 8.0, // last expensive one is highest rated
        reviewCount: 500,
      })
    );
    const secondaryStays: StayOption[] = [
      makeStay("stay_sec_1", {
        checkIn: "2027-05-18",
        checkOut: "2027-05-22",
        totalPrice: 700,
        rating: 8.6,
      }),
      makeStay("stay_sec_2", {
        checkIn: "2027-05-24",
        checkOut: "2027-05-28",
        totalPrice: 710,
        rating: 8.7,
      }),
    ];

    const activities: ActivityOption[] = Array.from({ length: 15 }, (_, idx) =>
      makeActivity(`act_${idx + 1}`, {
        estimatedPrice: 15 + idx * 5,
        weatherFriendly: idx % 2 === 0 ? "indoor" : "outdoor",
        category: idx === 14 ? "food" : "sightseeing",
      })
    );

    const result = filterAndScoreCandidates({
      intent,
      flights: [...primaryFlights, directPrimaryFlight, ...secondaryFlights],
      stays: [...primaryStays, ...secondaryStays],
      activities,
    });

    expect(result.feasibleFlights).toHaveLength(12);
    expect(result.feasibleStays).toHaveLength(12);
    expect(result.feasibleActivities).toHaveLength(12);

    const keptFlightIds = result.feasibleFlights.map((f) => f.id);
    // Keeps cheapest overall + fewest-stops overall
    expect(keptFlightIds).toContain("flt_p_1");
    expect(keptFlightIds).toContain("flt_p_direct");

    // Preserves at least 2 flights from secondary date slices
    const keptSecondaryFlights = result.feasibleFlights.filter(
      (f) => f.departureDate !== "2027-05-11"
    );
    expect(keptSecondaryFlights.length).toBeGreaterThanOrEqual(2);

    // Every kept secondary flight has a matching stay & aligned pair
    for (const secFlight of keptSecondaryFlights) {
      expect(
        result.alignedPairs.some((p) => p.flightId === secFlight.id)
      ).toBe(true);
    }

    // Preserves cheapest stay and highest-rated stay
    const keptStayIds = result.feasibleStays.map((s) => s.id);
    expect(keptStayIds).toContain("stay_p_1");
    expect(keptStayIds).toContain("stay_p_14");
  });

  it("ranks aligned pairs by stay quality vs cost according to budget priority", () => {
    const flight = makeFlight("flt_1", { totalPrice: 250 });
    // Cheap but poorly reviewed and far out vs. a little dearer, excellent and central.
    const budgetMotel = makeStay("stay_motel", {
      totalPrice: 380,
      rating: 7.1,
      reviewCount: 40,
      stars: 2,
      distanceKm: 7.5,
    });
    const centralHotel = makeStay("stay_central", {
      totalPrice: 520,
      rating: 9.4,
      reviewCount: 3200,
      stars: 4,
      distanceKm: 0.6,
    });

    const rank = (priority: "cheapest" | "balanced" | "comfort") =>
      filterAndScoreCandidates({
        intent: makeIntent({ budget: { currency: "EUR", hardMax: 2000, priority } }),
        flights: [flight],
        stays: [budgetMotel, centralHotel],
        activities: [],
      }).alignedPairs.map((p) => p.stayId);

    expect(rank("balanced")).toEqual(["stay_central", "stay_motel"]);
    expect(rank("comfort")).toEqual(["stay_central", "stay_motel"]);
    expect(rank("cheapest")).toEqual(["stay_motel", "stay_central"]);
  });

  it("orders activities by matched interests, then notability", () => {
    const result = filterAndScoreCandidates({
      intent: makeIntent({ activities: { tags: ["beach"] } }),
      flights: [makeFlight("flt_1")],
      stays: [makeStay("stay_1")],
      activities: [
        makeActivity("act_plaque", { relevanceScore: 1.2, estimatedPrice: 0, matchedInterests: [] }),
        makeActivity("act_castle", { relevanceScore: 9.1, estimatedPrice: 12, matchedInterests: [] }),
        makeActivity("act_beach", { relevanceScore: 4.0, estimatedPrice: 0, matchedInterests: ["beach"] }),
      ],
    });

    expect(result.feasibleActivities.map((a) => a.id)).toEqual([
      "act_beach",
      "act_castle",
      "act_plaque",
    ]);
  });
});
