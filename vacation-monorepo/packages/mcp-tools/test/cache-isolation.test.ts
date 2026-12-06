import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { searchFlights } from "../src/providers/duffel.js";
import { searchActivities } from "../src/providers/geoapify.js";
import { searchStays } from "../src/providers/liteapi.js";

const { entries, get, set, fetchJson } = vi.hoisted(() => {
  const entries = new Map<string, unknown>();
  return {
    entries,
    get: vi.fn(async (key: string) => entries.get(key)),
    set: vi.fn(async (key: string, value: unknown, _options: { ex: number }) => {
      entries.set(key, value);
    }),
    fetchJson: vi.fn(),
  };
});

vi.mock("@upstash/redis", () => ({ Redis: { fromEnv: () => ({ get, set }) } }));
vi.mock("../src/lib/http.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../src/lib/http.js")>(),
  fetchJsonWithTimeout: fetchJson,
}));

const sibiu = { city: "Sibiu", airport: "SBZ", lat: 45.79 };
const alba = { city: "Alba Iulia", airport: "CLJ", lat: 46.07 };
const departureDate = "2027-05-10";
const returnDate = "2027-05-14";
const stay = { countryCode: "RO", checkIn: departureDate, checkOut: returnDate, adults: 2 };
const flight = { originIata: "OTP", departureDate, returnDate, adults: 2 };

beforeEach(() => {
  entries.clear();
  get.mockReset().mockImplementation(async (key) => entries.get(key));
  set.mockReset().mockImplementation(async (key, value) => {
    entries.set(key, value);
  });
  vi.stubEnv("UPSTASH_REDIS_REST_URL", "https://cache.example.test");
  vi.stubEnv("UPSTASH_REDIS_REST_TOKEN", "test-token");
  vi.stubEnv("DUFFEL_ACCESS_TOKEN", "duffel_test_dummy");
  vi.stubEnv("LITEAPI_API_KEY", "test-token");
  vi.stubEnv("GEOAPIFY_API_KEY", "test-token");
  fetchJson.mockReset();
  fetchJson.mockImplementation(async (url: string, init: RequestInit) => {
    const { hostname, pathname, searchParams } = new URL(url);
    if (hostname === "geocoding-api.open-meteo.com") {
      const name = searchParams.get("name");
      const location = name?.toLowerCase() === "sibiu" ? sibiu : alba;
      return { results: [{ name, latitude: location.lat, longitude: 24, country_code: "RO", timezone: "Europe/Bucharest" }] };
    }
    if (hostname === "api.geoapify.com") {
      const lat = Number(searchParams.get("filter")?.split(",")[1]);
      const { city } = lat === sibiu.lat ? sibiu : alba;
      return { features: [{ properties: { place_id: city, name: `${city} Museum`, lat, lon: 24 } }] };
    }
    if (pathname.endsWith("/data/hotels")) {
      const city = searchParams.get("cityName");
      return { data: [{ id: city, name: `${city} Hotel`, city, hotelDescription: "Quiet with a pool" }] };
    }
    const body = JSON.parse(String(init.body));
    if (pathname.endsWith("/hotels/rates")) {
      return { data: body.hotelIds.map((id: string) => ({
        hotelId: id,
        roomTypes: [{ offerId: id, rates: [{ retailRate: { total: [{ currency: body.currency, amount: 240 }] } }] }],
      })) };
    }
    if (hostname === "api.duffel.com") {
      const [outbound, inbound] = body.data.slices;
      return { data: { offers: [{
        id: outbound.destination,
        owner: { name: "Test Airline", iata_code: "BA" },
        total_amount: "120",
        total_currency: "EUR",
        slices: [outbound.departure_date, inbound?.departure_date ?? returnDate].map((date) => ({
          duration: "PT2H",
          segments: [{ departing_at: `${date}T10:00:00`, arriving_at: `${date}T12:00:00` }],
        })),
      }] } };
    }
    throw new Error(`Unexpected mocked upstream: ${hostname}${pathname}`);
  });
});

afterEach(() => vi.unstubAllEnvs());

async function search({ city, airport }: typeof sibiu, cached: boolean) {
  const [stays, flights, activities] = await Promise.all([
    searchStays({ ...stay, cityName: city }),
    searchFlights({ ...flight, destinationIata: airport }),
    searchActivities({ cityName: city }),
  ]);
  expect([stays.cached, flights.cached, activities.cached]).toEqual([cached, cached, cached]);
  expect(stays.data[0]?.name).toBe(`${city} Hotel`);
  expect(flights.data[0]?.destinationIata).toBe(airport);
  expect(activities.data[0]?.name).toBe(`${city} Museum`);
}

describe("destination cache isolation", () => {
  it.each([[sibiu, alba], [alba, sibiu]])("isolates destinations in either search order", async (first, second) => {
    await search(first, false);
    await search(second, false);
    const calls = fetchJson.mock.calls.length;
    await search(first, true);
    await search(second, true);
    expect(fetchJson).toHaveBeenCalledTimes(calls);
    for (const namespace of ["liteapi:stays:", "duffel:flights:", "geoapify:activities:"]) {
      const keys = [...entries.keys()].filter((key) => key.startsWith(namespace));
      expect(keys).toHaveLength(2);
      expect(keys[0]).not.toBe(keys[1]);
    }
  });

  it("isolates concurrent destination searches", async () => {
    await Promise.all([search(sibiu, false), search(alba, false)]);
    await Promise.all([search(sibiu, true), search(alba, true)]);
  });

  it("only reuses flight offers when two cities share an otherwise identical airport route", async () => {
    await search(sibiu, false);
    const [stays, flights, activities] = await Promise.all([
      searchStays({ ...stay, cityName: alba.city }),
      searchFlights({ ...flight, destinationIata: sibiu.airport }),
      searchActivities({ cityName: alba.city }),
    ]);
    expect([stays.cached, flights.cached, activities.cached]).toEqual([false, true, false]);
    expect(stays.data[0]?.name).toBe("Alba Iulia Hotel");
    expect(flights.data[0]?.destinationIata).toBe("SBZ");
    expect(activities.data[0]?.name).toBe("Alba Iulia Museum");
  });

  it("distinguishes stay dates, occupancy, currency, budget, limit and ordered preferences", async () => {
    const input = { ...stay, cityName: sibiu.city, preferences: ["quiet", "pool"] as const };
    const base = { ...input, preferences: [...input.preferences] };
    expect((await searchStays(base)).data[0]?.matchedPreferences).toEqual(["quiet", "pool"]);
    for (const variant of [
      { checkIn: "2027-05-11" }, { checkOut: "2027-05-15" }, { adults: 3 }, { childrenAges: [8] },
      { currency: "USD" }, { maxBudgetTotal: 500 }, { maxResults: 4 }, { countryCode: "GB" },
      { preferences: ["pool", "quiet"] as const },
    ]) {
      const result = await searchStays({ ...base, ...variant, preferences: [...(variant.preferences ?? base.preferences)] });
      expect(result.cached).toBe(false);
    }
    const reversed = await searchStays({ ...base, preferences: ["pool", "quiet"] });
    expect(reversed.cached).toBe(true);
    expect(reversed.data[0]?.matchedPreferences).toEqual(["pool", "quiet"]);
    expect((await searchStays({ ...base, preferences: ["quiet", "quiet", "pool"] })).cached).toBe(true);
  });

  it("distinguishes flight dates, route, cabin, passengers and result limit", async () => {
    const base = { ...flight, destinationIata: sibiu.airport };
    expect((await searchFlights(base)).cached).toBe(false);
    for (const variant of [
      { originIata: "LHR" }, { departureDate: "2027-05-11" }, { returnDate: "2027-05-15" },
      { adults: 3 }, { childrenAges: [8] }, { cabinClass: "business" as const }, { maxResults: 1 },
    ]) {
      expect((await searchFlights({ ...base, ...variant })).cached).toBe(false);
    }
    expect((await searchFlights({ ...base, originIata: "otp", cabinClass: "economy", maxResults: 15 })).cached).toBe(true);
  });

  it("distinguishes activity radius, effective categories and result limit", async () => {
    const base = { cityName: sibiu.city, tags: ["food"] };
    expect((await searchActivities(base)).cached).toBe(false);
    // Same city, same resolved interests and the default limit share a key.
    expect((await searchActivities({ ...base, cityName: " SIBIU ", tags: [" Food "], maxResults: 15 })).cached).toBe(true);
    for (const variant of [{ tags: ["museum"] }, { radiusMeters: 3000 }, { maxResults: 3 }]) {
      expect((await searchActivities({ ...base, ...variant })).cached).toBe(false);
    }
  });

  it("falls back to the providers when Redis reads and writes fail", async () => {
    get.mockRejectedValue(new Error("Redis unavailable"));
    set.mockRejectedValue(new Error("Redis unavailable"));
    await search(alba, false);
    expect(entries.size).toBe(0);
    // Stays, hotel catalog, flights and activities, plus the city geocode,
    // which stays (distance from the centre) and activities each look up.
    expect(set).toHaveBeenCalledTimes(6);
  });

  it("does not cache failed or empty provider responses", async () => {
    fetchJson.mockRejectedValueOnce(new Error("Duffel unavailable"));
    const input = { ...flight, destinationIata: sibiu.airport };
    await expect(searchFlights(input)).rejects.toThrow("Duffel unavailable");
    fetchJson.mockResolvedValueOnce({ data: { offers: [] } });
    expect((await searchFlights(input)).data).toEqual([]);
    expect(set).not.toHaveBeenCalled();
    expect((await searchFlights(input)).cached).toBe(false);
    expect((await searchFlights(input)).cached).toBe(true);
  });
});
