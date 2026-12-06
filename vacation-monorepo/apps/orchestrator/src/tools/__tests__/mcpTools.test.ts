import { describe, expect, it, vi } from "vitest";
import { McpToolError, createMcpTravelTools } from "../mcpTools.js";
import { createMockTravelTools } from "../mockTools.js";

type Call = { name: string; arguments: Record<string, unknown> };

function fakeServer(handlers: Record<string, (args: Record<string, unknown>) => unknown>) {
  const calls: Call[] = [];
  const connect = vi.fn(async () => ({
    close: async () => {},
    callTool: (async (req: Call) => {
      calls.push(req);
      const handler = handlers[req.name];
      if (!handler) throw new Error(`unexpected tool ${req.name}`);
      const out = handler(req.arguments);
      const isError = typeof out === "object" && out !== null && "error" in out;
      return { isError, content: [{ type: "text", text: JSON.stringify(out) }] };
    }) as never,
  }));
  return { calls, connect };
}

const [validStay] = await createMockTravelTools().searchStays!({
  destination: "Athens",
  checkIn: "2027-05-10",
  checkOut: "2027-05-13",
  adults: 2,
  currency: "EUR",
});

describe("createMcpTravelTools", () => {
  it("maps scan samples to exact pairs plus per-day points", async () => {
    const { calls, connect } = fakeServer({
      scan_flight_price_window: () => [
        { departureDate: "2027-05-10", returnDate: "2027-05-14", minPrice: 180, currency: "EUR" },
      ],
    });
    const tools = createMcpTravelTools({ connect });
    const points = await tools.getPriceWindow({
      originIata: "OTP",
      destinationIata: "ATH",
      startDate: "2027-05-10",
      endDate: "2027-05-30",
      adults: 2,
      tripLengthDays: { min: 3, max: 5 },
    });
    expect(calls[0]?.arguments).toMatchObject({ windowStart: "2027-05-10", windowEnd: "2027-05-30", tripLengthDays: 4 });
    expect(points).toEqual([
      { date: "2027-05-10", returnDate: "2027-05-14", price: 180, currency: "EUR" },
      { date: "2027-05-10", price: 180, currency: "EUR" },
    ]);
  });

  it("degrades price window failures to an empty list", async () => {
    const { connect } = fakeServer({
      scan_flight_price_window: () => ({ error: true, provider: "api.duffel.com", message: "down", retryable: true }),
    });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const tools = createMcpTravelTools({ connect });
    await expect(
      tools.getPriceWindow({ originIata: "OTP", destinationIata: "ATH", startDate: "2027-05-10", endDate: "2027-05-30", adults: 2 })
    ).resolves.toEqual([]);
    warn.mockRestore();
  });

  it("queries weather by coordinates and derives avgTempC", async () => {
    const { calls, connect } = fakeServer({
      get_weather_window: () => ({
        data: { daily: [{ date: "2027-05-10", tempMinC: 16, tempMaxC: 26, rainChancePct: 10, conditionLabel: "Clear" }] },
        cached: false,
        latencyMs: 1,
      }),
    });
    const tools = createMcpTravelTools({ connect });
    const days = await tools.getWeather({ lat: 37.98, lng: 23.73, startDate: "2027-05-10", endDate: "2027-05-10" });
    expect(calls[0]?.arguments).toEqual({ lat: 37.98, lng: 23.73, startDate: "2027-05-10", endDate: "2027-05-10" });
    expect(days[0]).toMatchObject({ avgTempC: 21, rainChancePct: 10 });
  });

  it("throws McpToolError for tool errors on search calls", async () => {
    const { connect } = fakeServer({
      search_stays: () => ({ error: true, provider: "api.liteapi.travel", message: "Upstream request timed out.", retryable: true }),
    });
    const tools = createMcpTravelTools({ connect });
    const err = await tools
      .searchStays!({ destination: "Athens", checkIn: "2027-05-10", checkOut: "2027-05-13", adults: 2, currency: "EUR" })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(McpToolError);
    expect(err).toMatchObject({ tool: "search_stays", retryable: true });
  });

  it("turns stay notes into structured preferences for search_stays", async () => {
    const { calls, connect } = fakeServer({
      search_stays: () => ({ data: [validStay], cached: false, latencyMs: 1 }),
    });
    const tools = createMcpTravelTools({ connect });
    const base = { destination: "Lisbon", checkIn: "2027-09-05", checkOut: "2027-09-10", adults: 4, currency: "EUR" };
    await tools.searchStays!({ ...base, notes: "need an apartment with a kitchen, quiet area" });
    await tools.searchStays!({ ...base, notes: "cheaper please" });
    expect(calls[0]?.arguments.preferences).toEqual(["kitchen", "apartment", "quiet"]);
    expect(calls[1]?.arguments).not.toHaveProperty("preferences");
  });

  it("passes the city from each request to the hotel and activity tools", async () => {
    const { calls, connect } = fakeServer({
      search_stays: () => ({ data: [validStay], cached: false, latencyMs: 1 }),
      search_activities: () => ({ data: [], cached: false, latencyMs: 1 }),
    });
    const tools = createMcpTravelTools({ connect });
    const base = { checkIn: "2027-05-10", checkOut: "2027-05-13", adults: 2, currency: "EUR" };
    await Promise.all(["Sibiu", "Alba Iulia"].map(async (destination) => {
      await tools.searchStays!({ ...base, destination });
      await tools.searchActivities!({ destination, lat: 0, lng: 0 });
    }));
    for (const name of ["search_stays", "search_activities"]) {
      expect(calls.filter((call) => call.name === name).map((call) => call.arguments.cityName))
        .toEqual(["Sibiu", "Alba Iulia"]);
    }
    expect(connect).toHaveBeenCalledTimes(1);
  });
});
