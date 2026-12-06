import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { ActivitiesIntentSchema, BudgetPrioritySchema, ChildrenIntentSchema, FlightOptionSchema, StayOptionSchema, StayPreferenceSchema } from "@vacation/contracts";
import { z } from "zod";
import { UpstreamApiError } from "./lib/http.js";
import { scanFlightPriceWindow, searchFlights, type ScanFlightPriceWindowParams } from "./providers/duffel.js";
import { searchActivities } from "./providers/geoapify.js";
import { checkStayRate, searchStays } from "./providers/liteapi.js";
import { getWeatherWindow } from "./providers/weather.js";

const MAX_RESPONSE_BYTES = 25_000;
const DUFFEL = "api.duffel.com";
const LITEAPI = "api.liteapi.travel";
const OPEN_METEO = "api.open-meteo.com";
const GEOAPIFY = "api.geoapify.com";

const cityName = z.string().trim().min(1);
const isoDate = z.iso.date();
const adults = z.number().int().positive();
const maxResults = z.number().int().nonnegative().optional();
const flightRoute = {
  originIata: FlightOptionSchema.shape.originIata,
  destinationIata: FlightOptionSchema.shape.destinationIata,
  adults,
};

function toolError(provider: string, message: string, retryable: boolean): CallToolResult {
  const text = JSON.stringify({ error: true, provider: provider.slice(0, 255), message: message.slice(0, 1000), retryable });
  return { isError: true, content: [{ type: "text", text }] };
}

function isRetryable(error: UpstreamApiError): boolean {
  const { status, message } = error;
  if (status === null) return /(?:request failed|request timed out)\.$/i.test(message);
  return status === 408 || status === 429 || (status >= 500 && status <= 599);
}

function resultCount(value: unknown): number {
  if (Array.isArray(value)) return value.length;
  if (typeof value !== "object" || value === null) return 0;
  if ("data" in value) return resultCount(value.data);
  if ("daily" in value && Array.isArray(value.daily)) return value.daily.length;
  if ("available" in value && value.available === false) return 0;
  return 1;
}

function safeToolWrapper<TInput>(tool: string, provider: string, handler: (input: TInput) => Promise<unknown>) {
  return async (input: TInput): Promise<CallToolResult> => {
    const start = performance.now();
    let cached = false;
    let count = 0;
    try {
      const value = await handler(input);
      cached = typeof value === "object" && value !== null && "cached" in value && value.cached === true;
      const result: CallToolResult = { content: [{ type: "text", text: JSON.stringify(value) }] };
      // Include JSON escaping and the content envelope in the byte budget.
      if (Buffer.byteLength(JSON.stringify(result), "utf8") > MAX_RESPONSE_BYTES) {
        return toolError(provider, "Tool result exceeded 25 KB. Request fewer results or a shorter date window.", false);
      }
      count = resultCount(value);
      return result;
    } catch (error) {
      if (error instanceof UpstreamApiError) {
        return toolError(error.provider, error.message, isRetryable(error));
      }
      if (error instanceof z.ZodError || error instanceof RangeError) {
        return toolError(provider, "Invalid tool arguments.", false);
      }
      return toolError(provider, "The tool could not complete the request.", false);
    } finally {
      console.error(`[MCP] tool=${tool} cached=${cached} count=${count} ms=${Math.round(performance.now() - start)}`);
    }
  };
}

export function createTravelMcpServer(): McpServer {
  const server = new McpServer({ name: "vacation-travel", version: "0.1.0" });

  server.registerTool("scan_flight_price_window", {
    description: "Sample round-trip fares within an inclusive date window and rank the date pairs by lowest sampled fare.",
    inputSchema: z.object({
      ...flightRoute,
      windowStart: isoDate,
      windowEnd: isoDate,
      tripLengthDays: z.number().int().positive(),
      preferWeekends: z.boolean().optional(),
    }).refine(({ windowStart, windowEnd }) => windowEnd >= windowStart, {
      path: ["windowEnd"], message: "windowEnd must be on or after windowStart.",
    }),
  }, safeToolWrapper("scan_flight_price_window", DUFFEL, async (input: ScanFlightPriceWindowParams) => {
    const result = await scanFlightPriceWindow(input);
    if (!Array.isArray(result)) {
      throw new UpstreamApiError(DUFFEL, 503, "All Duffel flight searches failed.");
    }
    return result;
  }));

  server.registerTool("search_flights", {
    description: "Find and rank round-trip flight offers for specific departure and return dates.",
    inputSchema: z.object({
      ...flightRoute,
      departureDate: isoDate,
      returnDate: isoDate,
      childrenAges: ChildrenIntentSchema.shape.ages,
      cabinClass: z.enum(["economy", "premium_economy", "business"]).optional(),
      maxResults,
    }).refine(({ departureDate, returnDate }) => returnDate >= departureDate, {
      path: ["returnDate"], message: "returnDate must be on or after departureDate.",
    }),
  }, safeToolWrapper("search_flights", DUFFEL, searchFlights));

  server.registerTool("search_stays", {
    description: "Find hotels and their lowest available rates for a city and stay dates, ranked by fit: guest rating, stars and distance from the centre traded against price according to priority (cheapest | balanced | comfort). countryCode (ISO 3166-1 alpha-2) is resolved from cityName when omitted. With preferences (e.g. kitchen, quiet, pool), only stays verified to meet all of them are returned when any exist; each stay lists its matchedPreferences. Each stay ID is an offer ID for check_stay_rate.",
    inputSchema: z.object({
      cityName,
      countryCode: z.string().trim().regex(/^[A-Za-z]{2}$/).optional(),
      checkIn: isoDate,
      checkOut: isoDate,
      adults,
      childrenAges: ChildrenIntentSchema.shape.ages,
      currency: StayOptionSchema.shape.currency.optional(),
      maxBudgetTotal: z.number().nonnegative().optional(),
      maxResults,
      preferences: z.array(StayPreferenceSchema).optional(),
      priority: BudgetPrioritySchema.optional(),
    }).refine(({ checkIn, checkOut }) => checkOut > checkIn, {
      path: ["checkOut"], message: "checkOut must be after checkIn.",
    }),
  }, safeToolWrapper("search_stays", LITEAPI, searchStays));

  server.registerTool("check_stay_rate", {
    description: "Verify the availability and current total price of a hotel offer returned by search_stays.",
    inputSchema: z.object({ offerId: z.string().trim().min(1) }),
  }, safeToolWrapper("check_stay_rate", LITEAPI, checkStayRate));

  server.registerTool("get_weather_window", {
    description: "Get daily weather and a summary for a city (or lat/lng) and date range, using a seasonal estimate beyond the forecast window.",
    inputSchema: z.object({
      cityName: cityName.optional(),
      lat: z.number().min(-90).max(90).optional(),
      lng: z.number().min(-180).max(180).optional(),
      startDate: isoDate,
      endDate: isoDate,
    }).refine(({ startDate, endDate }) => endDate >= startDate, {
      path: ["endDate"], message: "endDate must be on or after startDate.",
    }).refine(({ cityName, lat, lng }) => cityName !== undefined || (lat !== undefined && lng !== undefined), {
      path: ["cityName"], message: "Provide cityName or both lat and lng.",
    }),
  }, safeToolWrapper("get_weather_window", OPEN_METEO, ({ lng, ...rest }: { cityName?: string; lat?: number; lng?: number; startDate: string; endDate: string }) =>
    getWeatherWindow({ ...rest, ...(lng !== undefined ? { lon: lng } : {}) })));

  server.registerTool("search_activities", {
    description: "Find the most notable places and activities in a city for the traveller's interests (tags and/or free text such as 'beach', 'food', 'museums', 'nightlife'). Results are balanced across interests, ranked by notability, and list the matchedInterests each place serves.",
    inputSchema: z.object({
      cityName,
      tags: ActivitiesIntentSchema.shape.tags,
      freeText: z.string().trim().max(500).optional(),
      radiusMeters: z.number().positive().optional(),
      maxResults,
    }),
  }, safeToolWrapper("search_activities", GEOAPIFY, searchActivities));

  return server;
}
