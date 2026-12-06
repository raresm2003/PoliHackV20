import { z } from "zod";

const IataCodeSchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z]{3}$/, { error: "Must be a 3-letter IATA code" })
  .transform((code) => code.toUpperCase());

const CurrencyCodeSchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z]{3}$/, { error: "Must be a 3-letter currency code" })
  .transform((code) => code.toUpperCase());

export const TradeoffArchetypeSchema = z.enum(["value", "comfort", "wildcard"]);

export const AlternativeMetaSchema = z.object({
  tradeoffArchetype: TradeoffArchetypeSchema,
  tradeoffLabel: z.string().trim().min(1),
  priceDelta: z.number(),
});

/** duffel = live fares (duffel_live_ token); duffel_sandbox = simulated test-mode offers. */
export const FlightProviderSchema = z.enum(["duffel", "duffel_sandbox", "mock"]);

export const FlightOptionSchema = z.object({
  id: z.string().min(1),
  provider: FlightProviderSchema,
  airlineName: z.string().min(1),
  airlineCode: z.string().trim().min(2).max(3),
  originIata: IataCodeSchema,
  destinationIata: IataCodeSchema,
  departureDate: z.iso.date(),
  returnDate: z.iso.date(),
  outboundDepartureTime: z.string().min(1),
  outboundArrivalTime: z.string().min(1),
  returnDepartureTime: z.string().min(1),
  returnArrivalTime: z.string().min(1),
  stops: z.number().int().min(0),
  /** One-way flight time in minutes; for round trips, the longer of the two legs. */
  durationMinutes: z.number().int().positive(),
  totalPrice: z.number().nonnegative(),
  currency: CurrencyCodeSchema,
  deepLinkUrl: z.url().optional(),
});

/** liteapi = production key (prod_); liteapi_sandbox = sandbox key (sand_). */
export const StayProviderSchema = z.enum(["liteapi", "liteapi_sandbox", "mock"]);

/** Accommodation requirements a traveller can express (e.g. parsed from party notes). */
export const StayPreferenceSchema = z.enum([
  "kitchen",
  "apartment",
  "quiet",
  "pool",
  "parking",
  "pets",
  "family",
  "breakfast",
  "spa",
  "gym",
  "accessible",
  "air_conditioning",
  "wifi",
  "non_smoking",
]);

export const StayOptionSchema = z.object({
  id: z.string().min(1),
  provider: StayProviderSchema,
  name: z.string().min(1),
  neighborhood: z.string().min(1),
  rating: z.number().min(0).max(10),
  reviewCount: z.number().int().min(0),
  checkIn: z.iso.date(),
  checkOut: z.iso.date(),
  nightlyPrice: z.number().nonnegative(),
  totalPrice: z.number().nonnegative(),
  currency: CurrencyCodeSchema,
  amenities: z.array(z.string()),
  imageUrl: z.url().optional(),
  cancellationPolicy: z.string().min(1),
  deepLinkUrl: z.url().optional(),
  /** Requested preferences this property was verified to satisfy. */
  matchedPreferences: z.array(StayPreferenceSchema).optional(),
  /** Official star classification (0-5), when the provider reports one. */
  stars: z.number().min(0).max(5).optional(),
  /** Straight-line distance from the destination's city centre. */
  distanceKm: z.number().nonnegative().optional(),
});

export const ActivityProviderSchema = z.enum(["geoapify", "mock"]);
export const WeatherFriendlySchema = z.enum(["indoor", "outdoor", "both"]);

export const CoordinatesSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
});

export const ActivityOptionSchema = z.object({
  id: z.string().min(1),
  provider: ActivityProviderSchema,
  name: z.string().min(1),
  category: z.string().min(1),
  neighborhood: z.string().min(1),
  durationHours: z.number().positive(),
  estimatedPrice: z.number().nonnegative(),
  currency: CurrencyCodeSchema,
  weatherFriendly: WeatherFriendlySchema,
  description: z.string().min(1),
  coordinates: CoordinatesSchema.optional(),
  /** Traveller interests (e.g. "food", "beach") this place was found for. */
  matchedInterests: z.array(z.string().min(1)).optional(),
  /** 0-10 notability/quality estimate; higher means a stronger recommendation. */
  relevanceScore: z.number().min(0).max(10).optional(),
  /** The traveller pinned this activity: rerolls keep it and checkout books it. */
  locked: z.boolean().optional(),
});

export const FlightAlternativeSchema = FlightOptionSchema.extend(
  AlternativeMetaSchema.shape
);

export const StayAlternativeSchema = StayOptionSchema.extend(
  AlternativeMetaSchema.shape
);

export const ActivityAlternativeSchema = ActivityOptionSchema.extend(
  AlternativeMetaSchema.shape
);

export type TradeoffArchetype = z.infer<typeof TradeoffArchetypeSchema>;
export type AlternativeMeta = z.infer<typeof AlternativeMetaSchema>;
export type FlightOption = z.infer<typeof FlightOptionSchema>;
export type StayOption = z.infer<typeof StayOptionSchema>;
export type ActivityOption = z.infer<typeof ActivityOptionSchema>;
export type FlightAlternative = z.infer<typeof FlightAlternativeSchema>;
export type StayAlternative = z.infer<typeof StayAlternativeSchema>;
export type ActivityAlternative = z.infer<typeof ActivityAlternativeSchema>;
export type StayPreference = z.infer<typeof StayPreferenceSchema>;

const STAY_PREFERENCE_PATTERNS: [StayPreference, RegExp][] = [
  ["kitchen", /\b(kitchen(ette)?s?|self[- ]catering|cook (our|my|for|ourselves|our own|meals))\b/i],
  ["apartment", /\b(apartments?|apt|flat|aparthotel|condo|studio|holiday home|vacation rental)\b/i],
  ["quiet", /\b(quiet(er|est|ly)?|peaceful|calm(er)?|tranquil|silent|soundproof(ed)?|noise[- ]free|not noisy|away from (the )?noise)\b/i],
  ["pool", /\b(pool|swimming)\b/i],
  ["parking", /\b(parking|park (the|our|my) car|garage)\b/i],
  ["pets", /\b(pets?|dogs?|cats?|pet[- ]friendly)\b/i],
  ["family", /\b(family|families|kids?|children|child|baby|toddlers?|crib|cot)\b/i],
  ["breakfast", /\bbreakfast\b/i],
  ["spa", /\b(spa|wellness|sauna|massage)\b/i],
  ["gym", /\b(gym|fitness|workout)\b/i],
  ["accessible", /\b(wheelchair|accessible|accessibility|disabled|mobility|step[- ]free)\b/i],
  ["air_conditioning", /\b(air[- ]?con(ditioning|ditioned)?|a\/c|\bac\b)\b/i],
  ["wifi", /\b(wi-?fi|internet|work remotely|remote work)\b/i],
  ["non_smoking", /\b(non[- ]?smoking|smoke[- ]free|no smoking)\b/i],
];

/**
 * Deterministically extracts accommodation preferences from free-text notes
 * ("apartment with a kitchen, quiet area" -> ["kitchen", "apartment", "quiet"]).
 */
export function extractStayPreferences(
  ...notes: (string | undefined)[]
): StayPreference[] {
  const text = notes.filter(Boolean).join(" \n ");
  if (!text.trim()) return [];
  return STAY_PREFERENCE_PATTERNS.filter(([, pattern]) => pattern.test(text)).map(
    ([preference]) => preference
  );
}
