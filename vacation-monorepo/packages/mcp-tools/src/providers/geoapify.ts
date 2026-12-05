import { ActivityOptionSchema, CoordinatesSchema, type ActivityOption } from "@vacation/contracts";
import { withRedisCache } from "../lib/cache.js";
import { fetchJsonWithTimeout, UpstreamApiError } from "../lib/http.js";
import { geocodeCity } from "./weather.js";

const GEOAPIFY_HOST = "api.geoapify.com";
const DEFAULT_CATEGORIES = ["tourism.sights", "entertainment.culture", "catering.restaurant", "leisure.park"];
const FOOD_CATEGORIES = ["catering.restaurant", "catering.cafe"];
const OUTDOOR_CATEGORIES = ["natural", "leisure.park"];
const MUSEUM_CATEGORIES = ["entertainment.museum", "tourism.sights"];
const TAG_CATEGORIES = new Map([
  ["food", FOOD_CATEGORIES],
  ["food and drink", FOOD_CATEGORIES],
  ["hiking", OUTDOOR_CATEGORIES],
  ["outdoors", OUTDOOR_CATEGORIES],
  ["nature", OUTDOOR_CATEGORIES],
  ["museum", MUSEUM_CATEGORIES],
  ["museums", MUSEUM_CATEGORIES],
  ["culture", ["entertainment.culture", "entertainment.museum"]],
  ["sightseeing", ["tourism.sights", "tourism.attraction.viewpoint"]],
  ["beach", ["beach"]],
  ["beaches", ["beach"]],
  ["nightlife", ["adult.nightclub", "catering.bar"]],
  ["family", ["entertainment.zoo", "entertainment.aquarium", "leisure.playground", "leisure.park"]],
]);

type ActivityProfile = [category: string, label: string, weather: ActivityOption["weatherFriendly"], hours: number, price: number];
const DEFAULT_PROFILE: ActivityProfile = ["tourism.sights", "Sightseeing", "both", 1, 0];
const ACTIVITY_PROFILES: ActivityProfile[] = [
  ["entertainment.museum", "Museum", "indoor", 2, 12],
  ["entertainment.aquarium", "Aquarium", "indoor", 2, 20],
  ["entertainment.zoo", "Zoo", "outdoor", 3, 20],
  ["entertainment.theme_park", "Theme park", "outdoor", 4, 35],
  ["entertainment.culture.theatre", "Theatre", "indoor", 2, 25],
  ["entertainment.culture", "Cultural venue", "indoor", 1.5, 12],
  ["adult.nightclub", "Nightclub", "indoor", 2, 20],
  ["catering.cafe", "Cafe", "indoor", 0.75, 8],
  ["catering.bar", "Bar", "indoor", 1.5, 15],
  ["catering", "Dining", "indoor", 1.5, 25],
  ["tourism.sights.castle", "Castle", "both", 2, 12],
  ["tourism.attraction.viewpoint", "Viewpoint", "outdoor", 0.5, 0],
  ["tourism.sights.memorial", "Memorial", "outdoor", 0.5, 0],
  ["beach", "Beach", "outdoor", 2.5, 0],
  ["leisure.park", "Park", "outdoor", 1.5, 0],
  ["leisure.playground", "Playground", "outdoor", 1, 0],
  ["natural", "Nature spot", "outdoor", 2, 0],
];

export interface SearchActivitiesParams {
  cityName: string;
  tags?: string[];
  radiusMeters?: number;
  maxResults?: number;
}

interface GeoapifyFeature {
  properties?: {
    name?: string;
    place_id?: string;
    categories?: string[];
    suburb?: string;
    neighbourhood?: string;
    neighborhood?: string;
    district?: string;
    city?: string;
    lat?: number;
    lon?: number;
  };
  geometry?: { type: string; coordinates?: number[] };
}

function searchCategories(tags: string[] = []): string[] {
  const categories = [...new Set(tags.flatMap((tag) => TAG_CATEGORIES.get(tag.trim().toLowerCase()) ?? []))];
  return categories.length ? categories : DEFAULT_CATEGORIES;
}

function text(value: unknown): string | undefined {
  return typeof value === "string" ? value.trim() || undefined : undefined;
}

function matchesCategory(category: string, prefix: string): boolean {
  return category === prefix || category.startsWith(`${prefix}.`);
}

function normalizeActivity(feature: GeoapifyFeature, city: string): ActivityOption | undefined {
  const properties = feature?.properties;
  const name = text(properties?.name);
  if (!properties || !name) return;

  const point = feature.geometry?.type === "Point" ? feature.geometry.coordinates : undefined;
  const coordinates = CoordinatesSchema.safeParse({ lat: properties.lat ?? point?.[1], lng: properties.lon ?? point?.[0] });
  if (!coordinates.success) return;

  const categories = Array.isArray(properties.categories)
    ? properties.categories.filter((category) => typeof category === "string")
    : [];
  const profile = ACTIVITY_PROFILES.find(([prefix]) => categories.some((category) => matchesCategory(category, prefix)));
  const [prefix, label, weatherFriendly, durationHours, price] = profile ?? DEFAULT_PROFILE;
  const category = categories.filter((value) => matchesCategory(value, prefix)).sort((a, b) => b.length - a.length)[0] ?? prefix;
  const neighborhood = text(properties.neighbourhood) ?? text(properties.neighborhood) ?? text(properties.suburb)
    ?? text(properties.district) ?? text(properties.city) ?? city;

  let estimatedPrice = price;
  if (categories.includes("no_fee.no") && !matchesCategory(category, "catering") && category !== "adult.nightclub") {
    estimatedPrice = 0;
  } else if (categories.includes("fee") && estimatedPrice === 0) {
    estimatedPrice = 10;
  }

  const result = ActivityOptionSchema.safeParse({
    id: text(properties.place_id) ?? `${name}:${coordinates.data.lat},${coordinates.data.lng}`,
    provider: "geoapify",
    name,
    category,
    neighborhood,
    durationHours,
    estimatedPrice,
    currency: "EUR",
    weatherFriendly,
    description: `${label} in ${neighborhood}.`,
    coordinates: coordinates.data,
  });
  return result.success ? result.data : undefined;
}

export const searchActivities = withRedisCache<SearchActivitiesParams, ActivityOption[]>({
  namespace: "geoapify:activities:v1",
  ttlSeconds: 3600,
  keyBuilder: (params) => JSON.stringify([
    params.cityName.trim().toLowerCase(),
    searchCategories(params.tags),
    params.radiusMeters ?? 6000,
    params.maxResults ?? 18,
  ]),
  fn: async (params) => {
    const radius = params.radiusMeters ?? 6000;
    if (!Number.isFinite(radius) || radius <= 0) throw new RangeError("radiusMeters must be positive and finite.");
    const limit = params.maxResults ?? 18;
    const maxResults = Number.isFinite(limit) ? Math.max(0, Math.trunc(limit)) : 18;
    if (maxResults === 0) return [];

    const apiKey = process.env.GEOAPIFY_API_KEY?.trim();
    if (!apiKey) throw new UpstreamApiError(GEOAPIFY_HOST, null, "GEOAPIFY_API_KEY is required.");
    const { name, lat, lon } = await geocodeCity(params.cityName);
    const categories = searchCategories(params.tags).join(",");
    const query = `categories=${categories}&filter=circle:${lon},${lat},${radius}&limit=25&lang=en&apiKey=${encodeURIComponent(apiKey)}`;
    const response = await fetchJsonWithTimeout<{ features: GeoapifyFeature[] }>(
      `https://${GEOAPIFY_HOST}/v2/places?${query}`,
      { method: "GET" },
    );
    if (!Array.isArray(response?.features)) {
      throw new UpstreamApiError(GEOAPIFY_HOST, 200, "Geoapify returned an invalid Places response.");
    }

    const activities: ActivityOption[] = [];
    const names = new Set<string>();
    for (const feature of response.features) {
      const activity = normalizeActivity(feature, name);
      if (!activity) continue;

      const uniqueName = activity.name.normalize("NFKC").toLowerCase().replace(/\s+/g, " ");
      if (names.has(uniqueName)) continue;
      names.add(uniqueName);
      activities.push(activity);
      if (activities.length === maxResults) break;
    }
    return activities;
  },
});
