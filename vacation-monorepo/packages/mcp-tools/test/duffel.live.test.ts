import { FlightOptionSchema } from "@vacation/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { searchFlights } from "../src/providers/duffel.js";

describe.skipIf(process.env.LIVE_API_TEST !== "1")("Duffel API", () => {
  afterEach(() => vi.unstubAllEnvs());

  it.each([["LHR", "DXB"], ["PVD", "RAI"]])("searches %s to %s", async (originIata, destinationIata) => {
    if (!process.env.DUFFEL_ACCESS_TOKEN?.trim()) {
      throw new Error("Set DUFFEL_ACCESS_TOKEN to run the Duffel live tests.");
    }
    for (const name of ["UPSTASH_REDIS_REST_URL", "UPSTASH_REDIS_REST_TOKEN", "KV_REST_API_URL", "KV_REST_API_TOKEN"]) {
      vi.stubEnv(name, undefined);
    }

    const futureDate = (days: number) => {
      const date = new Date();
      date.setUTCDate(date.getUTCDate() + days);
      return date.toISOString().slice(0, 10);
    };
    const { data } = await searchFlights({
      originIata,
      destinationIata,
      departureDate: futureDate(45),
      returnDate: futureDate(50),
      adults: 1,
      maxResults: 3,
    });

    expect(data.length).toBeLessThanOrEqual(3);
    if (originIata === "LHR") expect(data.length).toBeGreaterThan(0);
    for (const option of data) {
      expect(FlightOptionSchema.safeParse(option).success).toBe(true);
      expect(option).toMatchObject({ originIata, destinationIata });
    }
  }, 60_000);
});
