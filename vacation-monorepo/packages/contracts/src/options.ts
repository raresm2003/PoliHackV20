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

export const FlightProviderSchema = z.enum(["duffel_sandbox", "mock"]);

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
  durationMinutes: z.number().int().positive(),
  totalPrice: z.number().nonnegative(),
  currency: CurrencyCodeSchema,
  deepLinkUrl: z.url().optional(),
});

export const StayProviderSchema = z.enum(["liteapi_sandbox", "mock"]);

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
