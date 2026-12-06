import { StayOptionSchema, type BudgetPriority, type StayOption, type StayPreference } from "@vacation/contracts";
import { withRedisCache } from "../lib/cache.js";
import { fetchJsonWithTimeout, UpstreamApiError } from "../lib/http.js";
import { geocodeCity } from "./weather.js";

const LITEAPI_HOST = "api.liteapi.travel";
const BASE_URL = `https://${LITEAPI_HOST}/v3.0`;
const CATALOG_TTL_SECONDS = 6 * 60 * 60;
const NO_AVAILABILITY = 2001;

interface HotelLocation {
  cityName: string;
  countryCode: string;
}

export interface SearchStaysParams extends Omit<HotelLocation, "countryCode"> {
  /** ISO 3166-1 alpha-2. When omitted, it is resolved by geocoding cityName. */
  countryCode?: string;
  /** Requirements a stay must satisfy; matching stays are returned in preference to others. */
  preferences?: StayPreference[];
  /** How to trade price against quality and location when ranking. Default "balanced". */
  priority?: BudgetPriority;
  checkIn: string;
  checkOut: string;
  adults: number;
  childrenAges?: number[];
  currency?: string;
  maxBudgetTotal?: number;
  maxResults?: number;
}

export interface StayRateCheck {
  available: boolean;
  verifiedTotalPrice?: number;
  currency?: string;
  prebookId?: string;
  verifiedAt: string;
}

interface LiteApiResponse<T> {
  data?: T;
  error?: { code?: number };
}

interface LiteApiHotel {
  id: string;
  name: string;
  hotelDescription?: string;
  hotelTypeId?: number;
  neighborhood?: string;
  address?: string;
  city?: string;
  rating?: number;
  reviewCount?: number;
  stars?: number;
  latitude?: number;
  longitude?: number;
  main_photo?: string;
  thumbnail?: string;
  hotelFacilities?: string[];
  amenities?: string[];
  facilityIds?: number[];
}

type CatalogHotel = Pick<StayOption, "id" | "name" | "neighborhood" | "rating" | "reviewCount" | "imageUrl" | "amenities" | "stars"> & {
  facilityIds: number[];
  hotelTypeId?: number;
  lat?: number;
  lng?: number;
  /** Preferences evidenced by the hotel description (kept instead of the full text). */
  descriptionMatches: StayPreference[];
};

/** Production keys return bookable live rates; sandbox keys return test data. */
function stayProvider(): StayOption["provider"] {
  return process.env.LITEAPI_API_KEY?.trim().startsWith("prod_") ? "liteapi" : "liteapi_sandbox";
}

// LiteAPI property types that are self-contained units (normally with a kitchen).
const APARTMENT_TYPE_IDS = [201, 207, 213, 219, 220, 228, 229, 230, 250, 257];

interface PreferenceRule {
  facilityIds?: number[];
  hotelTypeIds?: number[];
  description?: RegExp;
}

// Facility IDs from GET /data/facilities; hotel types from GET /data/hotelTypes.
const PREFERENCE_RULES: Record<StayPreference, PreferenceRule> = {
  kitchen: { hotelTypeIds: APARTMENT_TYPE_IDS, description: /\bkitchen(ette)?s?\b|self[- ]catering/i },
  apartment: { hotelTypeIds: APARTMENT_TYPE_IDS },
  quiet: { facilityIds: [64], description: /\b(quiet|peaceful|tranquil|soundproof(ed)?|calm)\b/i },
  pool: { facilityIds: [103, 104, 301], description: /\b(swimming )?pool\b/i },
  parking: { facilityIds: [2, 674] },
  pets: { facilityIds: [4] },
  family: { facilityIds: [28] },
  breakfast: { facilityIds: [529], description: /\bbreakfast\b/i },
  spa: { facilityIds: [54, 557], description: /\bspa\b|wellness/i },
  gym: { facilityIds: [11, 492] },
  accessible: { facilityIds: [25] },
  air_conditioning: { facilityIds: [109], description: /air[- ]condition/i },
  wifi: { facilityIds: [47, 107], description: /\bwi-?fi\b/i },
  non_smoking: { facilityIds: [16, 108] },
};

function describedPreferences(description: string | undefined): StayPreference[] {
  if (!description) return [];
  return (Object.entries(PREFERENCE_RULES) as [StayPreference, PreferenceRule][])
    .filter(([, rule]) => rule.description?.test(description))
    .map(([preference]) => preference);
}

function matchPreferences(hotel: CatalogHotel, preferences: StayPreference[]): StayPreference[] {
  return preferences.filter((preference) => {
    const rule = PREFERENCE_RULES[preference];
    return (hotel.hotelTypeId !== undefined && rule.hotelTypeIds?.includes(hotel.hotelTypeId))
      || rule.facilityIds?.some((id) => hotel.facilityIds.includes(id))
      || hotel.descriptionMatches.includes(preference);
  });
}

interface LiteApiRoomRate {
  offerId?: string;
  retailRate?: { total?: { amount: number | string; currency: string }[] };
  cancellationPolicies?: { refundableTag?: string };
}

interface LiteApiHotelRates {
  hotelId: string;
  roomTypes?: { offerId?: string; rates?: LiteApiRoomRate[] }[];
}

interface LiteApiPrebook {
  prebookId?: string;
  price?: number | string;
  currency?: string;
  available?: boolean;
}

interface StayRate {
  offerId: string;
  totalPrice: number;
  currency: string;
  cancellationPolicy: "Free cancellation" | "Non-refundable";
}

/** Public Google Maps lookup for the property, so users can verify it is a real place. */
function hotelMapsUrl(name: string, neighborhood: string, city: string): string {
  const parts = [name, neighborhood, city].filter((part, i, all) => part && all.indexOf(part) === i);
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(parts.join(", "))}`;
}

function liteApiHeaders(): Record<string, string> {
  const apiKey = process.env.LITEAPI_API_KEY?.trim();
  if (!apiKey) throw new UpstreamApiError(LITEAPI_HOST, null, "LITEAPI_API_KEY is required.");
  return { "X-API-Key": apiKey, "Accept": "application/json", "Content-Type": "application/json" };
}

function text(value: unknown): string | undefined {
  return typeof value === "string" ? value.trim() || undefined : undefined;
}

function nonnegativeNumber(value: unknown): number | undefined {
  const amount = typeof value === "number" ? value : Number(text(value));
  return Number.isFinite(amount) && amount >= 0 ? amount : undefined;
}

function firstAmenities(values: unknown[]): string[] {
  return [...new Set(values.map(text).filter((value) => value !== undefined))].slice(0, 6);
}

interface CatalogQuery extends HotelLocation {
  limit: number;
  hotelTypeIds?: number[];
}

const getHotelCatalog = withRedisCache<CatalogQuery, CatalogHotel[]>({
  namespace: "liteapi:hotels:v3",
  ttlSeconds: CATALOG_TTL_SECONDS,
  keyBuilder: ({ cityName, countryCode, limit, hotelTypeIds }) =>
    JSON.stringify([cityName, countryCode, limit, hotelTypeIds ?? []]),
  fn: async ({ cityName, countryCode, limit, hotelTypeIds }) => {
    const query = new URLSearchParams({ countryCode, cityName, limit: String(limit) });
    if (hotelTypeIds?.length) query.set("hotelTypeIds", hotelTypeIds.join(","));
    const response = await fetchJsonWithTimeout<LiteApiResponse<LiteApiHotel[]>>(
      `${BASE_URL}/data/hotels?${query}`,
      { method: "GET", headers: liteApiHeaders() },
    );
    if (!Array.isArray(response?.data)) {
      throw new UpstreamApiError(LITEAPI_HOST, 200, "LiteAPI returned an invalid hotel catalog.");
    }

    const hotels = new Map<string, CatalogHotel>();
    for (const hotel of response.data.slice(0, limit)) {
      const id = text(hotel?.id);
      const name = text(hotel?.name);
      if (!id || !name || hotels.has(id)) continue;

      const image = StayOptionSchema.shape.imageUrl.safeParse(text(hotel.main_photo) ?? text(hotel.thumbnail));
      const rating = StayOptionSchema.shape.rating.safeParse(nonnegativeNumber(hotel.rating));
      const reviewCount = StayOptionSchema.shape.reviewCount.safeParse(nonnegativeNumber(hotel.reviewCount));
      const amenities = hotel.hotelFacilities ?? hotel.amenities;
      const stars = StayOptionSchema.shape.stars.safeParse(nonnegativeNumber(hotel.stars));
      const hasCoordinates = typeof hotel.latitude === "number" && typeof hotel.longitude === "number"
        && Number.isFinite(hotel.latitude) && Number.isFinite(hotel.longitude)
        && !(hotel.latitude === 0 && hotel.longitude === 0);
      hotels.set(id, {
        id,
        name,
        neighborhood: text(hotel.neighborhood) ?? text(hotel.address) ?? text(hotel.city) ?? cityName,
        rating: rating.success ? rating.data : 0,
        reviewCount: reviewCount.success ? reviewCount.data : 0,
        imageUrl: image.success ? image.data : undefined,
        amenities: Array.isArray(amenities) ? firstAmenities(amenities) : [],
        facilityIds: Array.isArray(hotel.facilityIds) ? hotel.facilityIds.filter(Number.isInteger) : [],
        ...(typeof hotel.hotelTypeId === "number" ? { hotelTypeId: hotel.hotelTypeId } : {}),
        ...(stars.success && stars.data !== undefined && stars.data > 0 ? { stars: stars.data } : {}),
        ...(hasCoordinates ? { lat: hotel.latitude, lng: hotel.longitude } : {}),
        descriptionMatches: describedPreferences(text(hotel.hotelDescription)),
      });
    }
    return [...hotels.values()];
  },
});

const getFacilityNames = withRedisCache<undefined, Record<number, string>>({
  namespace: "liteapi:facilities:v1",
  ttlSeconds: CATALOG_TTL_SECONDS,
  keyBuilder: () => "names",
  fn: async () => {
    const response = await fetchJsonWithTimeout<LiteApiResponse<{ facility_id?: number; facility?: string; facilityId?: number; id?: number; name?: string }[]>>(
      `${BASE_URL}/data/facilities`,
      { method: "GET", headers: liteApiHeaders() },
    );
    if (!Array.isArray(response?.data)) {
      throw new UpstreamApiError(LITEAPI_HOST, 200, "LiteAPI returned an invalid facility list.");
    }

    const names: Record<number, string> = {};
    for (const facility of response.data) {
      // The API returns { facility_id, facility }; older shapes used { facilityId | id, name }.
      const id = facility?.facility_id ?? facility?.facilityId ?? facility?.id;
      const name = text(facility?.facility) ?? text(facility?.name);
      if (typeof id === "number" && Number.isInteger(id) && name) names[id] = name;
    }
    return names;
  },
});

function cheapestRates(hotelRates: LiteApiHotelRates[], currency: string): Map<string, StayRate> {
  const cheapest = new Map<string, StayRate>();
  for (const hotel of hotelRates) {
    if (typeof hotel?.hotelId !== "string" || !Array.isArray(hotel.roomTypes)) continue;
    for (const room of hotel.roomTypes) {
      if (!Array.isArray(room?.rates)) continue;
      for (const rate of room.rates) {
        const totals = rate?.retailRate?.total;
        const offerId = text(room.offerId) ?? text(rate?.offerId);
        if (!offerId || !Array.isArray(totals)) continue;

        const total = totals.find((entry) => text(entry?.currency)?.toUpperCase() === currency
          && nonnegativeNumber(entry.amount) !== undefined);
        const totalPrice = nonnegativeNumber(total?.amount);
        const previous = cheapest.get(hotel.hotelId);
        if (totalPrice === undefined || (previous && previous.totalPrice <= totalPrice)) continue;

        cheapest.set(hotel.hotelId, {
          offerId,
          totalPrice,
          currency,
          cancellationPolicy: rate.cancellationPolicies?.refundableTag === "RFN"
            ? "Free cancellation"
            : "Non-refundable",
        });
      }
    }
  }
  return cheapest;
}

const DEFAULT_CATALOG_SIZE = 100;
const PREFERENCE_CATALOG_SIZE = 150;
const MAX_RATE_HOTELS = 40;
/** Beyond this, a stay is rarely a sensible base for a city trip. */
const MAX_DISTANCE_KM = 8;
/** Rated below this, a stay only appears when nothing better exists. */
const MIN_GOOD_RATING = 7;
/** Filters are relaxed whenever they would leave fewer hotels than this to price. */
const MIN_POOL = 12;
const HOSTEL_TYPE_ID = 203;

/** Price-vs-quality weights per budget priority; quality covers rating, stars and location. */
const PRIORITY_WEIGHTS: Record<BudgetPriority, { quality: number; price: number }> = {
  cheapest: { quality: 0.35, price: 0.65 },
  balanced: { quality: 0.6, price: 0.4 },
  comfort: { quality: 0.85, price: 0.15 },
};

function distanceKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

interface RankedHotel {
  hotel: CatalogHotel;
  matched: StayPreference[];
  distanceKm?: number;
  /** 0-1: guest rating (trusted more with more reviews), stars, closeness to the centre. */
  quality: number;
}

function hotelQuality(hotel: CatalogHotel, distance: number | undefined): number {
  // An unrated hotel is treated as mediocre rather than terrible or great.
  const rating = hotel.rating > 0 ? hotel.rating : 7;
  const ratingScore = Math.min(1, Math.max(0, (rating - 6) / 4));
  const confidence = Math.min(1, Math.log10(hotel.reviewCount + 1) / 3); // ~1000 reviews = full trust
  const trustedRating = ratingScore * (0.55 + 0.45 * confidence);
  const starScore = hotel.stars !== undefined ? Math.min(1, Math.max(0, (hotel.stars - 2) / 3)) : 0.4;
  const locationScore = distance === undefined ? 0.5 : 1 - Math.min(1, distance / MAX_DISTANCE_KM);
  return 0.6 * trustedRating + 0.15 * starScore + 0.25 * locationScore;
}

/** Applies `keep` unless that would leave too few hotels to choose from. */
function softFilter<T>(items: T[], keep: (item: T) => boolean): T[] {
  const kept = items.filter(keep);
  return kept.length >= Math.min(MIN_POOL, items.length) ? kept : items;
}

/**
 * Picks the hotels worth pricing: well-rated, central properties of the
 * right kind (no hostels unless the traveller wants the cheapest trip),
 * with preference matches first when the traveller has requirements.
 */
async function candidateHotels(
  location: HotelLocation,
  preferences: StayPreference[],
  center: { lat: number; lng: number } | undefined,
  priority: BudgetPriority,
): Promise<RankedHotel[]> {
  const wantsUnit = preferences.includes("kitchen") || preferences.includes("apartment");
  const limit = preferences.length ? PREFERENCE_CATALOG_SIZE : DEFAULT_CATALOG_SIZE;
  const [general, units] = await Promise.all([
    getHotelCatalog({ ...location, limit }),
    wantsUnit
      ? getHotelCatalog({ ...location, limit: PREFERENCE_CATALOG_SIZE, hotelTypeIds: APARTMENT_TYPE_IDS })
      : Promise.resolve({ data: [] as CatalogHotel[] }),
  ]);
  const byId = new Map<string, CatalogHotel>();
  for (const hotel of [...units.data, ...general.data]) byId.set(hotel.id, hotel);

  let ranked: RankedHotel[] = [...byId.values()].map((hotel) => {
    const distance = center && hotel.lat !== undefined && hotel.lng !== undefined
      ? distanceKm(center, { lat: hotel.lat, lng: hotel.lng })
      : undefined;
    return { hotel, matched: matchPreferences(hotel, preferences), distanceKm: distance, quality: hotelQuality(hotel, distance) };
  });

  ranked = softFilter(ranked, ({ distanceKm: distance }) => distance === undefined || distance <= MAX_DISTANCE_KM);
  if (priority !== "cheapest") ranked = softFilter(ranked, ({ hotel }) => hotel.hotelTypeId !== HOSTEL_TYPE_ID);
  ranked = softFilter(ranked, ({ hotel }) => hotel.rating === 0 || hotel.rating >= MIN_GOOD_RATING);

  return ranked
    .sort((a, b) => b.matched.length - a.matched.length || b.quality - a.quality)
    .slice(0, MAX_RATE_HOTELS);
}

/**
 * Final order: quality and price blended by the traveller's budget
 * priority. Price is judged relative to the other priced stays, so a
 * slightly dearer but much better-rated, central hotel can win.
 */
function rankPricedStays<T extends { stay: StayOption; quality: number }>(options: T[], priority: BudgetPriority): T[] {
  const prices = options.map(({ stay }) => stay.totalPrice);
  const min = Math.min(...prices);
  const max = Math.max(...prices);
  const weights = PRIORITY_WEIGHTS[priority];
  const fit = ({ stay, quality }: T) => {
    const priceScore = max > min ? 1 - (stay.totalPrice - min) / (max - min) : 1;
    const flexibility = stay.cancellationPolicy === "Free cancellation" ? 0.03 : 0;
    return weights.quality * quality + weights.price * priceScore + flexibility;
  };
  const scores = new Map(options.map((option) => [option, fit(option)]));
  return [...options].sort((a, b) => scores.get(b)! - scores.get(a)! || a.stay.totalPrice - b.stay.totalPrice);
}

const searchStaysCached = withRedisCache<SearchStaysParams & HotelLocation & { center?: { lat: number; lng: number } }, StayOption[]>({
  namespace: `liteapi:stays:v6:${stayProvider()}`,
  ttlSeconds: 900,
  keyBuilder: (params) => JSON.stringify([
    params.cityName.trim(),
    params.countryCode.trim().toUpperCase(),
    params.checkIn,
    params.checkOut,
    params.adults,
    params.childrenAges ?? [],
    (params.currency ?? "EUR").trim().toUpperCase(),
    params.maxBudgetTotal ?? null,
    params.maxResults ?? 15,
    // matchedPreferences preserves the requested order in the returned stays.
    [...new Set(params.preferences ?? [])],
    params.priority ?? "balanced",
  ]),
  fn: async (params) => {
    const checkIn = StayOptionSchema.shape.checkIn.parse(params.checkIn);
    const checkOut = StayOptionSchema.shape.checkOut.parse(params.checkOut);
    const nights = (Date.parse(checkOut) - Date.parse(checkIn)) / 86_400_000;
    if (nights < 1) throw new RangeError("checkOut must be after checkIn.");

    const currency = StayOptionSchema.shape.currency.parse(params.currency ?? "EUR");
    const limit = params.maxResults ?? 15;
    const maxResults = Number.isFinite(limit) ? Math.max(0, Math.trunc(limit)) : 15;
    if (maxResults === 0) return [];

    const preferences = [...new Set(params.preferences ?? [])];
    const priority = params.priority ?? "balanced";
    const candidates = await candidateHotels({
      cityName: params.cityName.trim(),
      countryCode: params.countryCode.trim().toUpperCase(),
    }, preferences, params.center, priority);
    if (candidates.length === 0) return [];
    const hotels = candidates.map(({ hotel }) => hotel);
    const candidateById = new Map(candidates.map((candidate) => [candidate.hotel.id, candidate]));

    const response = await fetchJsonWithTimeout<LiteApiResponse<LiteApiHotelRates[]>>(
      `${BASE_URL}/hotels/rates`,
      {
        method: "POST",
        // Live rate searches routinely take 12-20 s under parallel load.
        timeoutMs: 25_000,
        headers: liteApiHeaders(),
        body: JSON.stringify({
          hotelIds: hotels.map(({ id }) => id),
          checkin: checkIn,
          checkout: checkOut,
          currency,
          guestNationality: "US",
          occupancies: [{ adults: params.adults, children: params.childrenAges ?? [] }],
        }),
      },
    );
    if (response?.error?.code === NO_AVAILABILITY) return [];
    if (!Array.isArray(response?.data)) {
      throw new UpstreamApiError(LITEAPI_HOST, 200, "LiteAPI returned an invalid hotel rate response.");
    }

    const rates = cheapestRates(response.data, currency);
    const budget = params.maxBudgetTotal === undefined ? Infinity : params.maxBudgetTotal * 1.15;
    const budgetLimit = budget * (1 + Number.EPSILON);
    const options: { stay: StayOption; facilityIds: number[]; matched: StayPreference[]; quality: number }[] = [];
    for (const hotel of hotels) {
      const rate = rates.get(hotel.id);
      if (!rate || rate.totalPrice > budgetLimit) continue;
      const candidate = candidateById.get(hotel.id);

      const result = StayOptionSchema.safeParse({
        id: rate.offerId,
        provider: stayProvider(),
        name: hotel.name,
        neighborhood: hotel.neighborhood,
        rating: hotel.rating,
        reviewCount: hotel.reviewCount,
        checkIn,
        checkOut,
        nightlyPrice: Math.round(rate.totalPrice / nights),
        totalPrice: rate.totalPrice,
        currency: rate.currency,
        amenities: hotel.amenities,
        imageUrl: hotel.imageUrl,
        cancellationPolicy: rate.cancellationPolicy,
        deepLinkUrl: hotelMapsUrl(hotel.name, hotel.neighborhood, params.cityName.trim()),
        ...(hotel.stars !== undefined ? { stars: hotel.stars } : {}),
        ...(candidate?.distanceKm !== undefined ? { distanceKm: Math.round(candidate.distanceKm * 10) / 10 } : {}),
      });
      if (!result.success) continue;
      const matched = candidate?.matched ?? [];
      options.push({
        stay: preferences.length ? { ...result.data, matchedPreferences: matched } : result.data,
        facilityIds: hotel.facilityIds,
        matched,
        quality: candidate?.quality ?? 0,
      });
    }
    if (options.length === 0) return [];

    // Stays meeting every preference win outright; only when none are
    // available do partial matches (most preferences met first) fill in.
    const fullMatches = options.filter(({ matched }) => matched.length === preferences.length);
    const pool = rankPricedStays(fullMatches.length > 0 ? fullMatches : options, priority)
      .sort((a, b) => b.matched.length - a.matched.length); // stable: keeps the fit order within each group
    const selected = pool.slice(0, maxResults);
    if (!selected.some(({ stay, facilityIds }) => stay.amenities.length < 6 && facilityIds.length > 0)) {
      return selected.map(({ stay }) => stay);
    }

    const facilities = await getFacilityNames(undefined).catch(() => undefined);
    // List the facilities that back the requested preferences first.
    const wanted = new Set(preferences.flatMap((preference) => PREFERENCE_RULES[preference].facilityIds ?? []));
    return selected.map(({ stay, facilityIds }) => ({
      ...stay,
      amenities: firstAmenities([
        ...facilityIds.filter((id) => wanted.has(id)).map((id) => facilities?.data[id]),
        ...stay.amenities,
        ...facilityIds.filter((id) => !wanted.has(id)).map((id) => facilities?.data[id]),
      ]),
    }));
  },
});

export async function searchStays(params: SearchStaysParams) {
  // The city centre anchors the location score; ranking still works without it.
  const city = await geocodeCity(params.cityName).catch(() => undefined);
  const countryCode = params.countryCode?.trim() || city?.countryCode;
  if (!countryCode) throw new UpstreamApiError("geocoding-api.open-meteo.com", 404, "Could not resolve the city's country.");
  return searchStaysCached({ ...params, countryCode, ...(city ? { center: { lat: city.lat, lng: city.lon } } : {}) });
}

export async function checkStayRate({ offerId }: { offerId: string }): Promise<StayRateCheck> {
  if (!offerId.trim()) throw new RangeError("offerId is required.");

  const headers = liteApiHeaders();
  let response: Response;
  try {
    // Prebook creates a session. Send it once and read the provider's error code on rejection.
    response = await fetch(`${BASE_URL}/rates/prebook`, {
      method: "POST",
      headers,
      signal: AbortSignal.timeout(12_000),
      body: JSON.stringify({ offerId, usePaymentSdk: false }),
    });
  } catch {
    throw new UpstreamApiError(LITEAPI_HOST, null, "LiteAPI prebook request failed.");
  }

  const payload = (await response.json().catch(() => undefined)) as LiteApiResponse<LiteApiPrebook> | undefined;
  const verifiedAt = new Date().toISOString();
  if (payload?.error?.code === NO_AVAILABILITY || (response.ok && payload?.data?.available === false)) {
    return { available: false, verifiedAt };
  }
  if (!response.ok) {
    throw new UpstreamApiError(LITEAPI_HOST, response.status, `LiteAPI prebook failed with HTTP ${response.status}.`);
  }

  const prebookId = text(payload?.data?.prebookId);
  if (!prebookId || payload?.error) {
    throw new UpstreamApiError(LITEAPI_HOST, response.status, "LiteAPI returned an invalid prebook response.");
  }

  const verifiedTotalPrice = nonnegativeNumber(payload?.data?.price);
  const currency = StayOptionSchema.shape.currency.safeParse(payload?.data?.currency);
  return {
    available: true,
    prebookId,
    verifiedAt,
    ...(verifiedTotalPrice === undefined ? {} : { verifiedTotalPrice }),
    ...(currency.success ? { currency: currency.data } : {}),
  };
}
