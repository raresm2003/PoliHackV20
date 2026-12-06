import { z } from "zod";
import { VacationIntentSchema } from "./intent.js";
import {
  ActivityOptionSchema,
  FlightAlternativeSchema,
  FlightOptionSchema,
  StayAlternativeSchema,
  StayOptionSchema,
} from "./options.js";

export const SelectedDatesSchema = z
  .object({
    start: z.iso.date(),
    end: z.iso.date(),
  })
  .refine((val) => val.end >= val.start, {
    error: "selectedDates.end must be on or after selectedDates.start",
    path: ["end"],
  });

/** Weather is only fetched and shown for trips starting within this many days. */
export const WEATHER_FORECAST_HORIZON_DAYS = 14;

/** Whole days from `now` (UTC) until an ISO start date; negative if in the past. */
export function daysUntil(isoDate: string, now: Date = new Date()): number {
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return Math.round((Date.parse(`${isoDate}T00:00:00Z`) - today) / 86_400_000);
}

/** True when a trip starting on `startDate` is close enough for a real forecast. */
export function isWithinForecastHorizon(startDate: string, now: Date = new Date()): boolean {
  return daysUntil(startDate, now) <= WEATHER_FORECAST_HORIZON_DAYS;
}

export const WeatherSummarySchema = z.object({
  avgTempC: z.number(),
  rainChancePct: z.number().min(0).max(100),
  summary: z.string().min(1),
});

export const FlightSlotSchema = z.object({
  selected: FlightOptionSchema,
  alternatives: z.array(FlightAlternativeSchema).max(3),
  locked: z.boolean(),
});

export const AccommodationSlotSchema = z.object({
  selected: StayOptionSchema,
  alternatives: z.array(StayAlternativeSchema).max(3),
  locked: z.boolean(),
});

/** How many activities the trip shows: a ranked list, best match first. */
export const MAX_ACTIVITIES = 8;

/**
 * Activities are a ranked list of the city's best matches for the traveller,
 * not a single pick with alternatives.
 */
export const ActivitiesSlotSchema = z.object({
  items: z.array(ActivityOptionSchema).min(1).max(MAX_ACTIVITIES),
  locked: z.boolean(),
});

export const WorkspaceSlotsSchema = z.object({
  flight: FlightSlotSchema,
  accommodation: AccommodationSlotSchema,
  activities: ActivitiesSlotSchema,
});

export const WorkspacePricingSchema = z.object({
  flightsTotal: z.number().nonnegative(),
  stayTotal: z.number().nonnegative(),
  activitiesTotal: z.number().nonnegative(),
  grandTotal: z.number().nonnegative(),
  currency: z
    .string()
    .trim()
    .regex(/^[A-Za-z]{3}$/, { error: "Must be a 3-letter currency code" })
    .transform((code) => code.toUpperCase()),
  remainingBudget: z.number().optional(),
  withinHardMax: z.boolean(),
  lastVerifiedAt: z.iso.datetime({ offset: true }),
});

/** live = real fares and rates; sandbox = provider test data; mock = local fixtures. */
export const WorkspaceDataSourceSchema = z.enum(["live", "sandbox", "mock"]);

export const TripWorkspaceStateSchema = z.object({
  tripId: z.string().min(1),
  // Trips saved before city and airport were tracked separately omit this.
  destinationCity: z.string().trim().min(1).optional(),
  intent: VacationIntentSchema,
  selectedDates: SelectedDatesSchema,
  windowRationale: z.string().min(1),
  /**
   * Real forecast for the selected dates. Absent when the trip starts more
   * than WEATHER_FORECAST_HORIZON_DAYS from now, where forecasts are unreliable.
   */
  weatherSummary: WeatherSummarySchema.optional(),
  slots: WorkspaceSlotsSchema,
  pricing: WorkspacePricingSchema,
  dataSource: WorkspaceDataSourceSchema,
});

export type SelectedDates = z.infer<typeof SelectedDatesSchema>;
export type WeatherSummary = z.infer<typeof WeatherSummarySchema>;
export type FlightSlot = z.infer<typeof FlightSlotSchema>;
export type AccommodationSlot = z.infer<typeof AccommodationSlotSchema>;
export type ActivitiesSlot = z.infer<typeof ActivitiesSlotSchema>;
export type WorkspaceSlots = z.infer<typeof WorkspaceSlotsSchema>;
export type WorkspacePricing = z.infer<typeof WorkspacePricingSchema>;
export type WorkspaceDataSource = z.infer<typeof WorkspaceDataSourceSchema>;
export type TripWorkspaceState = z.infer<typeof TripWorkspaceStateSchema>;
