import { z } from "zod";

const IataCodeSchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z]{3}$/, { error: "Must be a 3-letter IATA airport code" })
  .transform((code) => code.toUpperCase());

const CurrencyCodeSchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z]{3}$/, { error: "Must be a 3-letter ISO 4217 currency code" })
  .transform((code) => code.toUpperCase());

export const LocationIntentSchema = z.object({
  mode: z.enum(["exact", "flexible", "open"]),
  queries: z.array(z.string().trim().min(1)).optional(),
  /** Where the trip starts, as the user typed it ("Bucharest"); the planner resolves it to originIata. */
  originQuery: z.string().trim().min(1).optional(),
  originIata: IataCodeSchema.optional(),
  maxFlightHours: z.number().positive().optional(),
});

export const TripLengthDaysSchema = z
  .object({
    min: z.number().int().min(1),
    max: z.number().int().min(1),
  })
  .refine((val) => val.max >= val.min, {
    error: "tripLengthDays.max must be greater than or equal to tripLengthDays.min",
    path: ["max"],
  });

/**
 * exact:   travel on startDate..endDate.
 * window:  find the best trip of tripLengthDays inside startDate..endDate
 *          (a calendar range, or whole months such as Jan 1 – Feb 28).
 * anytime: no dates; the planner picks the window, then the best trip in it.
 */
export const PeriodIntentSchema = z
  .object({
    mode: z.enum(["exact", "window", "anytime"]),
    startDate: z.iso.date().optional(),
    endDate: z.iso.date().optional(),
    tripLengthDays: TripLengthDaysSchema.optional(),
    preferWeekends: z.boolean().optional(),
  })
  .refine(
    (val) => {
      if (val.startDate && val.endDate) {
        return val.endDate >= val.startDate;
      }
      return true;
    },
    {
      error: "endDate must be on or after startDate",
      path: ["endDate"],
    }
  );

export const ChildrenIntentSchema = z.object({
  count: z.number().int().min(0),
  ages: z.array(z.number().int().min(0).max(17)).optional(),
});

export const PartyIntentSchema = z.object({
  adults: z.number().int().min(1).default(1),
  children: ChildrenIntentSchema.optional(),
  notes: z.string().trim().min(1).optional(),
});

export const BudgetPrioritySchema = z.enum(["cheapest", "balanced", "comfort"]);

export const BudgetIntentSchema = z
  .object({
    currency: CurrencyCodeSchema.default("EUR"),
    target: z.number().nonnegative().optional(),
    hardMax: z.number().nonnegative().optional(),
    priority: BudgetPrioritySchema.default("balanced"),
  })
  .refine(
    (val) => {
      if (val.target !== undefined && val.hardMax !== undefined) {
        return val.hardMax >= val.target;
      }
      return true;
    },
    {
      error: "hardMax must be greater than or equal to target",
      path: ["hardMax"],
    }
  );

export const ActivitiesIntentSchema = z.object({
  tags: z.array(z.string().trim().min(1)).optional(),
  freeText: z.string().trim().min(1).optional(),
});

export const VacationIntentSchema = z.object({
  location: LocationIntentSchema,
  period: PeriodIntentSchema,
  party: PartyIntentSchema,
  budget: BudgetIntentSchema,
  activities: ActivitiesIntentSchema.default({}),
});

export type LocationIntent = z.infer<typeof LocationIntentSchema>;
export type PeriodIntent = z.infer<typeof PeriodIntentSchema>;
export type PartyIntent = z.infer<typeof PartyIntentSchema>;
export type BudgetPriority = z.infer<typeof BudgetPrioritySchema>;
export type BudgetIntent = z.infer<typeof BudgetIntentSchema>;
export type ActivitiesIntent = z.infer<typeof ActivitiesIntentSchema>;
export type VacationIntent = z.infer<typeof VacationIntentSchema>;
export type VacationIntentInput = z.input<typeof VacationIntentSchema>;
