import { StayOptionSchema, type StayOption } from "@vacation/contracts";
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
};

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

const getHotelCatalog = withRedisCache<HotelLocation, CatalogHotel[]>({
  namespace: "liteapi:hotels:v1",
  ttlSeconds: CATALOG_TTL_SECONDS,
  keyBuilder: ({ cityName, countryCode }) => JSON.stringify([cityName, countryCode]),
  fn: async ({ cityName, countryCode }) => {
    const response = await fetchJsonWithTimeout<LiteApiResponse<LiteApiHotel[]>>(
      `${BASE_URL}/data/hotels?countryCode=${encodeURIComponent(countryCode)}&cityName=${encodeURIComponent(cityName)}&limit=25`,
      { method: "GET", headers: liteApiHeaders() },
    );
    if (!Array.isArray(response?.data)) {
      throw new UpstreamApiError(LITEAPI_HOST, 200, "LiteAPI returned an invalid hotel catalog.");
    }

    const hotels = new Map<string, CatalogHotel>();
    for (const hotel of response.data.slice(0, 25)) {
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
    const response = await fetchJsonWithTimeout<LiteApiResponse<{ facilityId?: number; id?: number; name?: string }[]>>(
      `${BASE_URL}/data/facilities`,
      { method: "GET", headers: liteApiHeaders() },
    );
    if (!Array.isArray(response?.data)) {
      throw new UpstreamApiError(LITEAPI_HOST, 200, "LiteAPI returned an invalid facility list.");
    }

    const names: Record<number, string> = {};
    for (const facility of response.data) {
      const id = facility?.facilityId ?? facility?.id;
      const name = text(facility?.name);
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

const searchStaysCached = withRedisCache<SearchStaysParams & HotelLocation, StayOption[]>({
  namespace: "liteapi:stays:v1",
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

    const { data: hotels } = await getHotelCatalog({
      cityName: params.cityName.trim(),
      countryCode: params.countryCode.trim().toUpperCase(),
    });
    if (hotels.length === 0) return [];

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
    const options: { stay: StayOption; facilityIds: number[] }[] = [];
    for (const hotel of hotels) {
      const rate = rates.get(hotel.id);
      if (!rate || rate.totalPrice > budgetLimit) continue;

      const result = StayOptionSchema.safeParse({
        id: rate.offerId,
        provider: "liteapi_sandbox",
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
      if (result.success) options.push({ stay: result.data, facilityIds: hotel.facilityIds });
    }

    options.sort((a, b) => stayValue(b.stay) - stayValue(a.stay) || a.stay.totalPrice - b.stay.totalPrice);
    const selected = options.slice(0, maxResults);
    if (!selected.some(({ stay, facilityIds }) => stay.amenities.length < 6 && facilityIds.length > 0)) {
      return selected.map(({ stay }) => stay);
    }

    const facilities = await getFacilityNames(undefined).catch(() => undefined);
    return selected.map(({ stay, facilityIds }) => ({
      ...stay,
      amenities: firstAmenities([...stay.amenities, ...facilityIds.map((id) => facilities?.data[id])]),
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
