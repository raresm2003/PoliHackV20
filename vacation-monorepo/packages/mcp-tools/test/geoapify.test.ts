import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resolveInterests, searchActivities } from "../src/providers/geoapify.js";

interface Place {
  name: string;
  categories: string[];
  lat?: number;
  lon?: number;
  wikidata?: string;
}

const CENTER = { lat: 41.3874, lon: 2.1686 };

function feature({ name, categories, lat = CENTER.lat + 0.005, lon = CENTER.lon, wikidata }: Place) {
  return {
    type: "Feature",
    geometry: { type: "Point", coordinates: [lon, lat] },
    properties: {
      name,
      categories,
      lat,
      lon,
      city: "Barcelona",
      place_id: `pid_${name.replace(/\W+/g, "_")}`,
      ...(wikidata ? { wiki_and_media: { wikidata } } : {}),
    },
  };
}

/** Routes fetch by host: geocoding, Geoapify (by requested categories), Wikidata. */
function mockFetch(placesFor: (categories: string) => Place[], sitelinks: Record<string, number>) {
  return vi.fn(async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
    if (url.hostname === "geocoding-api.open-meteo.com") {
      return json({ results: [{ name: "Barcelona", country_code: "ES", latitude: CENTER.lat, longitude: CENTER.lon, timezone: "Europe/Madrid" }] });
    }
    if (url.hostname === "api.geoapify.com") {
      return json({ type: "FeatureCollection", features: placesFor(url.searchParams.get("categories") ?? "").map(feature) });
    }
    if (url.hostname === "query.wikidata.org") {
      const query = new URLSearchParams(String(init?.body)).get("query") ?? "";
      const bindings = [...query.matchAll(/wd:(Q\d+)/g)]
        .map(([, id]) => id!)
        .filter((id) => sitelinks[id] !== undefined)
        .map((id) => ({ item: { value: `http://www.wikidata.org/entity/${id}` }, links: { value: String(sitelinks[id]) } }));
      return json({ results: { bindings } });
    }
    throw new Error(`unexpected fetch ${url}`);
  });
}

describe("resolveInterests", () => {
  it("maps quick tags and free text onto interests", () => {
    expect(resolveInterests(["kid-friendly", "wellness", "hiking"])).toEqual(["family", "wellness", "nature"]);
    expect(resolveInterests([], "Relaxed trip by the sea with great local food")).toEqual(["food", "beach"]);
    expect(resolveInterests(["Food"], "food markets")).toEqual(["food", "shopping"]);
  });
});

describe("searchActivities", () => {
  beforeEach(() => {
    process.env.GEOAPIFY_API_KEY = "test-key";
    delete process.env.UPSTASH_REDIS_REST_URL;
    delete process.env.KV_REST_API_URL;
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("ranks famous places above minor ones, covers each interest and drops saunas", async () => {
    const fetchMock = mockFetch((categories) => {
      if (categories.includes("heritage.unesco")) {
        return [
          { name: "Small Plaque", categories: ["tourism.sights", "tourism.sights.memorial"] },
          { name: "Sagrada Familia", categories: ["heritage.unesco", "building.tourism"], wikidata: "Q48435" },
          { name: "Local Chapel", categories: ["tourism.sights.place_of_worship"], wikidata: "Q1" },
        ];
      }
      if (categories.includes("leisure.spa")) {
        return [
          { name: "Night Sauna", categories: ["leisure.spa", "leisure.spa.sauna"] },
          { name: "Thermal Baths", categories: ["leisure.spa", "leisure.spa.public_bath"] },
        ];
      }
      if (categories.includes("entertainment.museum")) {
        return [{ name: "Picasso Museum", categories: ["entertainment.museum"], wikidata: "Q1050032" }];
      }
      return [];
    }, { Q48435: 110, Q1050032: 60, Q1: 2 });
    vi.stubGlobal("fetch", fetchMock);

    const { data } = await searchActivities({ cityName: "Barcelona", tags: ["wellness"], maxResults: 4 });
    const names = data.map((a) => a.name);

    expect(names).toContain("Thermal Baths");
    expect(names).not.toContain("Night Sauna");
    expect(names.indexOf("Sagrada Familia")).toBeLessThan(names.indexOf("Local Chapel"));
    expect(names).not.toContain("Small Plaque");
    expect(data.find((a) => a.name === "Thermal Baths")?.matchedInterests).toEqual(["wellness"]);
    const sagrada = data.find((a) => a.name === "Sagrada Familia")!;
    expect(sagrada.relevanceScore).toBeGreaterThan(data.find((a) => a.name === "Local Chapel")!.relevanceScore!);
    expect(sagrada.description).toContain("UNESCO");
  });

  it("still ranks from OpenStreetMap signals when Wikidata is unavailable", async () => {
    const base = mockFetch((categories) => (categories.includes("entertainment.museum")
      ? [
          { name: "Plain Museum", categories: ["entertainment.museum"] },
          { name: "Listed Museum", categories: ["entertainment.museum"], wikidata: "Q7" },
        ]
      : []), {});
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL, init?: RequestInit) => {
      if (new URL(String(input)).hostname === "query.wikidata.org") return new Response("busy", { status: 503 });
      return base(input, init);
    }));

    const { data } = await searchActivities({ cityName: "Barcelona", maxResults: 5 });
    expect(data.map((a) => a.name)).toEqual(["Listed Museum", "Plain Museum"]);
  });
});
