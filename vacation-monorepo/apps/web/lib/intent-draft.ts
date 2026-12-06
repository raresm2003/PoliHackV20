import { addMonths, differenceInDays, endOfMonth, format, parseISO, startOfMonth, startOfToday } from "date-fns";
import {
  VacationIntentSchema,
  type BudgetPriority,
  type LocationIntent,
  type PeriodIntent,
  type VacationIntent,
} from "@vacation/contracts";
import { formatMoney } from "@/lib/workspace-ops";

/**
 * Everything the Intent Bar edits, kept in UI-friendly shapes (strings for
 * number inputs, ISO strings for dates). `buildIntent` turns it into a valid
 * VacationIntent, dropping or repairing anything incomplete instead of
 * blocking: the only hard requirement is at least one adult.
 */
/**
 * How the "When" segment is answered:
 * - dates:   a calendar range (long ranges can still search a shorter trip inside)
 * - months:  whole months, e.g. Jan – Feb, plus a trip length
 * - anytime: no dates at all, just a trip length; the planner picks the window
 */
export type DateMode = "dates" | "months" | "anytime";

export interface IntentDraft {
  locationMode: LocationIntent["mode"];
  locationQuery: string;
  /** The city the trip starts from, typed like the destination. */
  originQuery: string;
  dateMode: DateMode;
  startDate: string | null;
  endDate: string | null;
  /** null = automatic: "window" when the range is longer than 7 days. */
  periodMode: "exact" | "window" | null;
  /** First and last month ("yyyy-MM") of a flexible-months search. */
  startMonth: string | null;
  endMonth: string | null;
  /** Trip length in days, searched for in "window" and "anytime" periods. */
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
/** How many months ahead the flexible-months picker offers. */
export const MONTHS_AHEAD = 12;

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
  originQuery: "",
  dateMode: "anytime",
  startDate: null,
  endDate: null,
  periodMode: null,
  startMonth: null,
  endMonth: null,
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

const toIsoDay = (date: Date) => format(date, "yyyy-MM-dd");
export const toMonthKey = (date: Date) => format(date, "yyyy-MM");

/** The next MONTHS_AHEAD months, this one first, as "yyyy-MM" keys. */
export function upcomingMonths(): string[] {
  const first = startOfMonth(startOfToday());
  return Array.from({ length: MONTHS_AHEAD }, (_, i) => toMonthKey(addMonths(first, i)));
}

/**
 * The dates a flexible-months choice covers: the 1st of the first month (or
 * today, for the current month) to the last day of the last month.
 */
export function monthWindow(
  draft: Pick<IntentDraft, "startMonth" | "endMonth">
): { startDate: string; endDate: string } | null {
  if (!draft.startMonth) return null;
  const end = draft.endMonth ?? draft.startMonth;
  const [first, last] = end < draft.startMonth ? [end, draft.startMonth] : [draft.startMonth, end];
  const today = toIsoDay(startOfToday());
  const firstDay = `${first}-01`;
  return {
    startDate: firstDay < today ? today : firstDay,
    endDate: toIsoDay(endOfMonth(parseISO(`${last}-01`))),
  };
}

/** The window the draft searches in, or null when any time works. */
export function searchWindow(draft: IntentDraft): { startDate: string; endDate: string | null } | null {
  switch (draft.dateMode) {
    case "anytime":
      return null;
    case "months":
      return monthWindow(draft);
    case "dates":
      return draft.startDate ? { startDate: draft.startDate, endDate: draft.endDate } : null;
  }
}

/**
 * Period mode actually sent: no dates means "anytime", months are always a
 * "window", and short calendar ranges are always "exact".
 */
export function effectivePeriodMode(draft: IntentDraft): PeriodIntent["mode"] {
  if (!searchWindow(draft)) return "anytime";
  if (draft.dateMode === "months") return "window";
  return isFlexibleRange(draft) ? (draft.periodMode ?? "window") : "exact";
}

/** Longest trip that fits: for a calendar range, still shorter than the range. */
export function maxTripLength(draft: IntentDraft): number {
  const window = searchWindow(draft);
  if (!window) return MAX_TRIP_LENGTH_DAYS;
  const days = window.endDate ? differenceInDays(parseISO(window.endDate), parseISO(window.startDate)) : 1;
  const cap = draft.dateMode === "dates" ? days - 1 : days;
  return Math.max(1, Math.min(cap, MAX_TRIP_LENGTH_DAYS));
}

/** Months covered by a "window" period that runs whole months, else null. */
export function monthsFromPeriod(period: PeriodIntent): { startMonth: string; endMonth: string } | null {
  const { mode, startDate, endDate } = period;
  if (mode !== "window" || !startDate || !endDate) return null;
  const endsOnMonthEnd = toIsoDay(endOfMonth(parseISO(endDate))) === endDate;
  const startsOnMonthStart = startDate.endsWith("-01") || startDate === toIsoDay(startOfToday());
  return endsOnMonthEnd && startsOnMonthStart
    ? { startMonth: startDate.slice(0, 7), endMonth: endDate.slice(0, 7) }
    : null;
}

/** "Jan – Feb 2027", "Dec 2026 – Jan 2027", or "Mar 2027". */
export function formatMonthRange(startMonth: string, endMonth: string | null): string {
  const label = (month: string, withYear: boolean) => format(parseISO(`${month}-01`), withYear ? "MMM yyyy" : "MMM");
  if (!endMonth || endMonth === startMonth) return label(startMonth, true);
  const sameYear = startMonth.slice(0, 4) === endMonth.slice(0, 4);
  return `${label(startMonth, !sameYear)} – ${label(endMonth, true)}`;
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
  const window = searchWindow(draft);
  const searchesLength = periodMode !== "exact";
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
      originQuery: optionalText(draft.originQuery),
    },
    period: {
      mode: periodMode,
      startDate: window?.startDate,
      endDate: window?.endDate ?? undefined,
      tripLengthDays: searchesLength ? { min: lengthMin, max: lengthMax } : undefined,
      preferWeekends: searchesLength && draft.preferWeekends ? true : undefined,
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
  const months = monthsFromPeriod(period);
  const dateMode: DateMode = period.mode === "anytime" || !period.startDate ? "anytime" : months ? "months" : "dates";
  const range = { startDate: period.startDate ?? null, endDate: period.endDate ?? null };
  return {
    locationMode: location.mode,
    locationQuery: location.queries?.join(", ") ?? "",
    // An intent from elsewhere may only know the airport; the planner reads either.
    originQuery: location.originQuery ?? location.originIata ?? "",
    dateMode,
    startDate: dateMode === "dates" ? range.startDate : null,
    endDate: dateMode === "dates" ? range.endDate : null,
    // Only a long range carries a real choice; otherwise stay automatic so a
    // range picked later still defaults to "window".
    periodMode: dateMode === "dates" && isFlexibleRange(range) && period.mode !== "anytime" ? period.mode : null,
    startMonth: months?.startMonth ?? null,
    endMonth: months?.endMonth ?? null,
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
  const origin = location.originQuery ?? location.originIata;
  if (origin) add("origin", "location", `From ${origin}`);

  const months = monthsFromPeriod(period);
  if (period.mode === "anytime" || !period.startDate) add("dates", "dates", "Any time", false);
  else if (months) add("dates", "dates", `Within ${formatMonthRange(months.startMonth, months.endMonth)}`);
  else {
    const range = period.endDate ? `${formatDay(period.startDate)} – ${formatDay(period.endDate)}` : `From ${formatDay(period.startDate)}`;
    add("dates", "dates", period.mode === "window" ? `Within ${range}` : range);
  }
  if (period.mode !== "exact" && period.tripLengthDays) {
    const { min, max } = period.tripLengthDays;
    // Only a calendar range can fall back to "use the whole range".
    const removable = period.mode === "window" && !months;
    add("tripLength", "dates", min === max ? `${plural(min, "day")} trip` : `${min}–${max} day trip`, removable);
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
      return { ...draft, originQuery: "" };
    case "dates":
      return {
        ...draft,
        dateMode: "anytime",
        startDate: null,
        endDate: null,
        periodMode: null,
        startMonth: null,
        endMonth: null,
      };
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
      location: { mode: "flexible", queries: ["sunny coastal city with great food"], originQuery: "Bucharest" },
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
      location: { mode: "open", originQuery: "Bucharest" },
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
  {
    id: "rome-anytime",
    label: "Rome any time · 4 days · from Cluj",
    intent: VacationIntentSchema.parse({
      location: { mode: "exact", queries: ["Rome, Italy"], originQuery: "Cluj-Napoca" },
      period: { mode: "anytime", tripLengthDays: { min: 4, max: 4 } },
      party: { adults: 2 },
      budget: { currency: "EUR", priority: "balanced" },
      activities: { tags: ["culture", "food"] },
    }),
  },
];
