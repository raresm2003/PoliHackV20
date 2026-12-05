import { differenceInDays, parseISO } from "date-fns";
import {
  VacationIntentSchema,
  type BudgetPriority,
  type LocationIntent,
  type VacationIntent,
} from "@vacation/contracts";
import { formatMoney } from "@/lib/workspace-ops";

/**
 * Everything the Intent Bar edits, kept in UI-friendly shapes (strings for
 * number inputs, ISO strings for dates). `buildIntent` turns it into a valid
 * VacationIntent, dropping or repairing anything incomplete instead of
 * blocking: the only hard requirement is at least one adult.
 */
export interface IntentDraft {
  locationMode: LocationIntent["mode"];
  locationQuery: string;
  originIata: string;
  maxFlightHours: string;
  startDate: string | null;
  endDate: string | null;
  /** null = automatic: "window" when the range is longer than 7 days. */
  periodMode: "exact" | "window" | null;
  tripLength: [number, number];
  preferWeekends: boolean;
  adults: number;
  /** One entry per child; "" when the age is unknown. */
  childAges: string[];
  notes: string;
  currency: string;
  target: string;
  hardMax: string;
  priority: BudgetPriority;
  tags: string[];
  freeText: string;
}

/** Ranges longer than this reveal the "find a shorter trip inside" panel. */
export const FLEX_RANGE_THRESHOLD_DAYS = 7;
export const DEFAULT_TRIP_LENGTH: [number, number] = [3, 5];
export const MAX_TRIP_LENGTH_DAYS = 21;

export const QUICK_TAGS = [
  "beach",
  "food",
  "hiking",
  "culture",
  "nightlife",
  "wellness",
  "nature",
  "kid-friendly",
] as const;

export const EMPTY_DRAFT: IntentDraft = {
  locationMode: "flexible",
  locationQuery: "",
  originIata: "",
  maxFlightHours: "",
  startDate: null,
  endDate: null,
  periodMode: null,
  tripLength: DEFAULT_TRIP_LENGTH,
  preferWeekends: false,
  adults: 1,
  childAges: [],
  notes: "",
  currency: "EUR",
  target: "",
  hardMax: "",
  priority: "balanced",
  tags: [],
  freeText: "",
};

/** The loosest valid intent: anywhere, any time, 1 adult, any budget. */
export const EMPTY_INTENT: VacationIntent = (() => {
  const result = buildIntent(EMPTY_DRAFT);
  if (!result.ok) throw new Error(result.error);
  return result.intent;
})();

/** Whole days between the range ends (date-fns differenceInDays), or null. */
export function rangeDays(draft: Pick<IntentDraft, "startDate" | "endDate">): number | null {
  if (!draft.startDate || !draft.endDate) return null;
  return differenceInDays(parseISO(draft.endDate), parseISO(draft.startDate));
}

export function isFlexibleRange(draft: Pick<IntentDraft, "startDate" | "endDate">): boolean {
  return (rangeDays(draft) ?? 0) > FLEX_RANGE_THRESHOLD_DAYS;
}

/** Period mode actually sent: short or missing ranges are always "exact". */
export function effectivePeriodMode(draft: IntentDraft): "exact" | "window" {
  return isFlexibleRange(draft) ? (draft.periodMode ?? "window") : "exact";
}

/** Longest trip that is still shorter than the selected range. */
export function maxTripLength(draft: IntentDraft): number {
  return Math.max(1, Math.min((rangeDays(draft) ?? 1) - 1, MAX_TRIP_LENGTH_DAYS));
}

export function clampTripLength(draft: IntentDraft): [number, number] {
  const cap = maxTripLength(draft);
  const min = Math.min(Math.max(1, draft.tripLength[0]), cap);
  const max = Math.min(Math.max(min, draft.tripLength[1]), cap);
  return [min, max];
}

function optionalNumber(value: string, { positive = false } = {}): number | undefined {
  if (value.trim() === "") return undefined;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0 || (positive && n === 0)) return undefined;
  return n;
}

function optionalText(value: string): string | undefined {
  const trimmed = value.trim();
  return trimmed ? trimmed : undefined;
}

export function isValidIata(value: string): boolean {
  return /^[A-Za-z]{3}$/.test(value.trim());
}

/** True when the hard max typed is below the target; buildIntent swaps them. */
export function budgetFieldsSwapped(draft: Pick<IntentDraft, "target" | "hardMax">): boolean {
  const target = optionalNumber(draft.target);
  const hardMax = optionalNumber(draft.hardMax);
  return target !== undefined && hardMax !== undefined && hardMax < target;
}

export type BuildResult =
  | { ok: true; intent: VacationIntent }
  | { ok: false; error: string };

export function buildIntent(draft: IntentDraft): BuildResult {
  if (!Number.isInteger(draft.adults) || draft.adults < 1) {
    return { ok: false, error: "Add at least 1 adult." };
  }

  const query = optionalText(draft.locationQuery);
  const locationMode = draft.locationMode === "open" || !query ? "open" : draft.locationMode;

  const periodMode = effectivePeriodMode(draft);
  const [lengthMin, lengthMax] = clampTripLength(draft);

  const ages = draft.childAges
    .map((age) => optionalNumber(age))
    .filter((age): age is number => age !== undefined && Number.isInteger(age) && age <= 17);

  // A cap below the target is almost always the two fields swapped.
  let target = optionalNumber(draft.target);
  let hardMax = optionalNumber(draft.hardMax);
  if (budgetFieldsSwapped(draft)) [target, hardMax] = [hardMax, target];

  const tags = [...new Set(draft.tags.map((tag) => tag.trim()).filter(Boolean))];

  const parsed = VacationIntentSchema.safeParse({
    location: {
      mode: locationMode,
      queries: locationMode === "open" ? undefined : [query],
      originIata: isValidIata(draft.originIata) ? draft.originIata : undefined,
      maxFlightHours: optionalNumber(draft.maxFlightHours, { positive: true }),
    },
    period: {
      mode: periodMode,
      startDate: draft.startDate ?? undefined,
      endDate: draft.startDate ? (draft.endDate ?? undefined) : undefined,
      tripLengthDays: periodMode === "window" ? { min: lengthMin, max: lengthMax } : undefined,
      preferWeekends: periodMode === "window" && draft.preferWeekends ? true : undefined,
    },
    party: {
      adults: draft.adults,
      children:
        draft.childAges.length > 0
          ? { count: draft.childAges.length, ages: ages.length > 0 ? ages : undefined }
          : undefined,
      notes: optionalText(draft.notes),
    },
    budget: { currency: draft.currency, target, hardMax, priority: draft.priority },
    activities: {
      tags: tags.length > 0 ? tags : undefined,
      freeText: optionalText(draft.freeText),
    },
  });

  return parsed.success
    ? { ok: true, intent: parsed.data }
    : { ok: false, error: parsed.error.issues[0]?.message ?? "Check the trip details." };
}

/** Inverse of buildIntent, for presets and for intents updated by the agent. */
export function draftFromIntent(intent: VacationIntent): IntentDraft {
  const { location, period, party, budget, activities } = intent;
  const childCount = party.children?.count ?? 0;
  return {
    locationMode: location.mode,
    locationQuery: location.queries?.join(", ") ?? "",
    originIata: location.originIata ?? "",
    maxFlightHours: location.maxFlightHours?.toString() ?? "",
    startDate: period.startDate ?? null,
    endDate: period.endDate ?? null,
    // Only a long range carries a real choice; otherwise stay automatic so a
    // range picked later still defaults to "window".
    periodMode: isFlexibleRange({ startDate: period.startDate ?? null, endDate: period.endDate ?? null })
      ? period.mode
      : null,
    tripLength: period.tripLengthDays
      ? [period.tripLengthDays.min, period.tripLengthDays.max]
      : DEFAULT_TRIP_LENGTH,
    preferWeekends: period.preferWeekends ?? false,
    adults: party.adults,
    childAges: Array.from({ length: childCount }, (_, i) => party.children?.ages?.[i]?.toString() ?? ""),
    notes: party.notes ?? "",
    currency: budget.currency,
    target: budget.target?.toString() ?? "",
    hardMax: budget.hardMax?.toString() ?? "",
    priority: budget.priority,
    tags: activities.tags ?? [],
    freeText: activities.freeText ?? "",
  };
}

// ---------------------------------------------------------------------------
// Constraint chips: what the agent will receive, one removable chip each.
// ---------------------------------------------------------------------------

export type ChipGroup = "location" | "dates" | "party" | "budget" | "activities";

export interface ConstraintChip {
  id: string;
  group: ChipGroup;
  label: string;
  /** Adults are required, so that chip has no remove button. */
  removable: boolean;
}

function formatDay(iso: string): string {
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" }).format(
    new Date(`${iso}T00:00:00Z`)
  );
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

export function describeIntent(intent: VacationIntent): ConstraintChip[] {
  const { location, period, party, budget, activities } = intent;
  const chips: ConstraintChip[] = [];
  const add = (id: string, group: ChipGroup, label: string, removable = true) =>
    chips.push({ id, group, label, removable });

  // A blank location also means "anywhere", so this chip has nothing to remove.
  if (location.mode === "open") add("location", "location", "Anywhere · surprise me", false);
  else if (location.queries?.length) {
    add("location", "location", location.mode === "exact" ? location.queries.join(", ") : `Vibe: ${location.queries.join(", ")}`);
  }
  if (location.originIata) add("origin", "location", `From ${location.originIata}`);
  if (location.maxFlightHours) add("maxFlightHours", "location", `≤ ${location.maxFlightHours}h flight`);

  if (period.startDate) {
    const range = period.endDate ? `${formatDay(period.startDate)} – ${formatDay(period.endDate)}` : `From ${formatDay(period.startDate)}`;
    add("dates", "dates", period.mode === "window" ? `Within ${range}` : range);
  }
  if (period.mode === "window" && period.tripLengthDays) {
    const { min, max } = period.tripLengthDays;
    add("tripLength", "dates", min === max ? `${plural(min, "day")} trip` : `${min}–${max} day trip`);
  }
  if (period.preferWeekends) add("weekends", "dates", "Prefer weekends");

  add("adults", "party", plural(party.adults, "adult"), false);
  if (party.children && party.children.count > 0) {
    const ages = party.children.ages?.length ? ` (${party.children.ages.join(", ")})` : "";
    const { count } = party.children;
    add("children", "party", `${count} ${count === 1 ? "child" : "children"}${ages}`);
  }
  if (party.notes) add("notes", "party", `Note: ${party.notes}`);

  if (budget.target !== undefined) add("target", "budget", `Target ${formatMoney(budget.target, budget.currency)}`);
  if (budget.hardMax !== undefined) add("hardMax", "budget", `Max ${formatMoney(budget.hardMax, budget.currency)}`);
  if (budget.priority !== "balanced") add("priority", "budget", budget.priority === "cheapest" ? "Cheapest" : "Comfort first");

  for (const tag of activities.tags ?? []) add(`tag:${tag}`, "activities", tag);
  if (activities.freeText) add("freeText", "activities", `“${activities.freeText}”`);

  return chips;
}

export function removeConstraint(draft: IntentDraft, chipId: string): IntentDraft {
  if (chipId.startsWith("tag:")) {
    const tag = chipId.slice(4);
    return { ...draft, tags: draft.tags.filter((t) => t !== tag) };
  }
  switch (chipId) {
    case "location":
      return { ...draft, locationMode: EMPTY_DRAFT.locationMode, locationQuery: "" };
    case "origin":
      return { ...draft, originIata: "" };
    case "maxFlightHours":
      return { ...draft, maxFlightHours: "" };
    case "dates":
      return { ...draft, startDate: null, endDate: null, periodMode: null, preferWeekends: false };
    case "tripLength":
      return { ...draft, periodMode: "exact" };
    case "weekends":
      return { ...draft, preferWeekends: false };
    case "children":
      return { ...draft, childAges: [] };
    case "notes":
      return { ...draft, notes: "" };
    case "target":
    case "hardMax": {
      // Un-swap first so the value that stays keeps the role its chip showed.
      const [target, hardMax] = budgetFieldsSwapped(draft)
        ? [draft.hardMax, draft.target]
        : [draft.target, draft.hardMax];
      return { ...draft, target, hardMax, [chipId]: "" };
    }
    case "priority":
      return { ...draft, priority: "balanced" };
    case "freeText":
      return { ...draft, freeText: "" };
    default:
      return draft;
  }
}

// ---------------------------------------------------------------------------
// One-click demo presets.
// ---------------------------------------------------------------------------

export interface IntentPreset {
  id: string;
  label: string;
  intent: VacationIntent;
}

export const DEMO_PRESETS: IntentPreset[] = [
  {
    id: "lisbon-food",
    label: "Sunny coast & food · 2 adults · €1,400",
    intent: VacationIntentSchema.parse({
      location: { mode: "flexible", queries: ["sunny coastal city with great food"], originIata: "OTP", maxFlightHours: 6 },
      period: {
        mode: "window",
        startDate: "2027-05-10",
        endDate: "2027-05-30",
        tripLengthDays: { min: 3, max: 5 },
      },
      party: { adults: 2 },
      budget: { currency: "EUR", target: 1400, hardMax: 1650, priority: "balanced" },
      activities: { tags: ["beach", "food"], freeText: "Relaxed trip by the sea with great local food" },
    }),
  },
  {
    id: "family-surprise",
    label: "Surprise family week · 2+2 · cheapest",
    intent: VacationIntentSchema.parse({
      location: { mode: "open", originIata: "OTP", maxFlightHours: 4 },
      period: {
        mode: "window",
        startDate: "2027-07-01",
        endDate: "2027-07-31",
        tripLengthDays: { min: 6, max: 8 },
        preferWeekends: true,
      },
      party: { adults: 2, children: { count: 2, ages: [6, 9] }, notes: "Stroller-friendly, ground-floor room" },
      budget: { currency: "EUR", target: 2500, hardMax: 3000, priority: "cheapest" },
      activities: { tags: ["beach", "kid-friendly", "nature"] },
    }),
  },
];
