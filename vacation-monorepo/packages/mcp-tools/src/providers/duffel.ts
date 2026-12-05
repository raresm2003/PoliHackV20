import { FlightOptionSchema, type FlightOption } from "@vacation/contracts";
import { withRedisCache } from "../lib/cache.js";
import { fetchJsonWithTimeout, UpstreamApiError } from "../lib/http.js";

const DUFFEL_HOST = "api.duffel.com";
const MILLISECONDS_PER_DAY = 86_400_000;

interface FlightRoute {
  originIata: string;
  destinationIata: string;
  adults: number;
}

export interface SearchFlightsParams extends FlightRoute {
  departureDate: string;
  returnDate: string;
  childrenAges?: number[];
  cabinClass?: "economy" | "premium_economy" | "business";
  maxResults?: number;
}

export interface ScanFlightPriceWindowParams extends FlightRoute {
  windowStart: string;
  windowEnd: string;
  tripLengthDays: number;
  preferWeekends?: boolean;
}

type FlightDates = Pick<SearchFlightsParams, "departureDate" | "returnDate">;

export interface FlightPriceSample extends FlightDates {
  minPrice: number;
  currency: string;
  directAvailable: boolean;
  sampleOfferCount: number;
}

export interface FlightPriceWindowFallback {
  fallback: true;
  error: "DUFFEL_UNAVAILABLE";
}

interface DuffelSegment {
  departing_at: string;
  arriving_at: string;
}

interface DuffelSlice {
  duration: string;
  segments: DuffelSegment[];
}

interface DuffelOffer {
  id: string;
  owner: { name: string; iata_code: string };
  slices: DuffelSlice[];
  total_amount: string;
  total_currency: string;
}

function parseDurationMinutes(duration: unknown): number {
  if (typeof duration !== "string") return NaN;
  const match = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?)?$/.exec(duration);
  if (!match || !match.slice(1).some(Boolean)) return NaN;
  const [, days = "0", hours = "0", minutes = "0", seconds = "0"] = match;
  return Number(days) * 1440 + Number(hours) * 60 + Number(minutes) + Number(seconds) / 60;
}

/** duffel_live_ tokens return real fares; duffel_test_ tokens return simulated offers. */
function flightProvider(): FlightOption["provider"] {
  return process.env.DUFFEL_ACCESS_TOKEN?.trim().startsWith("duffel_live_") ? "duffel" : "duffel_sandbox";
}

function normalizeOffer(offer: DuffelOffer, params: SearchFlightsParams): FlightOption | undefined {
  if (!Array.isArray(offer?.slices) || offer.slices.length !== 2) return;
  const [outbound, inbound] = offer.slices;
  if (!Array.isArray(outbound?.segments) || !Array.isArray(inbound?.segments)) return;

  const result = FlightOptionSchema.safeParse({
    id: offer.id,
    provider: flightProvider(),
    airlineName: offer.owner?.name,
    airlineCode: offer.owner?.iata_code,
    originIata: params.originIata,
    destinationIata: params.destinationIata,
    departureDate: params.departureDate,
    returnDate: params.returnDate,
    outboundDepartureTime: outbound.segments[0]?.departing_at,
    outboundArrivalTime: outbound.segments.at(-1)?.arriving_at,
    returnDepartureTime: inbound.segments[0]?.departing_at,
    returnArrivalTime: inbound.segments.at(-1)?.arriving_at,
    stops: Math.max(0, outbound.segments.length - 1, inbound.segments.length - 1),
    // Per-direction flight time (the longer leg), matching maxFlightHours semantics.
    durationMinutes: Math.round(Math.max(parseDurationMinutes(outbound.duration), parseDurationMinutes(inbound.duration))),
    totalPrice: typeof offer.total_amount === "string" && offer.total_amount.trim()
      ? Number(offer.total_amount)
      : NaN,
    currency: offer.total_currency,
  });
  return result.success ? result.data : undefined;
}

function flightScore(offer: FlightOption): number {
  // An extra hour of travel adds 15 units of the quoted currency to the score.
  return offer.totalPrice + offer.durationMinutes / 4;
}

function duffelReturnDate(params: SearchFlightsParams): string | null {
  // Duffel's sandbox no-offers scenario only applies to the one-way PVD to RAI request.
  const isNoOffersScenario = process.env.DUFFEL_ACCESS_TOKEN?.trim().startsWith("duffel_test_")
    && params.originIata.toUpperCase() === "PVD"
    && params.destinationIata.toUpperCase() === "RAI";
  return isNoOffersScenario ? null : params.returnDate;
}

export const searchFlights = withRedisCache<SearchFlightsParams, FlightOption[]>({
  // Test and live offers must never share cache entries.
  namespace: `duffel:flights:v2:${flightProvider()}`,
  ttlSeconds: 900,
  keyBuilder: (params) => JSON.stringify([
    params.originIata.toUpperCase(),
    params.destinationIata.toUpperCase(),
    params.departureDate,
    duffelReturnDate(params),
    params.adults,
    params.childrenAges ?? [],
    params.cabinClass ?? "economy",
    params.maxResults ?? 15,
  ]),
  fn: async (params) => {
    const token = process.env.DUFFEL_ACCESS_TOKEN;
    if (!token?.trim()) {
      throw new UpstreamApiError(DUFFEL_HOST, null, "DUFFEL_ACCESS_TOKEN is required.");
    }

    const origin = params.originIata.toUpperCase();
    const destination = params.destinationIata.toUpperCase();
    const slices = [{ origin, destination, departure_date: params.departureDate }];
    const returnDate = duffelReturnDate(params);
    if (returnDate !== null) {
      slices.push({ origin: destination, destination: origin, departure_date: returnDate });
    }

    const response = await fetchJsonWithTimeout<{ data: { offers: DuffelOffer[] } }>(
      `https://${DUFFEL_HOST}/air/offer_requests?return_offers=true`,
      {
        method: "POST",
        timeoutMs: 25_000,
        headers: {
          "Duffel-Version": "v2",
          "Authorization": `Bearer ${token}`,
          "Content-Type": "application/json",
          "Accept-Encoding": "gzip",
        },
        body: JSON.stringify({
          data: {
            passengers: [
              ...Array.from({ length: params.adults }, () => ({ type: "adult" })),
              ...(params.childrenAges ?? []).map((age) => ({ age })),
            ],
            slices,
            cabin_class: params.cabinClass ?? "economy",
          },
        }),
      },
    );
    if (!Array.isArray(response?.data?.offers)) {
      throw new UpstreamApiError(DUFFEL_HOST, 200, "Duffel returned an invalid offer response.");
    }

    const offers = response.data.offers.flatMap((offer) => normalizeOffer(offer, params) ?? []);
    offers.sort((a, b) => flightScore(a) - flightScore(b) || a.totalPrice - b.totalPrice);

    const limit = params.maxResults ?? 15;
    const maxResults = Number.isFinite(limit) ? Math.max(0, Math.trunc(limit)) : 15;
    const seen = new Set<string>();
    const selected: FlightOption[] = [];
    for (const offer of offers) {
      if (selected.length >= maxResults) break;
      const key = `${offer.airlineCode}:${offer.outboundDepartureTime.slice(0, 13)}:${offer.stops}`;
      if (seen.has(key)) continue;
      seen.add(key);
      selected.push(offer);
    }
    return selected;
  },
});

function toIsoDate(timestamp: number): string {
  return new Date(timestamp).toISOString().slice(0, 10);
}

function parseIsoDate(date: string): number {
  const timestamp = Date.parse(`${date}T00:00:00Z`);
  return Number.isFinite(timestamp) && toIsoDate(timestamp) === date ? timestamp : NaN;
}

function weekendPreference(departure: number, returnDate: number): number {
  const departureDay = new Date(departure).getUTCDay();
  const returnDay = new Date(returnDate).getUTCDay();
  return Number(departureDay === 4 || departureDay === 5) + Number(returnDay === 0 || returnDay === 1);
}

function candidateDates(params: ScanFlightPriceWindowParams): FlightDates[] {
  const { windowStart, windowEnd, tripLengthDays, preferWeekends } = params;
  if (!Number.isInteger(tripLengthDays) || tripLengthDays < 1) return [];

  const start = parseIsoDate(windowStart);
  const lastOffset = (parseIsoDate(windowEnd) - start) / MILLISECONDS_PER_DAY - tripLengthDays;
  if (!Number.isFinite(lastOffset) || lastOffset < 0) return [];

  const count = Math.min(5, lastOffset + 1);
  const spacing = lastOffset / Math.max(1, count - 1);
  const anchorAt = (index: number) => Math.round(index * spacing);
  const dateAt = (offset: number) => start + offset * MILLISECONDS_PER_DAY;

  return Array.from({ length: count }, (_, index) => {
    const anchor = anchorAt(index);
    let offset = anchor;
    if (preferWeekends) {
      // Keep adjustments within each anchor's part of the window so samples stay distinct.
      const lower = index === 0 ? 0 : Math.floor((anchorAt(index - 1) + anchor) / 2) + 1;
      const upper = index === count - 1 ? lastOffset : Math.floor((anchor + anchorAt(index + 1)) / 2);
      let bestScore = -Infinity;
      for (let day = Math.max(lower, anchor - 3); day <= Math.min(upper, anchor + 3); day++) {
        const score = 4 * weekendPreference(dateAt(day), dateAt(day + tripLengthDays)) - Math.abs(day - anchor);
        if (score > bestScore) {
          bestScore = score;
          offset = day;
        }
      }
    }

    return { departureDate: toIsoDate(dateAt(offset)), returnDate: toIsoDate(dateAt(offset + tripLengthDays)) };
  });
}

export async function scanFlightPriceWindow(
  params: ScanFlightPriceWindowParams,
): Promise<FlightPriceSample[] | FlightPriceWindowFallback> {
  const candidates = candidateDates(params);
  const samples: FlightPriceSample[] = [];
  let successfulSearches = 0;

  for (let index = 0; index < candidates.length; index += 3) {
    const batch = candidates.slice(index, index + 3);
    const settled = await Promise.allSettled(batch.map(async (dates) => {
      const { data: offers } = await searchFlights({
        originIata: params.originIata,
        destinationIata: params.destinationIata,
        adults: params.adults,
        ...dates,
      });

      const cheapest = offers.reduce<FlightOption | undefined>(
        (lowest, offer) => !lowest || offer.totalPrice < lowest.totalPrice ? offer : lowest,
        undefined,
      );
      if (!cheapest) return;

      return {
        ...dates,
        minPrice: cheapest.totalPrice,
        currency: cheapest.currency,
        directAvailable: offers.some((offer) => offer.stops === 0),
        sampleOfferCount: offers.length,
      };
    }));

    for (const result of settled) {
      if (result.status !== "fulfilled") continue;
      successfulSearches++;
      if (result.value) samples.push(result.value);
    }
  }

  if (candidates.length > 0 && successfulSearches === 0) {
    return { fallback: true, error: "DUFFEL_UNAVAILABLE" };
  }
  return samples.sort((a, b) => a.minPrice - b.minPrice);
}
