import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { ActivityOptionSchema, FlightOptionSchema, StayOptionSchema } from "@vacation/contracts";
import { z } from "zod";

const endpoint = new URL("http://localhost:4001/mcp");
const expectedTools = [
  "search_flights",
  "scan_flight_price_window",
  "search_stays",
  "check_stay_rate",
  "get_weather_window",
  "search_activities",
] as const;
type ToolName = (typeof expectedTools)[number];

const route = { originIata: "LHR", destinationIata: "LIS", adults: 2 };
const flights = { ...route, departureDate: "2027-01-14", returnDate: "2027-01-18" };
const stays = {
  cityName: "Lisbon",
  countryCode: "PT",
  checkIn: flights.departureDate,
  checkOut: flights.returnDate,
  adults: 2,
};
const activities = { cityName: "Lisbon", tags: ["food", "hiking"] };
const lisbonCoordinates = { lat: 38.72, lng: -9.14 };
const dataEnvelope = z.object({ data: z.array(z.unknown()) });

const client = new Client({ name: "verify-mcp-e2e", version: "1.0.0" });
const results: { check: string; status: "PASS" | "FAIL"; latencyMs: string }[] = [];

async function check<T>(name: string, run: () => Promise<T>): Promise<T | undefined> {
  const start = performance.now();
  try {
    const result = await run();
    results.push({ check: name, status: "PASS", latencyMs: (performance.now() - start).toFixed(2) });
    return result;
  } catch (error) {
    results.push({ check: name, status: "FAIL", latencyMs: (performance.now() - start).toFixed(2) });
    console.error(`FAIL ${name}`, error);
    return undefined;
  }
}

async function callTool(name: ToolName, args: Record<string, unknown>) {
  const start = performance.now();
  const result = await client.callTool({ name, arguments: args }, undefined, { timeout: 120_000 });
  const latencyMs = performance.now() - start;
  assert(!result.isError, `MCP returned isError: ${JSON.stringify(result.content ?? result)}`);
  assert(Array.isArray(result.content), "Expected MCP content");
  const [content] = result.content;
  assert(content?.type === "text", "Expected a JSON text result");
  const payload: unknown = JSON.parse(content.text);
  return { payload, resultBytes: Buffer.byteLength(JSON.stringify(result), "utf8"), latencyMs };
}

async function verifyFlights() {
  const { payload, resultBytes, latencyMs } = await callTool("search_flights", flights);
  const { data, cached } = dataEnvelope.extend({ cached: z.boolean() }).parse(payload);
  data.forEach((item) => FlightOptionSchema.parse(item));
  assert(resultBytes < 25_000, `Expected a tool result under 25,000 bytes, received ${resultBytes}`);
  assert(data.length <= 15, `Expected at most 15 flight options, received ${data.length}`);
  return { cached, latencyMs };
}

async function verifyStays() {
  const { payload } = await callTool("search_stays", stays);
  dataEnvelope.parse(payload).data.forEach((item) => StayOptionSchema.parse(item));
}

async function verifyWeather(date: string, expectedSeasonal: boolean) {
  const { payload } = await callTool("get_weather_window", {
    cityName: "Lisbon",
    startDate: date,
    endDate: date,
  });
  const { isSeasonalEstimate } = z.object({ isSeasonalEstimate: z.boolean() }).parse(payload);
  assert.equal(isSeasonalEstimate, expectedSeasonal, `Expected isSeasonalEstimate=${expectedSeasonal} for ${date}`);
}

async function verifyActivities() {
  const { payload } = await callTool("search_activities", activities);
  for (const [index, item] of dataEnvelope.parse(payload).data.entries()) {
    const { name, coordinates } = ActivityOptionSchema.parse(item);
    assert(name.trim().length > 0, `Activity at index ${index} has a blank name`);
    assert(coordinates, `Activity "${name}" has no coordinates`);
    const { lat, lng } = coordinates;
    assert(
      Math.hypot(lat - lisbonCoordinates.lat, lng - lisbonCoordinates.lng) <= 0.5,
      `Activity "${name}" is outside 0.5 degrees of Lisbon at (${lat}, ${lng})`,
    );
  }
}

function addDays(date: string, days: number) {
  const shifted = new Date(`${date}T00:00:00Z`);
  shifted.setUTCDate(shifted.getUTCDate() + days);
  return shifted.toISOString().slice(0, 10);
}

async function main() {
  const today = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Europe/Lisbon", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(new Date());
  const nearTerm = addDays(today, 5);
  const future = addDays(today, 45);

  await check("GET /health", async () => {
    const response = await fetch(new URL("/health", endpoint), {
      redirect: "manual",
      signal: AbortSignal.timeout(10_000),
    });
    assert.equal(response.status, 200);
    z.object({ status: z.literal("ok") }).parse(await response.json());
  });

  const connected = await check("MCP connect", async () => {
    await client.connect(new StreamableHTTPClientTransport(endpoint), { timeout: 10_000 });
    return true;
  });
  if (!connected) return;

  await check("listTools", async () => {
    const { tools } = await client.listTools(undefined, { timeout: 10_000 });
    assert.deepEqual(tools.map(({ name }) => name).sort(), [...expectedTools].sort());
  });

  const first = await check("search_flights (call #1)", verifyFlights);
  await check("search_flights (call #2)", async () => {
    const second = await verifyFlights();
    assert.equal(second.cached, true, "Expected call #2 to report cached: true");
    if (first) {
      assert(
        second.latencyMs < first.latencyMs,
        `Expected call #2 (${second.latencyMs.toFixed(2)} ms) to be faster than call #1 (${first.latencyMs.toFixed(2)} ms)`,
      );
    }
  });

  await check("search_flights (PVD to RAI)", async () => {
    const { payload } = await callTool("search_flights", {
      ...flights, originIata: "PVD", destinationIata: "RAI",
    });
    assert.equal(dataEnvelope.parse(payload).data.length, 0, "Expected no offers for PVD to RAI");
  });

  await check("scan_flight_price_window", async () => {
    const { payload } = await callTool("scan_flight_price_window", {
      ...route,
      windowStart: flights.departureDate,
      windowEnd: addDays(flights.departureDate, 20),
      tripLengthDays: 4,
    });
    const slices = z.array(z.object({ minPrice: z.number() })).min(1).parse(payload);
    const prices = slices.map(({ minPrice }) => minPrice);
    assert.deepEqual(prices, [...prices].sort((a, b) => a - b), "Expected slices sorted by ascending minPrice");
  });

  await check("search_stays", verifyStays);
  await check("get_weather_window (5 days)", () => verifyWeather(nearTerm, false));
  await check("get_weather_window (45 days)", () => verifyWeather(future, true));
  await check("search_activities", verifyActivities);

  await Promise.all([
    check("search_flights (parallel)", verifyFlights),
    check("search_stays (parallel)", verifyStays),
    check("get_weather_window (parallel)", () => verifyWeather(nearTerm, false)),
    check("search_activities (parallel)", verifyActivities),
  ]);
}

try {
  await main();
} finally {
  await check("MCP close", () => client.close());
  console.table(results);
  process.exitCode = results.some(({ status }) => status === "FAIL") ? 1 : 0;
}
