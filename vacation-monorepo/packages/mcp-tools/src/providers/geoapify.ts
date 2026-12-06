import { ActivityOptionSchema, CoordinatesSchema, type ActivityOption } from "@vacation/contracts";
import { withRedisCache } from "../lib/cache.js";
import { fetchJsonWithTimeout, UpstreamApiError } from "../lib/http.js";
import { geocodeCity } from "./weather.js";

const GEOAPIFY_HOST = "api.geoapify.com";
const WIKIDATA_SPARQL = "https://query.wikidata.org/sparql";
const DEFAULT_MAX_RESULTS = 15;

/**
 * A Geoapify query. Dense categories are split across several queries
 * because a query returns at most `limit` places in no useful order: one
 * combined query for every landmark type silently drops famous places.
 */
interface PlaceQuery {
  categories: string[];
  radiusKm: number;
  limit: number;
}

/** Notable sights, each type queried on its own so none is truncated. */
const LANDMARK_QUERIES: PlaceQuery[] = [
  {
    categories: ["heritage.unesco", "building.tourism", "tourism.sights.place_of_worship", "tourism.sights.square"],
    radiusKm: 10,
    limit: 500,
  },
  { categories: ["entertainment.museum", "tourism.attraction.viewpoint"], radiusKm: 10, limit: 400 },
  {
    categories: [
      "tourism.sights.castle", "tourism.sights.fort", "tourism.sights.monastery", "tourism.sights.archaeological_site",
      "tourism.sights.ruines", "tourism.sights.tower", "tourism.sights.city_gate",
    ],
    radiusKm: 10,
    limit: 300,
  },
];

/**
 * An interest the traveller can express: the categories that serve it (any
 * candidate in them counts, whichever query found it), extra places to
 * fetch for it, and the words that signal it in tags or free text. Every
 * category here was checked against the live API.
 */
interface Interest {
  categories: string[];
  fetch?: PlaceQuery;
  pattern: RegExp;
}

const LANDMARKS = "landmarks";
const INTERESTS: Record<string, Interest> = {
  [LANDMARKS]: {
    categories: [...new Set(LANDMARK_QUERIES.flatMap((query) => query.categories))],
    pattern: /\b(sightseeing|sights?|landmarks?|monuments?|city ?break|must[- ]see|highlights?|architecture)\b/i,
  },
  food: {
    categories: ["catering.restaurant", "commercial.marketplace"],
    fetch: { categories: ["catering.restaurant", "commercial.marketplace"], radiusKm: 4, limit: 300 },
    pattern: /\b(food(ie)?|cuisine|restaurants?|gastronom\w*|eat(ing)?|dining|culinary|seafood|tapas|street food|local dishes)\b/i,
  },
  beach: {
    categories: ["beach"],
    fetch: { categories: ["beach"], radiusKm: 35, limit: 150 },
    pattern: /\b(beach(es)?|sea(side)?|coast(al)?|swim(ming)?|sunbath\w*|ocean)\b/i,
  },
  nature: {
    categories: ["national_park", "leisure.park.nature_reserve", "natural"],
    fetch: { categories: ["national_park", "leisure.park.nature_reserve", "natural"], radiusKm: 40, limit: 200 },
    pattern: /\b(nature|outdoors?|hik(e|es|ing)|trek(king)?|mountains?|forests?|lakes?|national parks?|wildlife|scenery|trails?)\b/i,
  },
  parks: {
    categories: ["leisure.park"],
    fetch: { categories: ["leisure.park"], radiusKm: 8, limit: 300 },
    pattern: /\b(parks?|gardens?|green spaces?|picnic)\b/i,
  },
  culture: {
    categories: ["entertainment.museum", "entertainment.culture", "heritage.unesco"],
    fetch: { categories: ["entertainment.culture"], radiusKm: 8, limit: 200 },
    pattern: /\b(cultur(e|al)|museums?|art|arts|galler(y|ies)|theat(re|er)s?|opera|exhibitions?)\b/i,
  },
  history: {
    categories: [
      "heritage", "tourism.sights.castle", "tourism.sights.fort", "tourism.sights.monastery",
      "tourism.sights.archaeological_site", "tourism.sights.ruines", "tourism.sights.city_gate",
      "tourism.sights.place_of_worship", "building.historic",
    ],
    pattern: /\b(histor(y|ic|ical)|castles?|heritage|ruins|medieval|ancient|palaces?|old town)\b/i,
  },
  views: {
    categories: ["tourism.attraction.viewpoint"],
    pattern: /\b(views?|viewpoints?|panoram\w*|sunsets?|scenic)\b/i,
  },
  nightlife: {
    categories: ["adult.nightclub", "catering.bar", "catering.pub"],
    fetch: { categories: ["adult.nightclub", "catering.bar", "catering.pub"], radiusKm: 4, limit: 300 },
    pattern: /\b(nightlife|night ?out|party|parties|bars?|clubs?|clubbing|pubs?|cocktails?|live music)\b/i,
  },
  family: {
    categories: ["entertainment.zoo", "entertainment.aquarium", "entertainment.theme_park", "entertainment.water_park"],
    fetch: {
      categories: ["entertainment.zoo", "entertainment.aquarium", "entertainment.theme_park", "entertainment.water_park"],
      radiusKm: 30,
      limit: 100,
    },
    pattern: /\b(family|families|kids?|kid[- ]friendly|child(ren)?|toddlers?|zoo|aquarium|theme parks?|water parks?)\b/i,
  },
  wellness: {
    categories: ["leisure.spa"],
    fetch: { categories: ["leisure.spa"], radiusKm: 15, limit: 100 },
    pattern: /\b(wellness|spas?|massages?|thermal|hot springs?|baths)\b/i,
  },
  shopping: {
    categories: ["commercial.marketplace"],
    fetch: { categories: ["commercial.marketplace"], radiusKm: 6, limit: 150 },
    pattern: /\b(shopping|shops?|markets?|boutiques?|souvenirs?)\b/i,
  },
  wine: {
    categories: ["production.winery"],
    fetch: { categories: ["production.winery"], radiusKm: 60, limit: 100 },
    pattern: /\b(wine(s|ry|ries)?|vineyards?|wine tasting)\b/i,
  },
  ski: {
    categories: ["ski"],
    fetch: { categories: ["ski"], radiusKm: 80, limit: 100 },
    pattern: /\b(ski(ing)?|snowboard(ing)?|slopes)\b/i,
  },
};

/** Without any stated interest: landmarks, balanced with museums and culture. */
const DEFAULT_INTERESTS = [LANDMARKS, "culture"];

/** Never recommended: in OSM these are mostly adult venues, not wellness. */
const EXCLUDED_CATEGORIES = ["leisure.spa.sauna", "adult.brothel", "adult.casino"];

type ActivityProfile = [category: string, label: string, weather: ActivityOption["weatherFriendly"], hours: number, price: number];
const DEFAULT_PROFILE: ActivityProfile = ["tourism.sights", "Sightseeing", "both", 1, 0];
// Most specific prefixes first: the first profile matching any category wins.
const ACTIVITY_PROFILES: ActivityProfile[] = [
  ["entertainment.museum", "Museum", "indoor", 2, 12],
  ["entertainment.aquarium", "Aquarium", "indoor", 2, 20],
  ["entertainment.zoo", "Zoo", "outdoor", 3, 20],
  ["entertainment.theme_park", "Theme park", "outdoor", 5, 40],
  ["entertainment.water_park", "Water park", "outdoor", 4, 30],
  ["entertainment.culture.theatre", "Theatre", "indoor", 2, 25],
  ["entertainment.culture", "Cultural venue", "indoor", 1.5, 12],
  ["leisure.spa", "Spa", "indoor", 2.5, 40],
  ["production.winery", "Winery", "both", 2, 25],
  ["ski", "Ski area", "outdoor", 5, 50],
  ["adult.nightclub", "Nightclub", "indoor", 3, 20],
  ["commercial.marketplace", "Market", "both", 1.5, 15],
  ["catering.cafe", "Cafe", "indoor", 0.75, 8],
  ["catering.bar", "Bar", "indoor", 1.5, 15],
  ["catering.pub", "Pub", "indoor", 1.5, 15],
  ["catering", "Restaurant", "indoor", 1.5, 30],
  ["heritage.unesco", "UNESCO World Heritage site", "both", 2, 10],
  ["tourism.sights.castle", "Castle / palace", "both", 2, 12],
  ["tourism.sights.fort", "Fortress", "both", 1.5, 8],
  ["tourism.sights.monastery", "Monastery", "both", 1.5, 10],
  ["tourism.sights.place_of_worship", "Historic place of worship", "indoor", 1, 0],
  ["tourism.sights.archaeological_site", "Archaeological site", "outdoor", 1.5, 10],
  ["tourism.sights.ruines", "Ruins", "outdoor", 1, 0],
  ["tourism.sights.tower", "Tower", "both", 1, 8],
  ["tourism.sights.city_gate", "City gate", "outdoor", 0.5, 0],
  ["tourism.sights.square", "Square", "outdoor", 0.5, 0],
  ["tourism.attraction.viewpoint", "Viewpoint", "outdoor", 0.75, 0],
  ["tourism.sights.memorial", "Memorial", "outdoor", 0.5, 0],
  ["tourism.attraction.artwork", "Public artwork", "outdoor", 0.25, 0],
  ["beach", "Beach", "outdoor", 3, 0],
  ["national_park", "National park", "outdoor", 4, 0],
  ["leisure.park.nature_reserve", "Nature reserve", "outdoor", 3, 0],
  ["natural", "Nature spot", "outdoor", 2, 0],
  ["leisure.park", "Park", "outdoor", 1.5, 0],
  ["building.tourism", "Landmark", "both", 1.5, 10],
  ["tourism.attraction", "Attraction", "both", 1.5, 10],
];

/** Categories that are destinations in their own right. */
const STRONG_CATEGORIES = [
  "heritage.unesco", "entertainment.museum", "entertainment.zoo", "entertainment.aquarium",
  "entertainment.theme_park", "entertainment.water_park", "tourism.sights.castle", "tourism.sights.fort",
  "tourism.sights.monastery", "tourism.sights.archaeological_site", "tourism.attraction.viewpoint",
  "beach", "national_park", "leisure.park.nature_reserve", "commercial.marketplace", "leisure.spa",
  "production.winery", "ski", "building.tourism",
];
/** Categories that are usually minor (plaques, statues, offices in old buildings). */
const WEAK_CATEGORIES = [
  "tourism.sights.memorial", "tourism.attraction.artwork", "tourism.attraction.clock",
  "tourism.attraction.fountain", "tourism.information", "building.residential", "building.office",
  "building.commercial", "building.university", "leisure.playground",
];

export interface SearchActivitiesParams {
  cityName: string;
  tags?: string[];
  /** Free-text wishes ("relaxed trip by the sea with great local food"); interests are read from it. */
  freeText?: string;
  /** Overrides every query's own search radius. */
  radiusMeters?: number;
  maxResults?: number;
}

interface GeoapifyProperties {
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
  website?: string;
  opening_hours?: string;
  description?: string;
  brand?: string;
  heritage?: unknown;
  name_international?: Record<string, string>;
  catering?: { cuisine?: string };
  wiki_and_media?: { wikidata?: string; wikipedia?: string; wikimedia_commons?: string };
  datasource?: { raw?: Record<string, unknown> };
}

interface GeoapifyFeature {
  properties?: GeoapifyProperties;
  geometry?: { type: string; coordinates?: number[] };
}

interface Candidate {
  properties: GeoapifyProperties;
  name: string;
  categories: string[];
  coordinates: { lat: number; lng: number };
  distanceKm: number;
  radiusKm: number;
  wikidataId?: string;
  fromLandmarkQuery: boolean;
  score: number;
}

function text(value: unknown): string | undefined {
  return typeof value === "string" ? value.trim() || undefined : undefined;
}

function matchesCategory(category: string, prefix: string): boolean {
  return category === prefix || category.startsWith(`${prefix}.`);
}

function hasCategory(categories: string[], prefixes: string[]): boolean {
  return categories.some((category) => prefixes.some((prefix) => matchesCategory(category, prefix)));
}

/** Interests named by tags or free text, in the order the traveller gave them. */
export function resolveInterests(tags: string[] = [], freeText?: string): string[] {
  const found: string[] = [];
  const add = (key: string) => {
    if (!found.includes(key)) found.push(key);
  };
  for (const tag of tags) {
    const normalized = tag.trim().toLowerCase();
    if (INTERESTS[normalized]) add(normalized);
    for (const [key, interest] of Object.entries(INTERESTS)) {
      if (interest.pattern.test(normalized)) add(key);
    }
  }
  if (freeText?.trim()) {
    for (const [key, interest] of Object.entries(INTERESTS)) {
      if (interest.pattern.test(freeText)) add(key);
    }
  }
  return found;
}

function distanceKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

function wikidataId(properties: GeoapifyProperties): string | undefined {
  const id = text(properties.wiki_and_media?.wikidata) ?? text(properties.datasource?.raw?.wikidata);
  return id && /^Q\d+$/.test(id) ? id : undefined;
}

/**
 * Geoapify has no popularity ranking, so estimate it. The strongest signal
 * is how many Wikipedia language editions cover the place (Wikidata
 * sitelinks: ~110 for the Sagrada Família, ~5 for a local palace); without
 * it, OpenStreetMap hints (Wikipedia link, heritage listing, website,
 * opening hours) stand in. Plaques, chains and far-away places rank lower.
 */
function scoreCandidate(candidate: Candidate, sitelinks: number | undefined): number {
  const { properties, categories } = candidate;
  const raw = properties.datasource?.raw ?? {};
  const wiki = properties.wiki_and_media ?? {};
  let score = 1;
  if (sitelinks !== undefined) {
    score += Math.min(6.5, 0.9 * Math.log2(sitelinks + 1));
  } else {
    if (wiki.wikipedia || raw.wikipedia) score += 2;
    if (candidate.wikidataId) score += 1;
  }
  if (wiki.wikimedia_commons) score += 0.25;
  if (properties.heritage || raw.heritage) score += 0.75;
  if (properties.website || raw.website) score += 0.5;
  if (properties.opening_hours || raw.opening_hours) score += 0.5;
  if (properties.description) score += 0.25;
  if (properties.name_international?.en || raw["name:en"]) score += 0.25;

  // A place mapped twice (the basilica and a statue in front of it) keeps
  // both category sets; the strong one decides.
  if (hasCategory(categories, STRONG_CATEGORIES)) score += 1.5;
  else if (hasCategory(categories, WEAK_CATEGORIES)) score -= 2;
  if (categories.includes("heritage.unesco")) score += 1.5;

  if (hasCategory(categories, ["catering"])) {
    if (properties.catering?.cuisine) score += 0.75;
    if (/\b(regional|local|traditional)\b/i.test(properties.catering?.cuisine ?? "")) score += 0.5;
    if (properties.brand || raw.brand) score -= 3; // chains are rarely why anyone travels
  }

  score -= 2 * Math.min(1, candidate.distanceKm / Math.max(candidate.radiusKm, 1));
  return Math.max(0, Math.min(10, score));
}

function toCandidate(
  feature: GeoapifyFeature,
  center: { lat: number; lng: number },
  radiusKm: number,
  fromLandmarkQuery: boolean,
): Candidate | undefined {
  const properties = feature?.properties;
  const name = text(properties?.name);
  if (!properties || !name || /^\d+$/.test(name) || /\b(delivery|take[- ]?away)\b/i.test(name)) return;

  const point = feature.geometry?.type === "Point" ? feature.geometry.coordinates : undefined;
  const coordinates = CoordinatesSchema.safeParse({ lat: properties.lat ?? point?.[1], lng: properties.lon ?? point?.[0] });
  if (!coordinates.success) return;

  const categories = Array.isArray(properties.categories)
    ? properties.categories.filter((category) => typeof category === "string")
    : [];
  if (hasCategory(categories, EXCLUDED_CATEGORIES)) return;

  return {
    properties,
    name,
    categories,
    coordinates: coordinates.data,
    distanceKm: distanceKm(center, coordinates.data),
    radiusKm,
    wikidataId: wikidataId(properties),
    fromLandmarkQuery,
    score: 0,
  };
}

function describe(label: string, candidate: Candidate, neighborhood: string, sitelinks: number | undefined): string {
  const { properties, categories } = candidate;
  const details: string[] = [];
  const cuisine = properties.catering?.cuisine
    ?.split(";")
    .map((value) => value.trim().replace(/_/g, " "))
    .filter(Boolean)
    .slice(0, 3)
    .join(", ");
  if (cuisine) details.push(`${cuisine} cuisine`);
  if (categories.includes("heritage.unesco")) details.push("UNESCO World Heritage");
  else if ((sitelinks ?? 0) >= 25) details.push("world-famous landmark");
  else if ((sitelinks ?? 0) >= 8 || properties.wiki_and_media?.wikipedia) details.push("well-known local landmark");
  return `${label} in ${neighborhood}${details.length ? ` · ${details.join(" · ")}` : ""}.`;
}

function toActivity(candidate: Candidate, city: string, sitelinks: number | undefined, interests: string[]): ActivityOption | undefined {
  const { properties, categories, name, coordinates } = candidate;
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
    id: text(properties.place_id) ?? `${name}:${coordinates.lat},${coordinates.lng}`,
    provider: "geoapify",
    name,
    category,
    neighborhood,
    durationHours,
    estimatedPrice,
    currency: "EUR",
    weatherFriendly,
    description: describe(label, candidate, neighborhood, sitelinks),
    coordinates,
    relevanceScore: Math.round(candidate.score * 10) / 10,
    ...(interests.length ? { matchedInterests: interests } : {}),
  });
  return result.success ? result.data : undefined;
}

async function fetchPlaces(
  apiKey: string,
  center: { lat: number; lng: number },
  query: PlaceQuery,
  radiusMeters: number | undefined,
): Promise<GeoapifyFeature[]> {
  const radius = Math.round(radiusMeters ?? query.radiusKm * 1000);
  const search = new URLSearchParams({
    categories: query.categories.join(","),
    filter: `circle:${center.lng},${center.lat},${radius}`,
    limit: String(query.limit),
    lang: "en",
  });
  const response = await fetchJsonWithTimeout<{ features: GeoapifyFeature[] }>(
    `https://${GEOAPIFY_HOST}/v2/places?${search}&apiKey=${encodeURIComponent(apiKey)}`,
    { method: "GET", timeoutMs: 15_000 },
  );
  if (!Array.isArray(response?.features)) {
    throw new UpstreamApiError(GEOAPIFY_HOST, 200, "Geoapify returned an invalid Places response.");
  }
  return response.features;
}

const SITELINK_BATCH = 200;
const MAX_SITELINK_LOOKUPS = 600;

/**
 * Wikipedia language-edition counts per Wikidata item. Ranking still works
 * from OpenStreetMap hints if Wikidata is slow or unavailable.
 */
async function fetchSitelinks(ids: string[]): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  const batches: string[][] = [];
  for (let i = 0; i < Math.min(ids.length, MAX_SITELINK_LOOKUPS); i += SITELINK_BATCH) {
    batches.push(ids.slice(i, i + SITELINK_BATCH));
  }
  await Promise.all(batches.map(async (batch) => {
    const query = `SELECT ?item ?links WHERE { VALUES ?item { ${batch.map((id) => `wd:${id}`).join(" ")} } ?item wikibase:sitelinks ?links }`;
    try {
      const response = await fetchJsonWithTimeout<{ results?: { bindings?: { item?: { value?: string }; links?: { value?: string } }[] } }>(
        WIKIDATA_SPARQL,
        {
          method: "POST",
          timeoutMs: 8_000,
          headers: {
            "Accept": "application/sparql-results+json",
            "Content-Type": "application/x-www-form-urlencoded",
            // Wikimedia asks automated clients to identify themselves.
            "User-Agent": "vacation-planner/0.1 (travel recommendation prototype)",
          },
          body: new URLSearchParams({ query }).toString(),
        },
      );
      for (const binding of response?.results?.bindings ?? []) {
        const id = binding.item?.value?.split("/").pop();
        const links = Number(binding.links?.value);
        if (id && Number.isFinite(links)) counts.set(id, links);
      }
    } catch {
      // Fall back to OpenStreetMap signals for this batch.
    }
  }));
  return counts;
}

/** Fine-grained categories ("catering.restaurant") a result list may repeat at most this often. */
const MAX_PER_CATEGORY = 3;
/** Each stated interest is guaranteed its best few places, however obscure the city. */
const GUARANTEED_PER_INTEREST = 2;
/** Round-robin only accepts places at least this notable; the rest compete on score alone. */
const MIN_ROUND_ROBIN_SCORE = 3;

/**
 * 1. Every stated interest gets its best couple of places.
 * 2. Interests (then landmarks) take turns with their notable places, so no
 *    single kind of place (e.g. restaurants) crowds out the others.
 * 3. Whatever room is left goes to the highest-scoring places overall.
 */
function selectBalanced<T extends { id: string; name: string; category: string; score: number }>(
  pools: Map<string, T[]>,
  order: string[],
  maxResults: number,
): T[] {
  const selected: T[] = [];
  const seenIds = new Set<string>();
  const seenNames = new Set<string>();
  const perCategory = new Map<string, number>();

  const take = (item: T, enforceCategoryCap = true): boolean => {
    if (selected.length >= maxResults) return false;
    const nameKey = item.name.normalize("NFKC").toLowerCase().replace(/\s+/g, " ");
    if (seenIds.has(item.id) || seenNames.has(nameKey)) return false;
    const count = perCategory.get(item.category) ?? 0;
    if (enforceCategoryCap && count >= MAX_PER_CATEGORY) return false;
    seenIds.add(item.id);
    seenNames.add(nameKey);
    perCategory.set(item.category, count + 1);
    selected.push(item);
    return true;
  };

  for (const key of order.filter((name) => name !== LANDMARKS)) {
    let taken = 0;
    for (const item of pools.get(key) ?? []) {
      if (taken >= GUARANTEED_PER_INTEREST) break;
      if (take(item)) taken += 1;
    }
  }

  const cursors = new Map(order.map((key) => [key, 0]));
  let progressed = true;
  while (selected.length < maxResults && progressed) {
    progressed = false;
    for (const key of order) {
      const pool = pools.get(key) ?? [];
      let cursor = cursors.get(key) ?? 0;
      while (cursor < pool.length && pool[cursor]!.score >= MIN_ROUND_ROBIN_SCORE) {
        if (take(pool[cursor++]!)) {
          progressed = true;
          break;
        }
      }
      cursors.set(key, cursor);
    }
  }

  const rest = [...new Set([...pools.values()].flat())].sort((a, b) => b.score - a.score);
  for (const item of rest) take(item);
  for (const item of rest) take(item, false);
  return selected;
}

export const searchActivities = withRedisCache<SearchActivitiesParams, ActivityOption[]>({
  namespace: "geoapify:activities:v2",
  ttlSeconds: 6 * 3600,
  keyBuilder: (params) => JSON.stringify([
    params.cityName.trim().toLowerCase(),
    resolveInterests(params.tags, params.freeText),
    params.radiusMeters ?? null,
    params.maxResults ?? DEFAULT_MAX_RESULTS,
  ]),
  fn: async (params) => {
    const radius = params.radiusMeters;
    if (radius !== undefined && (!Number.isFinite(radius) || radius <= 0)) {
      throw new RangeError("radiusMeters must be positive and finite.");
    }
    const limit = params.maxResults ?? DEFAULT_MAX_RESULTS;
    const maxResults = Number.isFinite(limit) ? Math.max(0, Math.trunc(limit)) : DEFAULT_MAX_RESULTS;
    if (maxResults === 0) return [];

    const apiKey = process.env.GEOAPIFY_API_KEY?.trim();
    if (!apiKey) throw new UpstreamApiError(GEOAPIFY_HOST, null, "GEOAPIFY_API_KEY is required.");
    const { name: city, lat, lon } = await geocodeCity(params.cityName);
    const center = { lat, lng: lon };

    const requested = resolveInterests(params.tags, params.freeText).filter((key) => key !== LANDMARKS);
    // Stated interests lead; landmarks always fill in so the list is never all restaurants.
    const order = requested.length ? [...requested, LANDMARKS] : DEFAULT_INTERESTS;

    const queries = [
      ...LANDMARK_QUERIES.map((query) => ({ query, landmark: true })),
      ...order.flatMap((key) => {
        const query = INTERESTS[key]!.fetch;
        return query ? [{ query, landmark: false }] : [];
      }),
    ];
    const settled = await Promise.allSettled(queries.map(({ query }) => fetchPlaces(apiKey, center, query, radius)));
    if (settled.every((result) => result.status === "rejected")) {
      throw (settled[0] as PromiseRejectedResult).reason;
    }

    // One candidate per place; the same monument is often mapped twice
    // (as a building and as a museum), so Wikidata IDs dedupe too.
    const byKey = new Map<string, Candidate>();
    settled.forEach((result, index) => {
      if (result.status !== "fulfilled") return;
      const { query, landmark } = queries[index]!;
      const radiusKm = radius !== undefined ? radius / 1000 : query.radiusKm;
      for (const feature of result.value) {
        const candidate = toCandidate(feature, center, radiusKm, landmark);
        if (!candidate) continue;
        const key = candidate.wikidataId ?? text(candidate.properties.place_id) ?? candidate.name.toLowerCase();
        const existing = byKey.get(key);
        if (existing) {
          existing.categories = [...new Set([...existing.categories, ...candidate.categories])];
          existing.fromLandmarkQuery ||= landmark;
        } else {
          byKey.set(key, candidate);
        }
      }
    });
    const candidates = [...byKey.values()];

    const sitelinks = await fetchSitelinks([...new Set(candidates.flatMap(({ wikidataId: id }) => (id ? [id] : [])))]);
    for (const candidate of candidates) {
      candidate.score = scoreCandidate(candidate, candidate.wikidataId ? sitelinks.get(candidate.wikidataId) : undefined);
    }

    const activities = new Map<Candidate, ActivityOption & { score: number }>();
    const interestsOf = (candidate: Candidate) =>
      requested.filter((key) => hasCategory(candidate.categories, INTERESTS[key]!.categories));
    for (const candidate of candidates) {
      const activity = toActivity(
        candidate,
        city,
        candidate.wikidataId ? sitelinks.get(candidate.wikidataId) : undefined,
        interestsOf(candidate),
      );
      if (activity) activities.set(candidate, { ...activity, score: candidate.score });
    }

    const pools = new Map<string, (ActivityOption & { score: number })[]>();
    for (const key of order) {
      const interest = INTERESTS[key]!;
      const pool = [...activities.entries()]
        .filter(([candidate]) => (key === LANDMARKS
          ? candidate.fromLandmarkQuery && !hasCategory(candidate.categories, WEAK_CATEGORIES)
          : hasCategory(candidate.categories, interest.categories)))
        .map(([, activity]) => activity)
        // Places serving several of the traveller's interests rank higher.
        .sort((a, b) => (b.score + (b.matchedInterests?.length ?? 0) * 0.5) - (a.score + (a.matchedInterests?.length ?? 0) * 0.5));
      pools.set(key, pool);
    }

    return selectBalanced(pools, order, maxResults).map(({ score: _score, ...activity }) => activity);
  },
});
