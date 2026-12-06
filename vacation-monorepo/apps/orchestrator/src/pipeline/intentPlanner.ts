import {
  VacationIntentSchema,
  type ActivityOption,
  type BudgetPriority,
  type FlightOption,
  type StayOption,
  type VacationIntent,
} from "@vacation/contracts";
import { z } from "zod";
import { generateStructured } from "../llm/client.js";
import { isRangeForecastable } from "./weatherPolicy.js";

const MS_PER_DAY = 86_400_000;

export const CandidateDestinationSchema = z.object({
  city: z.string().trim().min(1),
  country: z.string().trim().min(1),
  iataCode: z
    .string()
    .trim()
    .regex(/^[A-Za-z]{3}$/, { error: "Must be a 3-letter IATA airport code" })
    .transform((code) => code.toUpperCase()),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  /** City the airport is named after or sits in (e.g. "Sibiu" for SBZ). */
  airportCity: z.string().trim().min(1).optional(),
  airportLat: z.number().min(-90).max(90).optional(),
  airportLng: z.number().min(-180).max(180).optional(),
});

export type CandidateDestination = z.infer<typeof CandidateDestinationSchema>;

const IntentMergeOutputSchema = z.object({
  intent: VacationIntentSchema,
  candidateDestinations: z.array(CandidateDestinationSchema).min(1).max(2),
});

export interface PriceWindowPoint {
  date: string;
  returnDate?: string;
  price: number;
  currency?: string;
}

export interface WeatherDay {
  date: string;
  avgTempC?: number;
  tempMinC?: number;
  tempMaxC?: number;
  rainChancePct: number;
}

export interface TravelToolProvider {
  getPriceWindow(params: {
    originIata: string;
    destinationIata: string;
    startDate: string;
    endDate: string;
    adults: number;
    currency?: string;
    tripLengthDays?: { min: number; max: number };
  }): Promise<PriceWindowPoint[]>;

  getWeather(params: {
    lat: number;
    lng: number;
    startDate: string;
    endDate: string;
  }): Promise<WeatherDay[]>;

  searchFlights?(params: {
    originIata: string;
    destinationIata: string;
    departureDate: string;
    returnDate: string;
    adults: number;
    currency?: string;
    maxFlightHours?: number;
  }): Promise<FlightOption[]>;

  searchStays?(params: {
    destination: string;
    checkIn: string;
    checkOut: string;
    adults: number;
    currency: string;
    notes?: string;
    /** Budget priority: how hard to trade quality and location for price. */
    priority?: BudgetPriority;
  }): Promise<StayOption[]>;

  searchActivities?(params: {
    destination: string;
    lat: number;
    lng: number;
    tags?: string[];
    freeText?: string;
    currency?: string;
  }): Promise<ActivityOption[]>;
}

export interface DateSlice {
  destination: CandidateDestination;
  startDate: string;
  endDate: string;
  estimatedFlightPrice: number;
  /** Only set when the slice is inside the real forecast range. */
  avgTempC?: number;
  rainChancePct?: number;
  score: number;
}

export interface PlanIntentInput {
  formIntent: Partial<VacationIntent>;
  userMessage?: string;
  tools: TravelToolProvider;
  onProgress?: (msg: string) => void;
}

export interface IntentPlanResult {
  intent: VacationIntent;
  candidateDestinations: CandidateDestination[];
  slices: DateSlice[];
  windowRationale: string;
}

function parseUtcDateMs(isoDate: string): number {
  const parts = isoDate.split("-").map(Number);
  const year = parts[0];
  const month = parts[1];
  const day = parts[2];
  if (
    year === undefined ||
    month === undefined ||
    day === undefined ||
    Number.isNaN(year) ||
    Number.isNaN(month) ||
    Number.isNaN(day)
  ) {
    throw new Error(`Invalid ISO date: ${isoDate}`);
  }
  return Date.UTC(year, month - 1, day);
}

function formatUtcDate(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function addUtcDays(isoDate: string, days: number): string {
  return formatUtcDate(parseUtcDateMs(isoDate) + days * MS_PER_DAY);
}

function diffUtcDays(startIso: string, endIso: string): number {
  return Math.round(
    (parseUtcDateMs(endIso) - parseUtcDateMs(startIso)) / MS_PER_DAY
  );
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  const rounded = Math.round((value + Number.EPSILON) * factor) / factor;
  return Object.is(rounded, -0) ? 0 : rounded;
}

/** "Any time" searches start this far out, so there is still time to book. */
const ANYTIME_LEAD_DAYS = 14;
/** Window searched when the LLM's suggestion for an "any time" trip is unusable. */
const ANYTIME_DEFAULT_SPAN_DAYS = 60;
const ANYTIME_MAX_SPAN_DAYS = 92;
const ANYTIME_HORIZON_DAYS = 365;

/**
 * The search window for a trip with no dates: the LLM's suggested window
 * (best season for the destinations) when it is sane, otherwise the
 * ANYTIME_DEFAULT_SPAN_DAYS starting ANYTIME_LEAD_DAYS from today.
 */
export function resolveAnytimeWindow(
  suggested: { startDate?: string; endDate?: string },
  todayIso: string,
  minTripLength: number
): { startDate: string; endDate: string; fromSuggestion: boolean } {
  const { startDate, endDate } = suggested;
  if (startDate && endDate) {
    const span = diffUtcDays(startDate, endDate);
    const sane =
      startDate > todayIso &&
      endDate <= addUtcDays(todayIso, ANYTIME_HORIZON_DAYS) &&
      span >= minTripLength &&
      span <= ANYTIME_MAX_SPAN_DAYS;
    if (sane) return { startDate, endDate, fromSuggestion: true };
  }

  const start = addUtcDays(todayIso, ANYTIME_LEAD_DAYS);
  return {
    startDate: start,
    endDate: addUtcDays(start, Math.max(ANYTIME_DEFAULT_SPAN_DAYS, minTripLength)),
    fromSuggestion: false,
  };
}

function preserveExplicitFormFields(
  merged: VacationIntent,
  formIntent: Partial<VacationIntent>
): VacationIntent {
  return VacationIntentSchema.parse({
    ...merged,
    location: {
      ...merged.location,
      ...(formIntent.location?.originQuery !== undefined
        ? { originQuery: formIntent.location.originQuery }
        : {}),
      ...(formIntent.location?.originIata !== undefined
        ? { originIata: formIntent.location.originIata }
        : {}),
    },
    period: {
      ...merged.period,
      ...(formIntent.period?.mode !== undefined
        ? { mode: formIntent.period.mode }
        : {}),
      ...(formIntent.period?.startDate !== undefined
        ? { startDate: formIntent.period.startDate }
        : {}),
      ...(formIntent.period?.endDate !== undefined
        ? { endDate: formIntent.period.endDate }
        : {}),
      ...(formIntent.period?.tripLengthDays !== undefined
        ? { tripLengthDays: formIntent.period.tripLengthDays }
        : {}),
      ...(formIntent.period?.preferWeekends !== undefined
        ? { preferWeekends: formIntent.period.preferWeekends }
        : {}),
    },
    party: {
      ...merged.party,
      ...(formIntent.party?.adults !== undefined
        ? { adults: formIntent.party.adults }
        : {}),
    },
    budget: {
      ...merged.budget,
      ...(formIntent.budget?.currency !== undefined
        ? { currency: formIntent.budget.currency }
        : {}),
      ...(formIntent.budget?.target !== undefined
        ? { target: formIntent.budget.target }
        : {}),
      ...(formIntent.budget?.hardMax !== undefined
        ? { hardMax: formIntent.budget.hardMax }
        : {}),
    },
  });
}

function resolveWeatherTemp(day: WeatherDay): number {
  if (typeof day.avgTempC === "number") {
    return day.avgTempC;
  }
  if (typeof day.tempMaxC === "number" && typeof day.tempMinC === "number") {
    return (day.tempMaxC + day.tempMinC) / 2;
  }
  if (typeof day.tempMaxC === "number") {
    return day.tempMaxC;
  }
  if (typeof day.tempMinC === "number") {
    return day.tempMinC;
  }
  return 20;
}

function estimateFlightPriceForSlice(
  sliceStart: string,
  sliceEnd: string,
  pricePoints: PriceWindowPoint[],
  dailyPriceMap: Map<string, number>,
  fallbackAvgPrice: number
): number {
  const exactPair = pricePoints.find(
    (point) => point.date === sliceStart && point.returnDate === sliceEnd
  );
  if (exactPair) {
    return roundTo(exactPair.price, 2);
  }

  const startPrice = dailyPriceMap.get(sliceStart);
  const endPrice = dailyPriceMap.get(sliceEnd);

  if (startPrice !== undefined && endPrice !== undefined) {
    return roundTo((startPrice + endPrice) / 2, 2);
  }
  if (startPrice !== undefined) {
    return roundTo(startPrice, 2);
  }
  if (endPrice !== undefined) {
    return roundTo(endPrice, 2);
  }
  return roundTo(fallbackAvgPrice, 2);
}

function computeWeekendScore(startDate: string, endDate: string): number {
  const totalDays = diffUtcDays(startDate, endDate) + 1;
  let satSunCount = 0;
  let friSatSunCount = 0;

  for (let offset = 0; offset < totalDays; offset += 1) {
    const dayOfWeek = new Date(
      parseUtcDateMs(startDate) + offset * MS_PER_DAY
    ).getUTCDay();
    if (dayOfWeek === 0 || dayOfWeek === 6) {
      satSunCount += 1;
    }
    if (dayOfWeek === 0 || dayOfWeek === 5 || dayOfWeek === 6) {
      friSatSunCount += 1;
    }
  }

  const satSunCoverage = clamp(satSunCount / 2, 0, 1);
  const weekendShare = totalDays > 0 ? friSatSunCount / totalDays : 0;
  return 0.8 * satSunCoverage + 0.2 * weekendShare;
}

function slicesHeavilyOverlap(a: DateSlice, b: DateSlice): boolean {
  if (a.destination.iataCode !== b.destination.iataCode) {
    return false;
  }
  if (Math.abs(diffUtcDays(a.startDate, b.startDate)) < 2) {
    return true;
  }

  const startA = parseUtcDateMs(a.startDate);
  const endA = parseUtcDateMs(a.endDate);
  const startB = parseUtcDateMs(b.startDate);
  const endB = parseUtcDateMs(b.endDate);

  const overlapMs = Math.max(0, Math.min(endA, endB) - Math.max(startA, startB));
  const minDurationMs = Math.max(
    MS_PER_DAY,
    Math.min(endA - startA, endB - startB)
  );
  return overlapMs / minDurationMs > 0.5;
}

function selectTopDiverseSlices(
  sortedSlices: DateSlice[],
  maxCount = 3
): DateSlice[] {
  const selected: DateSlice[] = [];

  for (const candidate of sortedSlices) {
    if (selected.length >= maxCount) {
      break;
    }
    if (!selected.some((picked) => slicesHeavilyOverlap(picked, candidate))) {
      selected.push(candidate);
    }
  }

  if (selected.length < maxCount) {
    for (const candidate of sortedSlices) {
      if (selected.length >= maxCount) {
        break;
      }
      const alreadyIncluded = selected.some(
        (picked) =>
          picked.destination.iataCode === candidate.destination.iataCode &&
          picked.startDate === candidate.startDate &&
          picked.endDate === candidate.endDate
      );
      if (!alreadyIncluded) {
        selected.push(candidate);
      }
    }
  }

  return selected;
}

function buildWindowRationale(params: {
  best: DateSlice;
  allSlices: DateSlice[];
  windowStart: string;
  windowEnd: string;
  currency: string;
  preferWeekends: boolean;
  /** True when the user gave no dates and the planner chose the window. */
  anytime?: boolean;
}): string {
  const { best, allSlices, windowStart, windowEnd, currency, preferWeekends, anytime } =
    params;

  const windowCalendarDays = diffUtcDays(windowStart, windowEnd) + 1;
  const avgPrice =
    allSlices.reduce((sum, slice) => sum + slice.estimatedFlightPrice, 0) /
    allSlices.length;
  const forecastSlices = allSlices.filter(
    (slice) => slice.rainChancePct !== undefined
  );
  const avgRain =
    forecastSlices.reduce((sum, slice) => sum + (slice.rainChancePct ?? 0), 0) /
    Math.max(1, forecastSlices.length);

  const priceClause =
    best.estimatedFlightPrice <= avgPrice
      ? `competitive flight pricing (${currency} ${best.estimatedFlightPrice} vs ${currency} ${roundTo(avgPrice, 0)} window avg)`
      : `flight pricing at ${currency} ${best.estimatedFlightPrice}`;

  // Weather is only cited when it came from a real forecast.
  const rainClause =
    best.rainChancePct === undefined
      ? undefined
      : best.rainChancePct <= avgRain
        ? `low ${best.rainChancePct}% rain chance (${best.avgTempC}°C avg)`
        : `${best.rainChancePct}% rain chance (${best.avgTempC}°C avg)`;

  const weekendClause = preferWeekends ? " with weekend alignment" : "";

  return `${best.startDate} to ${best.endDate} in ${best.destination.city} (${best.destination.iataCode}) ranked #1 across ${anytime ? `the ${windowCalendarDays}-day window we searched (${windowStart} to ${windowEnd}, since any time works for you)` : `your ${windowCalendarDays}-day window`}, with ${priceClause}${rainClause ? ` and ${rainClause}` : ""}${weekendClause}.`;
}

/**
 * Normalizes user intent + optional chat overrides (Step A) and evaluates
 * candidate date windows with flight prices and weather forecasts (Step B).
 */
export async function planIntentAndWindows(
  input: PlanIntentInput
): Promise<IntentPlanResult> {
  const { formIntent, userMessage, tools, onProgress } = input;
  const trimmedMessage = userMessage?.trim();
  const todayIso = new Date().toISOString().slice(0, 10);

  onProgress?.("Merging trip preferences and resolving candidate destinations...");

  const instructions = [
    `You are a travel intent normalization planner. Today's date is ${todayIso}.`,
    "Merge the structured formIntent with the optional userMessage into a strict VacationIntent and concrete candidateDestinations.",
    "CRITICAL RULES:",
    "1. Preserve explicit form numbers and fields (party.adults, budget.hardMax, budget.target, budget.currency, period.mode, period.startDate, period.endDate, period.tripLengthDays, location.originQuery, location.originIata) verbatim UNLESS userMessage explicitly and directly overrides them.",
    "2. If location.mode is 'flexible' or 'open', return 1 to 2 concrete candidateDestinations (each with city, country, 3-letter uppercase iataCode, lat, lng) matching the destination preferences, the departure city, and maxFlightHours if given.",
    "3. If location.mode is 'exact', return 1 concrete candidateDestination matching location.queries.",
    "3b. For every candidateDestination: city, lat and lng describe the destination town itself. iataCode is the NEAREST airport with scheduled commercial passenger flights; if the town has no such airport, pick the closest one in another city (e.g. Alba Iulia -> SBZ Sibiu). Always set airportCity (the city the airport serves), airportLat and airportLng (the airport's own coordinates).",
    "4. Ensure endDate >= startDate, tripLengthDays.max >= tripLengthDays.min, and budget.hardMax >= budget.target when both are present.",
    "5. location.originQuery is the city the traveller departs from. Set location.originIata to the 3-letter uppercase IATA code of the main international airport serving that city (e.g. Bucharest -> OTP, London -> LHR). Never pick a destination in the departure city itself. If there is no originQuery and no originIata, leave originIata unset.",
    `6. If period.mode is 'anytime', the traveller has no dates: keep mode 'anytime' and set period.startDate and period.endDate to a 30 to 60 day search window that starts at least ${ANYTIME_LEAD_DAYS} days after today, ends within the next 12 months, and falls in the best season for the candidate destinations and the requested activities. Keep tripLengthDays.`,
  ].join("\n");

  const prompt = [
    `formIntent JSON:\n${JSON.stringify(formIntent, null, 2)}`,
    trimmedMessage
      ? `userMessage:\n${trimmedMessage}`
      : "userMessage: (none provided — preserve all formIntent values)",
  ].join("\n\n");

  const extracted = await generateStructured({
    schema: IntentMergeOutputSchema,
    instructions,
    prompt,
  });

  const normalizedIntent = trimmedMessage
    ? VacationIntentSchema.parse(extracted.intent)
    : preserveExplicitFormFields(extracted.intent, formIntent);

  const maxCandidates =
    normalizedIntent.location.mode === "exact" ? 1 : 2;
  const candidateDestinations = extracted.candidateDestinations.slice(
    0,
    maxCandidates
  );

  const primaryDestination = candidateDestinations[0];
  if (!primaryDestination) {
    throw new Error("No candidate destination was resolved from intent");
  }

  const period = normalizedIntent.period;
  const knownStart = period.startDate ?? formIntent.period?.startDate;
  const knownEnd = period.endDate ?? formIntent.period?.endDate;
  // No dates (the user picked "any time", or nothing usable came back): the
  // planner chooses the window, then searches it like any other window.
  const anytime =
    period.mode === "anytime" ||
    !knownStart ||
    (period.mode === "window" && !knownEnd);

  if (period.mode === "exact" && !anytime && knownStart) {
    const startDate = knownStart;
    const endDate = knownEnd ?? knownStart;

    onProgress?.(
      `Using exact dates ${startDate} to ${endDate} for ${primaryDestination.city}.`
    );

    const exactSlice: DateSlice = {
      destination: primaryDestination,
      startDate,
      endDate,
      estimatedFlightPrice: 0,
      score: 100,
    };

    return {
      intent: {
        ...normalizedIntent,
        period: {
          ...normalizedIntent.period,
          startDate,
          endDate,
        },
      },
      candidateDestinations,
      slices: [exactSlice],
      windowRationale: `Using your exact requested dates (${startDate} to ${endDate}) for ${primaryDestination.city} (${primaryDestination.iataCode}).`,
    };
  }

  const anytimeWindow = anytime
    ? resolveAnytimeWindow(
        { startDate: period.startDate, endDate: period.endDate },
        todayIso,
        period.tripLengthDays?.min ?? 1
      )
    : null;
  const windowStart = anytimeWindow?.startDate ?? knownStart;
  const windowEnd = anytimeWindow?.endDate ?? knownEnd;

  if (!windowStart || !windowEnd) {
    throw new Error(
      "Window period mode requires startDate and endDate defining the search window"
    );
  }

  if (anytimeWindow) {
    onProgress?.(
      anytimeWindow.fromSuggestion
        ? `No dates given: searching ${windowStart} to ${windowEnd}, a good season for ${candidateDestinations.map((d) => d.city).join(", ")}.`
        : `No dates given: searching the next available window, ${windowStart} to ${windowEnd}.`
    );
  }

  const windowSpanDays = diffUtcDays(windowStart, windowEnd);
  if (windowSpanDays < 1) {
    throw new Error(
      `Invalid date window (${windowStart} to ${windowEnd}): endDate must be after startDate`
    );
  }

  const tripLength = period.tripLengthDays ?? {
    min: Math.min(3, windowSpanDays),
    max: Math.min(5, windowSpanDays),
  };

  if (windowSpanDays < tripLength.min) {
    throw new Error(
      `Date window (${windowStart} to ${windowEnd}, ${windowSpanDays} days) is shorter than tripLengthDays.min (${tripLength.min})`
    );
  }

  const originIata = normalizedIntent.location.originIata ?? "OTP";
  const preferWeekends = Boolean(period.preferWeekends);

  // Forecasts beyond ~2 weeks are guesses, so weather only ranks date
  // slices when the whole window has a real forecast.
  const useWeather = isRangeForecastable(windowStart, windowEnd);

  onProgress?.(
    `Fetching flight price windows${useWeather ? " and weather" : ""} across ${windowStart}–${windowEnd} for ${candidateDestinations.map((d) => d.city).join(", ")}...`
  );

  const destinationData = await Promise.all(
    candidateDestinations.map(async (destination) => {
      const [pricePoints, weatherDays] = await Promise.all([
        tools.getPriceWindow({
          originIata,
          destinationIata: destination.iataCode,
          startDate: windowStart,
          endDate: windowEnd,
          adults: normalizedIntent.party.adults,
          currency: normalizedIntent.budget.currency,
          tripLengthDays: tripLength,
        }),
        useWeather
          ? tools
              .getWeather({
                lat: destination.lat,
                lng: destination.lng,
                startDate: windowStart,
                endDate: windowEnd,
              })
              .catch((): WeatherDay[] => [])
          : Promise.resolve<WeatherDay[]>([]),
      ]);

      return { destination, pricePoints, weatherDays };
    })
  );

  interface RawSlice {
    destination: CandidateDestination;
    startDate: string;
    endDate: string;
    estimatedFlightPrice: number;
    avgTempC?: number;
    rainChancePct?: number;
    weekendScore: number;
  }

  const rawSlices: RawSlice[] = [];

  for (const { destination, pricePoints, weatherDays } of destinationData) {
    const dailyPriceMap = new Map<string, number>();
    for (const point of pricePoints) {
      if (!point.returnDate) {
        const existing = dailyPriceMap.get(point.date);
        if (existing === undefined || point.price < existing) {
          dailyPriceMap.set(point.date, point.price);
        }
      }
    }

    const fallbackAvgPrice =
      pricePoints.length > 0
        ? pricePoints.reduce((sum, p) => sum + p.price, 0) / pricePoints.length
        : 0;

    for (let startOffset = 0; startOffset <= windowSpanDays; startOffset += 1) {
      const sliceStart = addUtcDays(windowStart, startOffset);

      for (
        let length = tripLength.min;
        length <= tripLength.max;
        length += 1
      ) {
        const sliceEnd = addUtcDays(sliceStart, length);
        if (sliceEnd > windowEnd) {
          break;
        }

        const estimatedFlightPrice = estimateFlightPriceForSlice(
          sliceStart,
          sliceEnd,
          pricePoints,
          dailyPriceMap,
          fallbackAvgPrice
        );

        const weatherPool = weatherDays.filter(
          (w) => w.date >= sliceStart && w.date <= sliceEnd
        );

        const avgTempC =
          weatherPool.length > 0
            ? roundTo(
                weatherPool.reduce(
                  (sum, day) => sum + resolveWeatherTemp(day),
                  0
                ) / weatherPool.length,
                1
              )
            : undefined;

        const rainChancePct =
          weatherPool.length > 0
            ? roundTo(
                clamp(
                  weatherPool.reduce(
                    (sum, day) => sum + clamp(day.rainChancePct, 0, 100),
                    0
                  ) / weatherPool.length,
                  0,
                  100
                ),
                1
              )
            : undefined;

        rawSlices.push({
          destination,
          startDate: sliceStart,
          endDate: sliceEnd,
          estimatedFlightPrice,
          avgTempC,
          rainChancePct,
          weekendScore: preferWeekends
            ? computeWeekendScore(sliceStart, sliceEnd)
            : 0,
        });
      }
    }
  }

  if (rawSlices.length === 0) {
    throw new Error(
      `No valid date slices found within ${windowStart} to ${windowEnd} for tripLengthDays ${tripLength.min}-${tripLength.max}`
    );
  }

  let minPrice = Infinity;
  let maxPrice = -Infinity;
  for (const slice of rawSlices) {
    if (slice.estimatedFlightPrice < minPrice) {
      minPrice = slice.estimatedFlightPrice;
    }
    if (slice.estimatedFlightPrice > maxPrice) {
      maxPrice = slice.estimatedFlightPrice;
    }
  }

  const priority = normalizedIntent.budget.priority;
  const hasWeather = rawSlices.some((slice) => slice.rainChancePct !== undefined);
  const baseWeights = preferWeekends
    ? priority === "cheapest"
      ? { cost: 0.5, rain: 0.25, weekend: 0.25 }
      : priority === "comfort"
        ? { cost: 0.3, rain: 0.45, weekend: 0.25 }
        : { cost: 0.45, rain: 0.3, weekend: 0.25 }
    : priority === "cheapest"
      ? { cost: 0.65, rain: 0.35, weekend: 0 }
      : priority === "comfort"
        ? { cost: 0.4, rain: 0.6, weekend: 0 }
        : { cost: 0.55, rain: 0.45, weekend: 0 };
  // Without a forecast, price (and weekends) decide.
  const weights = hasWeather
    ? baseWeights
    : { cost: baseWeights.cost + baseWeights.rain, rain: 0, weekend: baseWeights.weekend };

  const scoredSlices: DateSlice[] = rawSlices
    .map((slice) => {
      const costScore =
        maxPrice > minPrice
          ? 1 - (slice.estimatedFlightPrice - minPrice) / (maxPrice - minPrice)
          : 1;
      const rainScore =
        slice.rainChancePct === undefined ? 0.5 : 1 - slice.rainChancePct / 100;
      const rawScore =
        weights.cost * costScore +
        weights.rain * rainScore +
        weights.weekend * slice.weekendScore;

      return {
        destination: slice.destination,
        startDate: slice.startDate,
        endDate: slice.endDate,
        estimatedFlightPrice: slice.estimatedFlightPrice,
        avgTempC: slice.avgTempC,
        rainChancePct: slice.rainChancePct,
        score: roundTo(rawScore * 100, 2),
      };
    })
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (a.estimatedFlightPrice !== b.estimatedFlightPrice) {
        return a.estimatedFlightPrice - b.estimatedFlightPrice;
      }
      if ((a.rainChancePct ?? 0) !== (b.rainChancePct ?? 0)) {
        return (a.rainChancePct ?? 0) - (b.rainChancePct ?? 0);
      }
      if (a.startDate !== b.startDate) {
        return a.startDate.localeCompare(b.startDate);
      }
      if (a.endDate !== b.endDate) {
        return a.endDate.localeCompare(b.endDate);
      }
      return a.destination.iataCode.localeCompare(b.destination.iataCode);
    });

  // The itinerary has one city. Compare destinations during ranking, then
  // choose date alternatives for the winner so the result pools stay aligned.
  const bestDestination = scoredSlices[0]!.destination;
  const topSlices = selectTopDiverseSlices(
    scoredSlices.filter((slice) => slice.destination === bestDestination),
    3
  );
  const bestSlice = topSlices[0]!;

  const windowRationale = buildWindowRationale({
    best: bestSlice,
    allSlices: scoredSlices,
    windowStart,
    windowEnd,
    currency: normalizedIntent.budget.currency,
    preferWeekends,
    anytime,
  });

  onProgress?.(
    `Evaluated ${scoredSlices.length} date slices; selected top ${topSlices.length} (${bestSlice.startDate} to ${bestSlice.endDate} in ${bestSlice.destination.city}).`
  );

  return {
    // An "any time" trip becomes the window that was actually searched, so a
    // follow-up search from chat looks at the same dates.
    intent: anytime
      ? {
          ...normalizedIntent,
          period: {
            ...period,
            mode: "window",
            startDate: windowStart,
            endDate: windowEnd,
            tripLengthDays: tripLength,
          },
        }
      : normalizedIntent,
    candidateDestinations,
    slices: topSlices,
    windowRationale,
  };
}
