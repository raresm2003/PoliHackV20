import type { VacationIntent } from "@vacation/contracts";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockGenerateStructured } = vi.hoisted(() => ({
  mockGenerateStructured: vi.fn(),
}));

vi.mock("../../llm/client.js", () => ({
  generateStructured: mockGenerateStructured,
}));

import {
  planIntentAndWindows,
  type CandidateDestination,
  type PriceWindowPoint,
  type TravelToolProvider,
  type WeatherDay,
} from "../intentPlanner.js";

function build21DayDates(startIso = "2027-05-10"): string[] {
  const [y, m, d] = startIso.split("-").map(Number);
  const baseMs = Date.UTC(y!, m! - 1, d!);
  return Array.from({ length: 21 }, (_, idx) =>
    new Date(baseMs + idx * 86_400_000).toISOString().slice(0, 10)
  );
}

function diffUtcDays(startIso: string, endIso: string): number {
  const [sy, sm, sd] = startIso.split("-").map(Number);
  const [ey, em, ed] = endIso.split("-").map(Number);
  return Math.round(
    (Date.UTC(ey!, em! - 1, ed!) - Date.UTC(sy!, sm! - 1, sd!)) / 86_400_000
  );
}

describe("planIntentAndWindows", () => {
  const lisbon: CandidateDestination = {
    city: "Lisbon",
    country: "Portugal",
    iataCode: "LIS",
    lat: 38.7223,
    lng: -9.1393,
  };

  const valencia: CandidateDestination = {
    city: "Valencia",
    country: "Spain",
    iataCode: "VLC",
    lat: 39.4699,
    lng: -0.3763,
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns 2-3 valid slices inside a 21-day window for tripLengthDays { min: 3, max: 5 }", async () => {
    const windowDays = build21DayDates("2027-05-10");
    const windowStart = windowDays[0]!;
    const windowEnd = windowDays[windowDays.length - 1]!;

    const mergedIntent: VacationIntent = {
      location: {
        mode: "flexible",
        queries: ["sunny coastal city"],
        originIata: "OTP",
        maxFlightHours: 5,
      },
      period: {
        mode: "window",
        startDate: windowStart,
        endDate: windowEnd,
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
      activities: { tags: ["coast", "food"] },
    };

    mockGenerateStructured.mockResolvedValueOnce({
      intent: mergedIntent,
      candidateDestinations: [lisbon, valencia],
    });

    const tools: TravelToolProvider = {
      getPriceWindow: vi.fn(async ({ destinationIata }) => {
        return windowDays.map((date, idx): PriceWindowPoint => {
          // Make May 11-15 in Lisbon clearly cheapest (days index 1..5)
          if (destinationIata === "LIS" && idx >= 1 && idx <= 5) {
            return { date, price: 140, currency: "EUR" };
          }
          // Make May 22-26 in Valencia moderately cheap (days index 12..16)
          if (destinationIata === "VLC" && idx >= 12 && idx <= 16) {
            return { date, price: 195, currency: "EUR" };
          }
          return {
            date,
            price: destinationIata === "LIS" ? 310 : 340,
            currency: "EUR",
          };
        });
      }),
      getWeather: vi.fn(async ({ lat }) => {
        const isLisbon = Math.abs(lat - lisbon.lat) < 0.1;
        return windowDays.map((date, idx): WeatherDay => {
          if (isLisbon && idx >= 1 && idx <= 5) {
            return { date, avgTempC: 23, rainChancePct: 5 };
          }
          if (!isLisbon && idx >= 12 && idx <= 16) {
            return { date, avgTempC: 24, rainChancePct: 10 };
          }
          return { date, avgTempC: 19, rainChancePct: 55 };
        });
      }),
    };

    const progressMessages: string[] = [];
    const result = await planIntentAndWindows({
      formIntent: {
        location: mergedIntent.location,
        period: mergedIntent.period,
        party: mergedIntent.party,
        budget: mergedIntent.budget,
      },
      userMessage: "Prefer somewhere coastal with great food",
      tools,
      onProgress: (msg) => progressMessages.push(msg),
    });

    expect(tools.getPriceWindow).toHaveBeenCalledTimes(2);
    expect(tools.getWeather).toHaveBeenCalledTimes(2);
    expect(result.candidateDestinations).toHaveLength(2);
    expect(result.slices.length).toBeGreaterThanOrEqual(2);
    expect(result.slices.length).toBeLessThanOrEqual(3);

    for (const slice of result.slices) {
      expect(slice.startDate >= windowStart).toBe(true);
      expect(slice.endDate <= windowEnd).toBe(true);
      const length = diffUtcDays(slice.startDate, slice.endDate);
      expect(length).toBeGreaterThanOrEqual(3);
      expect(length).toBeLessThanOrEqual(5);
      expect(slice.estimatedFlightPrice).toBeGreaterThan(0);
      expect(slice.rainChancePct).toBeGreaterThanOrEqual(0);
      expect(slice.rainChancePct).toBeLessThanOrEqual(100);
      expect(typeof slice.score).toBe("number");
    }

    // Scores should be strictly descending or non-increasing
    for (let i = 1; i < result.slices.length; i += 1) {
      expect(result.slices[i - 1]!.score).toBeGreaterThanOrEqual(
        result.slices[i]!.score
      );
    }

    // #1 slice should capture Lisbon's cheap & dry May 11-15 window
    const best = result.slices[0]!;
    expect(best.destination.iataCode).toBe("LIS");
    expect(best.startDate).toBe("2027-05-11");
    expect(best.estimatedFlightPrice).toBe(140);
    expect(best.rainChancePct).toBe(5);
    expect(result.windowRationale).toContain("Lisbon");
    expect(result.windowRationale).toContain(best.startDate);
    expect(progressMessages.length).toBeGreaterThanOrEqual(2);
  });

  it("favors weekend-covering slices when preferWeekends is true", async () => {
    const windowDays = build21DayDates("2027-05-10"); // 2027-05-10 is a Monday
    const windowStart = windowDays[0]!;
    const windowEnd = windowDays[windowDays.length - 1]!;

    const mergedIntent: VacationIntent = {
      location: { mode: "exact", queries: ["Lisbon"], originIata: "OTP" },
      period: {
        mode: "window",
        startDate: windowStart,
        endDate: windowEnd,
        tripLengthDays: { min: 3, max: 3 },
        preferWeekends: true,
      },
      party: { adults: 2 },
      budget: { currency: "EUR", priority: "balanced" },
      activities: {},
    };

    mockGenerateStructured.mockResolvedValueOnce({
      intent: mergedIntent,
      candidateDestinations: [lisbon],
    });

    const tools: TravelToolProvider = {
      getPriceWindow: vi.fn(async () =>
        windowDays.map((date) => ({ date, price: 200, currency: "EUR" }))
      ),
      getWeather: vi.fn(async () =>
        windowDays.map((date) => ({
          date,
          tempMinC: 18,
          tempMaxC: 24,
          rainChancePct: 10,
        }))
      ),
    };

    const result = await planIntentAndWindows({
      formIntent: mergedIntent,
      tools,
    });

    expect(result.slices.length).toBe(3);
    const best = result.slices[0]!;
    const bestDays: number[] = [];
    for (let i = 0; i <= diffUtcDays(best.startDate, best.endDate); i += 1) {
      const [y, m, d] = best.startDate.split("-").map(Number);
      bestDays.push(new Date(Date.UTC(y!, m! - 1, d! + i)).getUTCDay());
    }
    // Covers both Saturday (6) and Sunday (0)
    expect(bestDays).toContain(6);
    expect(bestDays).toContain(0);
    expect(result.windowRationale).toContain("weekend");
  });

  it("returns the single requested date range immediately when period.mode is exact", async () => {
    const exactIntent: VacationIntent = {
      location: { mode: "exact", queries: ["Lisbon"], originIata: "OTP" },
      period: {
        mode: "exact",
        startDate: "2027-06-04",
        endDate: "2027-06-08",
      },
      party: { adults: 2 },
      budget: { currency: "EUR", hardMax: 1200, priority: "balanced" },
      activities: {},
    };

    mockGenerateStructured.mockResolvedValueOnce({
      intent: exactIntent,
      candidateDestinations: [lisbon],
    });

    const tools: TravelToolProvider = {
      getPriceWindow: vi.fn(),
      getWeather: vi.fn(),
    };

    const result = await planIntentAndWindows({
      formIntent: exactIntent,
      tools,
    });

    expect(tools.getPriceWindow).not.toHaveBeenCalled();
    expect(tools.getWeather).not.toHaveBeenCalled();
    expect(result.slices).toHaveLength(1);
    expect(result.slices[0]).toMatchObject({
      destination: lisbon,
      startDate: "2027-06-04",
      endDate: "2027-06-08",
    });
    expect(result.windowRationale).toContain("2027-06-04");
    expect(result.windowRationale).toContain("2027-06-08");
  });

  it("preserves explicit form numbers when no userMessage is provided even if LLM drifts", async () => {
    const formIntent: Partial<VacationIntent> = {
      location: { mode: "exact", queries: ["Lisbon"], originIata: "OTP" },
      period: {
        mode: "exact",
        startDate: "2027-07-01",
        endDate: "2027-07-05",
      },
      party: { adults: 4 },
      budget: { currency: "EUR", hardMax: 2500, priority: "comfort" },
    };

    // Simulate LLM drifting adults and hardMax
    mockGenerateStructured.mockResolvedValueOnce({
      intent: {
        location: { mode: "exact", queries: ["Lisbon"], originIata: "LHR" },
        period: {
          mode: "exact",
          startDate: "2027-07-02",
          endDate: "2027-07-06",
        },
        party: { adults: 2 },
        budget: { currency: "USD", hardMax: 1800, priority: "comfort" },
        activities: {},
      },
      candidateDestinations: [lisbon],
    });

    const tools: TravelToolProvider = {
      getPriceWindow: vi.fn(),
      getWeather: vi.fn(),
    };

    const result = await planIntentAndWindows({ formIntent, tools });

    expect(result.intent.party.adults).toBe(4);
    expect(result.intent.budget.hardMax).toBe(2500);
    expect(result.intent.budget.currency).toBe("EUR");
    expect(result.intent.period.startDate).toBe("2027-07-01");
    expect(result.intent.period.endDate).toBe("2027-07-05");
    expect(result.intent.location.originIata).toBe("OTP");
  });
});
