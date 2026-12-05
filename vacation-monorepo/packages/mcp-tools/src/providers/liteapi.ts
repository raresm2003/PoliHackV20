import { StayOptionSchema, type StayOption, type StayPreference } from "@vacation/contracts";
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
  main_photo?: string;
  thumbnail?: string;
  hotelFacilities?: string[];
  amenities?: string[];
  facilityIds?: number[];
}

type CatalogHotel = Pick<StayOption, "id" | "name" | "neighborhood" | "rating" | "reviewCount" | "imageUrl" | "amenities"> & {
  facilityIds: number[];
  hotelTypeId?: number;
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
  namespace: "liteapi:hotels:v2",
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

function stayValue(stay: StayOption): number {
  return stay.rating / Math.max(stay.totalPrice, Number.EPSILON);
}

const DEFAULT_CATALOG_SIZE = 25;
const PREFERENCE_CATALOG_SIZE = 100;
const MAX_RATE_HOTELS = 50;

/**
 * Picks the hotels to price: without preferences, the city's top listings;
 * with preferences, a wider catalog (plus self-catering property types when a
 * kitchen or apartment is wanted) ranked by how many preferences each meets.
 */
async function candidateHotels(location: HotelLocation, preferences: StayPreference[]) {
  if (preferences.length === 0) {
    const { data } = await getHotelCatalog({ ...location, limit: DEFAULT_CATALOG_SIZE });
    return data.map((hotel) => ({ hotel, matched: [] as StayPreference[] }));
  }

  const wantsUnit = preferences.includes("kitchen") || preferences.includes("apartment");
  const [general, units] = await Promise.all([
    getHotelCatalog({ ...location, limit: PREFERENCE_CATALOG_SIZE }),
    wantsUnit
      ? getHotelCatalog({ ...location, limit: PREFERENCE_CATALOG_SIZE, hotelTypeIds: APARTMENT_TYPE_IDS })
      : Promise.resolve({ data: [] as CatalogHotel[] }),
  ]);
  const byId = new Map<string, CatalogHotel>();
  for (const hotel of [...units.data, ...general.data]) byId.set(hotel.id, hotel);

  return [...byId.values()]
    .map((hotel) => ({ hotel, matched: matchPreferences(hotel, preferences) }))
    .sort((a, b) => b.matched.length - a.matched.length)
    .slice(0, MAX_RATE_HOTELS);
}

const searchStaysCached = withRedisCache<SearchStaysParams & HotelLocation, StayOption[]>({
  namespace: `liteapi:stays:v3:${stayProvider()}`,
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
    [...new Set(params.preferences ?? [])].sort(),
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
    const candidates = await candidateHotels({
      cityName: params.cityName.trim(),
      countryCode: params.countryCode.trim().toUpperCase(),
    }, preferences);
    if (candidates.length === 0) return [];
    const hotels = candidates.map(({ hotel }) => hotel);
    const matchedById = new Map(candidates.map(({ hotel, matched }) => [hotel.id, matched]));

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
    const options: { stay: StayOption; facilityIds: number[]; matched: StayPreference[] }[] = [];
    for (const hotel of hotels) {
      const rate = rates.get(hotel.id);
      if (!rate || rate.totalPrice > budgetLimit) continue;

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
      });
      if (!result.success) continue;
      const matched = matchedById.get(hotel.id) ?? [];
      options.push({
        stay: preferences.length ? { ...result.data, matchedPreferences: matched } : result.data,
        facilityIds: hotel.facilityIds,
        matched,
      });
    }

    // Stays meeting every preference win outright; only when none are
    // available do partial matches (most preferences met first) fill in.
    const fullMatches = options.filter(({ matched }) => matched.length === preferences.length);
    const pool = fullMatches.length > 0 ? fullMatches : options;
    pool.sort((a, b) => b.matched.length - a.matched.length
      || stayValue(b.stay) - stayValue(a.stay)
      || a.stay.totalPrice - b.stay.totalPrice);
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
  const countryCode = params.countryCode?.trim() || (await geocodeCity(params.cityName)).countryCode;
  return searchStaysCached({ ...params, countryCode });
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
