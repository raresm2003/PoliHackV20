import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import {
  ActivityOptionSchema,
  FlightOptionSchema,
  StayOptionSchema,
  extractStayPreferences,
  type ActivityOption,
  type FlightOption,
  type StayOption,
} from "@vacation/contracts";
import { z } from "zod";
import type {
  PriceWindowPoint,
  TravelToolProvider,
  WeatherDay,
} from "../pipeline/intentPlanner.js";

export const DEFAULT_MCP_SERVER_URL = "http://localhost:4001/mcp";
const TOOL_TIMEOUT_MS = 120_000;

/** Every cached Track C tool wraps its payload as { data, cached, latencyMs }. */
const envelope = <T extends z.ZodType>(data: T) => z.object({ data });

const PriceSampleSchema = z.object({
  departureDate: z.string(),
  returnDate: z.string(),
  minPrice: z.number(),
  currency: z.string(),
});

const WeatherWindowSchema = envelope(
  z.object({
    daily: z.array(
      z.object({
        date: z.string(),
        tempMinC: z.number(),
        tempMaxC: z.number(),
        rainChancePct: z.number(),
      })
    ),
    isSeasonalEstimate: z.boolean().optional(),
  })
);

export class McpToolError extends Error {
  constructor(
    readonly tool: string,
    message: string,
    readonly retryable: boolean
  ) {
    super(`MCP tool ${tool} failed: ${message}`);
    this.name = "McpToolError";
  }
}

export interface McpTravelToolsOptions {
  url?: string;
  /** Injected for tests; defaults to a Streamable HTTP client. */
  connect?: () => Promise<Pick<Client, "callTool" | "close">>;
}

/**
 * TravelToolProvider backed by the @vacation/mcp-tools MCP server.
 */
export function createMcpTravelTools(
  options: McpTravelToolsOptions = {}
): TravelToolProvider {
  const url = new URL(options.url ?? DEFAULT_MCP_SERVER_URL);
  const connect =
    options.connect ??
    (async () => {
      const client = new Client({ name: "orchestrator", version: "0.1.0" });
      await client.connect(new StreamableHTTPClientTransport(url));
      return client;
    });

  let clientPromise: ReturnType<typeof connect> | undefined;
  function getClient() {
    clientPromise ??= connect().catch((error: unknown) => {
      clientPromise = undefined; // let the next call retry the connection
      throw error;
    });
    return clientPromise;
  }

  async function callTool<T extends z.ZodType>(
    name: string,
    args: Record<string, unknown>,
    schema: T
  ): Promise<z.infer<T>> {
    const client = await getClient();
    const result = await client.callTool(
      { name, arguments: args },
      undefined,
      { timeout: TOOL_TIMEOUT_MS }
    );
    const content = Array.isArray(result.content) ? result.content[0] : undefined;
    const text =
      content && content.type === "text" && typeof content.text === "string"
        ? content.text
        : undefined;
    if (text === undefined) {
      throw new McpToolError(name, "returned no text content", false);
    }
    const payload: unknown = JSON.parse(text);
    if (result.isError) {
      const err = z
        .object({ message: z.string(), retryable: z.boolean() })
        .safeParse(payload);
      throw new McpToolError(
        name,
        err.success ? err.data.message : text,
        err.success && err.data.retryable
      );
    }
    return schema.parse(payload);
  }

  // Reroll and resync only know the user's free-text location query, which in
  // flexible/open mode is not a city ("somewhere warm"). The first full search
  // always passes the resolved city alongside its IATA code, and sessions live
  // in this same process, so remember that pairing and prefer it later.
  const cityByIata = new Map<string, string>();
  function resolveCity(destination: string, destinationIata?: string): string {
    const iata = destinationIata?.toUpperCase();
    if (!iata) return destination;
    const known = cityByIata.get(iata);
    if (known) return known;
    cityByIata.set(iata, destination);
    return destination;
  }

  return {
    async getPriceWindow({
      originIata,
      destinationIata,
      startDate,
      endDate,
      adults,
      tripLengthDays,
    }): Promise<PriceWindowPoint[]> {
      const length = tripLengthDays
        ? Math.round((tripLengthDays.min + tripLengthDays.max) / 2)
        : 4;
      try {
        const samples = await callTool(
          "scan_flight_price_window",
          {
            originIata,
            destinationIata,
            adults,
            windowStart: startDate,
            windowEnd: endDate,
            tripLengthDays: length,
          },
          z.array(PriceSampleSchema)
        );
        // Exact (departure, return) pairs, plus per-day points so the planner
        // can interpolate prices for the slice lengths that were not sampled.
        return samples.flatMap((s): PriceWindowPoint[] => [
          { date: s.departureDate, returnDate: s.returnDate, price: s.minPrice, currency: s.currency },
          { date: s.departureDate, price: s.minPrice, currency: s.currency },
        ]);
      } catch (error) {
        // Prices only rank date slices; weather and weekends can still rank them.
        console.warn(
          `[orchestrator] price window unavailable for ${originIata}->${destinationIata}: ${(error as Error).message}`
        );
        return [];
      }
    },

    async getWeather({ lat, lng, startDate, endDate }): Promise<WeatherDay[]> {
      const { data } = await callTool(
        "get_weather_window",
        { lat, lng, startDate, endDate },
        WeatherWindowSchema
      );
      // Last year's weather is not a forecast; treat it as no data.
      if (data.isSeasonalEstimate) return [];
      return data.daily.map((d) => ({
        date: d.date,
        tempMinC: d.tempMinC,
        tempMaxC: d.tempMaxC,
        avgTempC: (d.tempMinC + d.tempMaxC) / 2,
        rainChancePct: d.rainChancePct,
      }));
    },

    async searchFlights({
      originIata,
      destinationIata,
      departureDate,
      returnDate,
      adults,
    }): Promise<FlightOption[]> {
      const { data } = await callTool(
        "search_flights",
        { originIata, destinationIata, departureDate, returnDate, adults, maxResults: 10 },
        envelope(z.array(FlightOptionSchema))
      );
      return data;
    },

    async searchStays({
      destination,
      destinationIata,
      checkIn,
      checkOut,
      adults,
      currency,
      notes,
      priority,
    }): Promise<StayOption[]> {
      const preferences = extractStayPreferences(notes);
      const { data } = await callTool(
        "search_stays",
        {
          cityName: resolveCity(destination, destinationIata),
          checkIn,
          checkOut,
          adults,
          currency,
          maxResults: 12,
          ...(preferences.length > 0 ? { preferences } : {}),
          ...(priority ? { priority } : {}),
        },
        envelope(z.array(StayOptionSchema))
      );
      return data;
    },

    async searchActivities({ destination, destinationIata, tags, freeText }): Promise<ActivityOption[]> {
      const { data } = await callTool(
        "search_activities",
        {
          cityName: resolveCity(destination, destinationIata),
          ...(tags && tags.length > 0 ? { tags } : {}),
          ...(freeText?.trim() ? { freeText: freeText.trim().slice(0, 500) } : {}),
          // Room for a full list of 8 plus 8 fresh ones when the user asks again.
          maxResults: 20,
        },
        envelope(z.array(ActivityOptionSchema))
      );
      return data;
    },
  };
}
