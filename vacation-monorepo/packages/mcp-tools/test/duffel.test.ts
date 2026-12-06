import { setTimeout as delay } from "node:timers/promises";
import { FlightOptionSchema } from "@vacation/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { scanFlightPriceWindow, searchFlights } from "../src/providers/duffel.js";

const route = { originIata: "LHR", destinationIata: "DXB", adults: 2 };
const dates = { departureDate: "2027-03-26", returnDate: "2027-03-29" };
const window = { ...route, windowStart: "2027-03-26", windowEnd: "2027-04-14", tripLengthDays: 3 };

function offer(id: string, {
  airline = "BA",
  amount = "250.50",
  currency = "GBP",
  departureTime = "08:10:00",
  outboundDuration = "PT2H45M",
  returnDuration = "PT3H",
} = {}) {
  return {
    id,
    owner: { name: `${airline} Airways`, iata_code: airline },
    total_amount: amount,
    total_currency: currency,
    slices: [
      {
        duration: outboundDuration,
        segments: [{ departing_at: `2027-03-26T${departureTime}`, arriving_at: "2027-03-26T12:10:00" }],
      },
      {
        duration: returnDuration,
        segments: [{ departing_at: "2027-03-29T09:00:00", arriving_at: "2027-03-29T12:00:00" }],
      },
    ],
  };
}

interface OfferRequest {
  passengers: ({ type: "adult" } | { age: number })[];
  slices: { origin: string; destination: string; departure_date: string }[];
  cabin_class: string;
}

function respondWithOffers(offers: unknown[] = []) {
  return Response.json({ data: { offers } });
}

function mockFetch(respond: (data: OfferRequest) => Response | Promise<Response>) {
  const entries = new Map<string, string>();
  const cacheWrites: { key: string; ttl: number }[] = [];
  const requests = vi.fn((_url: string, _init: RequestInit, data: OfferRequest) => respond(data));

  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    if (new URL(url).hostname === "cache.example.test") {
      const handleCommand = ([command, key, value, expiry, ttl]: [string, string, string, string, number]) => {
        if (command.toLowerCase() === "get") return { result: entries.get(key) ?? null };
        expect(command.toLowerCase()).toBe("set");
        expect(expiry.toLowerCase()).toBe("ex");
        entries.set(key, value);
        cacheWrites.push({ key, ttl });
        return { result: "OK" };
      };
      return Response.json(Array.isArray(body[0]) ? body.map(handleCommand) : handleCommand(body));
    }
    return requests(url, init, body.data);
  });

  return { requests, cacheWrites };
}

beforeEach(() => {
  vi.stubEnv("DUFFEL_ACCESS_TOKEN", "test-token");
  vi.stubEnv("UPSTASH_REDIS_REST_URL", "https://cache.example.test");
  vi.stubEnv("UPSTASH_REDIS_REST_TOKEN", "test-cache-token");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("searchFlights", () => {
  it("logs Duffel validation codes and known fields without exposing the response body", async () => {
    const { requests, cacheWrites } = mockFetch(() => Response.json({
      errors: [
        { code: "invalid_date", source: { pointer: "/slices/0/departure_date" }, message: "private details" },
        { code: "validation_required", source: { pointer: "/unexpected/private-value" } },
      ],
      meta: { request_id: "private-value" },
    }, { status: 422 }));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      await expect(searchFlights({ ...route, ...dates })).rejects.toThrow("Upstream request failed with HTTP 422.");
      expect(warn).toHaveBeenCalledExactlyOnceWith(
        "[Duffel] HTTP 422 invalid_date field=/slices/0/departure_date, validation_required",
      );
      expect(requests).toHaveBeenCalledTimes(1);
      expect(cacheWrites).toEqual([]);
    } finally {
      warn.mockRestore();
    }
  });

  it("posts a round trip and normalizes both legs against the flight contract", async () => {
    const raw = offer("off_connected", { returnDuration: "P1DT3H15M" });
    raw.slices[0]!.segments.push({ departing_at: "2027-03-26T13:00:00", arriving_at: "2027-03-26T15:00:00" });
    raw.slices[1]!.segments.push(
      { departing_at: "2027-03-29T14:00:00", arriving_at: "2027-03-29T17:00:00" },
      { departing_at: "2027-03-30T06:00:00", arriving_at: "2027-03-30T12:15:00" },
    );
    const { requests } = mockFetch(() => respondWithOffers([raw, { ...raw, total_amount: " " }, null]));
    const result = await searchFlights({ ...route, ...dates, childrenAges: [5, 12], cabinClass: "premium_economy" });

    expect(requests).toHaveBeenCalledExactlyOnceWith(
      "https://api.duffel.com/air/offer_requests?return_offers=true",
      expect.objectContaining({
        method: "POST",
        headers: {
          "Duffel-Version": "v2",
          "Authorization": "Bearer test-token",
          "Content-Type": "application/json",
          "Accept-Encoding": "gzip",
        },
      }),
      {
        passengers: [{ type: "adult" }, { type: "adult" }, { age: 5 }, { age: 12 }],
        slices: [
          { origin: "LHR", destination: "DXB", departure_date: dates.departureDate },
          { origin: "DXB", destination: "LHR", departure_date: dates.returnDate },
        ],
        cabin_class: "premium_economy",
      },
    );
    expect(result.cached).toBe(false);
    expect(result.latencyMs).toBeGreaterThanOrEqual(0);
    expect(result.data).toEqual([{
      id: "off_connected",
      provider: "duffel_sandbox",
      airlineName: "BA Airways",
      airlineCode: "BA",
      originIata: "LHR",
      destinationIata: "DXB",
      ...dates,
      outboundDepartureTime: "2027-03-26T08:10:00",
      outboundArrivalTime: "2027-03-26T15:00:00",
      returnDepartureTime: "2027-03-29T09:00:00",
      returnArrivalTime: "2027-03-30T12:15:00",
      stops: 2,
      durationMinutes: 1635, // longer leg: P1DT3H15M return vs PT2H45M outbound
      totalPrice: 250.5,
      currency: "GBP",
    }]);
    expect(FlightOptionSchema.safeParse(result.data[0]).success).toBe(true);
  });

  it("keeps the best offer per departure hour and stop count, caps results and caches by request", async () => {
    const connecting = offer("connecting", { amount: "375" });
    connecting.slices[1]!.segments.push({ departing_at: "2027-03-29T13:00:00", arriving_at: "2027-03-29T15:00:00" });
    const { requests, cacheWrites } = mockFetch(() => respondWithOffers([
      offer("slow-cheapest", { airline: "EK", amount: "100", outboundDuration: "PT20H" }),
      offer("duplicate", { amount: "220", departureTime: "08:50:00" }),
      offer("balanced", { amount: "170" }),
      connecting,
      ...Array.from({ length: 15 }, (_, index) => offer(`other-${index}`, { airline: `A${index}`, amount: "500" })),
    ]));

    const params = { ...route, ...dates };
    const full = await searchFlights(params);
    expect(full.data).toHaveLength(15);
    expect(full.data.slice(0, 3).map(({ id }) => id)).toEqual(["balanced", "slow-cheapest", "connecting"]);
    expect(full.data.some(({ id }) => id === "duplicate")).toBe(false);
    const limited = await searchFlights({ ...params, maxResults: 2 });
    expect(limited.data).toEqual(full.data.slice(0, 2));
    const hit = await searchFlights({ ...params, maxResults: 2 });
    expect(hit).toMatchObject({ cached: true, data: limited.data });
    expect(requests).toHaveBeenCalledTimes(2);
    expect(cacheWrites.map(({ ttl }) => ttl)).toEqual([900, 900]);
    expect(cacheWrites[0]?.key).not.toBe(cacheWrites[1]?.key);
  });
});

describe("scanFlightPriceWindow", () => {
  it("scans five evenly spaced round trips at concurrency three and ranks successful samples by price", async () => {
    let active = 0;
    let peak = 0;
    const connecting = offer("cheap", { amount: "125", airline: "EK", outboundDuration: "PT16H" });
    connecting.slices[0]!.segments.push({ departing_at: "2027-03-26T13:00:00", arriving_at: "2027-03-26T15:00:00" });
    const { requests } = mockFetch(async ({ slices }) => {
      active++;
      peak = Math.max(peak, active);
      await delay(10);
      active--;
      switch (slices[0]?.departure_date) {
        case "2027-03-26": return respondWithOffers([offer("direct", { amount: "180" }), connecting]);
        case "2027-03-30": return new Response("failed", { status: 400 });
        case "2027-04-03": return respondWithOffers([offer("later", { amount: "150" })]);
        case "2027-04-07": return respondWithOffers();
        default: return respondWithOffers([{ ...connecting, total_amount: "99" }]);
      }
    });

    const result = await scanFlightPriceWindow(window);
    expect(peak).toBe(3);
    expect(requests.mock.calls.map(([, , request]) => request.slices.map((slice) => slice.departure_date))).toEqual([
      ["2027-03-26", "2027-03-29"],
      ["2027-03-30", "2027-04-02"],
      ["2027-04-03", "2027-04-06"],
      ["2027-04-07", "2027-04-10"],
      ["2027-04-11", "2027-04-14"],
    ]);
    expect(result).toEqual([
      { departureDate: "2027-04-11", returnDate: "2027-04-14", minPrice: 99, currency: "GBP", directAvailable: false, sampleOfferCount: 1 },
      { ...dates, minPrice: 125, currency: "GBP", directAvailable: true, sampleOfferCount: 2 },
      { departureDate: "2027-04-03", returnDate: "2027-04-06", minPrice: 150, currency: "GBP", directAvailable: true, sampleOfferCount: 1 },
    ]);
  });

  it("favours nearby Thu–Sun and Fri–Mon pairs deterministically", async () => {
    const { requests } = mockFetch(() => respondWithOffers());
    const params = { ...window, windowStart: "2027-01-04", windowEnd: "2027-02-08", preferWeekends: true };
    const pairs = () => requests.mock.calls.map(([, , request]) => request.slices.map((slice) => slice.departure_date));
    await scanFlightPriceWindow(params);
    expect(pairs()).toEqual([
      ["2027-01-07", "2027-01-10"],
      ["2027-01-14", "2027-01-17"],
      ["2027-01-21", "2027-01-24"],
      ["2027-01-28", "2027-01-31"],
      ["2027-02-05", "2027-02-08"],
    ]);
    const first = pairs();
    requests.mockClear();
    await scanFlightPriceWindow(params);
    expect(pairs()).toEqual(first);
  });

  it("handles windows that fit one trip or no trips without duplicate requests", async () => {
    const { requests } = mockFetch(() => respondWithOffers());
    expect(await scanFlightPriceWindow({ ...window, windowEnd: "2027-03-29", preferWeekends: true })).toEqual([]);
    expect(requests).toHaveBeenCalledTimes(1);
    expect(await scanFlightPriceWindow({ ...window, windowEnd: "2027-03-28" })).toEqual([]);
    expect(await scanFlightPriceWindow({ ...window, windowStart: "2027-02-30" })).toEqual([]);
    expect(requests).toHaveBeenCalledTimes(1);
  });

  it("returns the fallback flag when all searches fail and distinguishes an empty successful response", async () => {
    const { requests } = mockFetch(() => new Response("private upstream details", { status: 401 }));
    await expect(scanFlightPriceWindow(window)).resolves.toEqual({ fallback: true, error: "DUFFEL_UNAVAILABLE" });
    expect(requests).toHaveBeenCalledTimes(5);

    requests.mockImplementationOnce(() => respondWithOffers());
    await expect(scanFlightPriceWindow(window)).resolves.toEqual([]);
  });
});
