import {
  roundCurrency,
  type ActivityOption,
  type BudgetPriority,
  type FlightOption,
  type StayOption,
  type VacationIntent,
} from "@vacation/contracts";

const MS_PER_DAY = 86_400_000;
const MAX_CANDIDATES_PER_SLOT = 12;
const FALLBACK_PAIR_LIMIT = 5;
const MIN_SECONDARY_SLICE_FLIGHTS = 2;

export type BudgetStatus =
  | "within_target"
  | "within_hard_max"
  | "over_budget_fallback";

export interface AlignedPair {
  flightId: string;
  stayId: string;
  combinedCost: number;
  remainingForActivities: number;
}

export interface FeasibilityResult {
  feasibleFlights: FlightOption[];
  feasibleStays: StayOption[];
  feasibleActivities: ActivityOption[];
  alignedPairs: AlignedPair[];
  budgetStatus: BudgetStatus;
  overBudgetBy: number;
  diagnostics: string[];
}

export interface FilterCandidatesParams {
  intent: VacationIntent;
  flights: FlightOption[];
  stays: StayOption[];
  activities: ActivityOption[];
}

function addUtcDays(isoDate: string, days: number): string {
  const parts = isoDate.split("-").map(Number);
  const year = parts[0] ?? 1970;
  const month = parts[1] ?? 1;
  const day = parts[2] ?? 1;
  return new Date(Date.UTC(year, month - 1, day) + days * MS_PER_DAY)
    .toISOString()
    .slice(0, 10);
}

function isNextDayOutboundArrival(flight: FlightOption): boolean {
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(flight.outboundArrivalTime);
  if (!match) {
    return false;
  }
  const nextDay = addUtcDays(flight.departureDate, 1);
  return match[1] === nextDay;
}

function isDateAlignedPair(flight: FlightOption, stay: StayOption): boolean {
  if (stay.checkOut !== flight.returnDate) {
    return false;
  }
  if (stay.checkIn === flight.departureDate) {
    return true;
  }
  if (isNextDayOutboundArrival(flight)) {
    return stay.checkIn === addUtcDays(flight.departureDate, 1);
  }
  return false;
}

function sliceKey(flight: FlightOption): string {
  return `${flight.departureDate}|${flight.returnDate}`;
}

function compareFlightsByPrice(a: FlightOption, b: FlightOption): number {
  if (a.totalPrice !== b.totalPrice) return a.totalPrice - b.totalPrice;
  if (a.stops !== b.stops) return a.stops - b.stops;
  if (a.durationMinutes !== b.durationMinutes) {
    return a.durationMinutes - b.durationMinutes;
  }
  return a.id.localeCompare(b.id);
}

function compareFlightsByStops(a: FlightOption, b: FlightOption): number {
  if (a.stops !== b.stops) return a.stops - b.stops;
  if (a.durationMinutes !== b.durationMinutes) {
    return a.durationMinutes - b.durationMinutes;
  }
  if (a.totalPrice !== b.totalPrice) return a.totalPrice - b.totalPrice;
  return a.id.localeCompare(b.id);
}

function compareStaysByPrice(a: StayOption, b: StayOption): number {
  if (a.totalPrice !== b.totalPrice) return a.totalPrice - b.totalPrice;
  if (b.rating !== a.rating) return b.rating - a.rating;
  return a.id.localeCompare(b.id);
}

function compareStaysByRating(a: StayOption, b: StayOption): number {
  if (b.rating !== a.rating) return b.rating - a.rating;
  if (b.reviewCount !== a.reviewCount) return b.reviewCount - a.reviewCount;
  if (a.totalPrice !== b.totalPrice) return a.totalPrice - b.totalPrice;
  return a.id.localeCompare(b.id);
}

/** Price-vs-quality weights per budget priority. */
const PRIORITY_WEIGHTS: Record<BudgetPriority, { quality: number; cost: number }> = {
  cheapest: { quality: 0.35, cost: 0.65 },
  balanced: { quality: 0.6, cost: 0.4 },
  comfort: { quality: 0.85, cost: 0.15 },
};

const CITY_BASE_MAX_KM = 8;

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

/**
 * 0-1 estimate of how good a stay is regardless of price: guest rating
 * (trusted more with more reviews), stars, distance from the centre, and
 * how many of the traveller's requirements it was verified to meet.
 */
export function stayQuality(stay: StayOption): number {
  const rating = stay.rating > 0 ? stay.rating : 7;
  const confidence = Math.min(1, Math.log10(stay.reviewCount + 1) / 3);
  const trustedRating = clamp01((rating - 6) / 4) * (0.55 + 0.45 * confidence);
  const stars = stay.stars !== undefined ? clamp01((stay.stars - 2) / 3) : 0.4;
  const location =
    stay.distanceKm !== undefined
      ? 1 - Math.min(1, stay.distanceKm / CITY_BASE_MAX_KM)
      : 0.5;
  const preferences = Math.min(0.15, (stay.matchedPreferences?.length ?? 0) * 0.05);
  return 0.6 * trustedRating + 0.15 * stars + 0.25 * location + preferences;
}

/** Ranks stays best-fit first for the traveller's budget priority. */
function sortStaysByFit(stays: StayOption[], priority: BudgetPriority): StayOption[] {
  const prices = stays.map((s) => s.totalPrice);
  const min = Math.min(...prices);
  const max = Math.max(...prices);
  const weights = PRIORITY_WEIGHTS[priority];
  const fit = new Map(
    stays.map((stay) => [
      stay.id,
      weights.quality * stayQuality(stay) +
        weights.cost * (max > min ? 1 - (stay.totalPrice - min) / (max - min) : 1),
    ])
  );
  return [...stays].sort(
    (a, b) => fit.get(b.id)! - fit.get(a.id)! || compareStaysByPrice(a, b)
  );
}

function trimFlightsWithDiversity(flights: FlightOption[]): FlightOption[] {
  if (flights.length <= MAX_CANDIDATES_PER_SLOT) {
    return [...flights].sort(compareFlightsByPrice);
  }

  const byPrice = [...flights].sort(compareFlightsByPrice);
  const byStops = [...flights].sort(compareFlightsByStops);

  const cheapest = byPrice[0]!;
  const primarySlice = sliceKey(cheapest);

  const selected: FlightOption[] = [];
  const selectedIds = new Set<string>();

  const addFlight = (flight: FlightOption | undefined): void => {
    if (
      flight &&
      !selectedIds.has(flight.id) &&
      selected.length < MAX_CANDIDATES_PER_SLOT
    ) {
      selected.push(flight);
      selectedIds.add(flight.id);
    }
  };

  // 1. Cheapest flight overall
  addFlight(cheapest);
  // 2. Fewest-stops / shortest flight overall
  addFlight(byStops[0]);

  // 3. Preserve at least 2 flights from secondary date slices if present
  const secondaryByPrice = byPrice.filter(
    (flight) => sliceKey(flight) !== primarySlice
  );
  if (secondaryByPrice.length > 0) {
    // First take cheapest from each distinct secondary slice
    const seenSecondarySlices = new Set<string>();
    let secondarySelectedCount = selected.filter(
      (flight) => sliceKey(flight) !== primarySlice
    ).length;

    for (const flight of secondaryByPrice) {
      if (
        secondarySelectedCount >= MIN_SECONDARY_SLICE_FLIGHTS ||
        selected.length >= MAX_CANDIDATES_PER_SLOT
      ) {
        break;
      }
      const key = sliceKey(flight);
      if (!seenSecondarySlices.has(key)) {
        seenSecondarySlices.add(key);
        if (!selectedIds.has(flight.id)) {
          addFlight(flight);
          secondarySelectedCount += 1;
        }
      }
    }

    // Top up to at least MIN_SECONDARY_SLICE_FLIGHTS if only 1 secondary slice exists
    for (const flight of secondaryByPrice) {
      if (
        secondarySelectedCount >= MIN_SECONDARY_SLICE_FLIGHTS ||
        selected.length >= MAX_CANDIDATES_PER_SLOT
      ) {
        break;
      }
      if (!selectedIds.has(flight.id)) {
        addFlight(flight);
        secondarySelectedCount += 1;
      }
    }
  }

  // 4. Fill remaining capacity by price/comfort order
  for (const flight of byPrice) {
    if (selected.length >= MAX_CANDIDATES_PER_SLOT) {
      break;
    }
    addFlight(flight);
  }

  return selected.sort(compareFlightsByPrice);
}

interface RawPair {
  flight: FlightOption;
  stay: StayOption;
  combinedCost: number;
}

function trimStaysWithDiversity(
  stays: StayOption[],
  keptFlights: FlightOption[],
  survivingPairs: RawPair[],
  priority: BudgetPriority
): StayOption[] {
  if (stays.length <= MAX_CANDIDATES_PER_SLOT) {
    return sortStaysByFit(stays, priority);
  }

  const byPrice = [...stays].sort(compareStaysByPrice);
  const byRating = [...stays].sort(compareStaysByRating);
  const byFit = sortStaysByFit(stays, priority);

  const selected: StayOption[] = [];
  const selectedIds = new Set<string>();

  const addStay = (stay: StayOption | undefined): void => {
    if (
      stay &&
      !selectedIds.has(stay.id) &&
      selected.length < MAX_CANDIDATES_PER_SLOT
    ) {
      selected.push(stay);
      selectedIds.add(stay.id);
    }
  };

  // 1. Best fit, cheapest and highest-rated stay
  addStay(byFit[0]);
  addStay(byPrice[0]);
  addStay(byRating[0]);

  // 2. Ensure every kept flight retains at least one valid paired stay
  for (const flight of keptFlights) {
    if (selected.length >= MAX_CANDIDATES_PER_SLOT) {
      break;
    }
    const flightPairs = survivingPairs.filter(
      (pair) => pair.flight.id === flight.id
    );
    const alreadyCovered = flightPairs.some((pair) =>
      selectedIds.has(pair.stay.id)
    );
    if (!alreadyCovered && flightPairs[0]) {
      addStay(flightPairs[0].stay);
    }
  }

  // 3. Fill remaining slots with the best-fitting stays
  for (const stay of byFit) {
    if (selected.length >= MAX_CANDIDATES_PER_SLOT) {
      break;
    }
    addStay(stay);
  }

  return sortStaysByFit(selected, priority);
}

function computeActivityAffinity(
  activity: ActivityOption,
  intent: VacationIntent
): number {
  // Live providers report which of the traveller's interests a place serves.
  if (activity.matchedInterests) {
    return activity.matchedInterests.length;
  }
  const tags = intent.activities?.tags ?? [];
  if (tags.length === 0) {
    return 0;
  }
  const haystack =
    `${activity.name} ${activity.category} ${activity.description}`.toLowerCase();
  let hits = 0;
  for (const tag of tags) {
    if (haystack.includes(tag.trim().toLowerCase())) {
      hits += 1;
    }
  }
  return hits;
}

/**
 * Ranks activities best match first: the most interest tags matched, then
 * notability (relevanceScore), then the provider's own order (Geoapify lists
 * the most prominent places first). Duplicate names are dropped, and no
 * single category may take more than MAX_ACTIVITIES_PER_CATEGORY of the top
 * places while other kinds of places remain. Price never decides the rank.
 */
const MAX_ACTIVITIES_PER_CATEGORY = 3;

export function rankActivities(
  activities: ActivityOption[],
  intent: VacationIntent,
  limit = MAX_CANDIDATES_PER_SLOT
): ActivityOption[] {
  const seen = new Set<string>();
  const unique = activities.filter((activity) => {
    const key = activity.name.trim().toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const ranked = unique
    .map((activity, index) => ({
      activity,
      index,
      affinity: computeActivityAffinity(activity, intent),
      relevance: activity.relevanceScore ?? 0,
    }))
    .sort(
      (a, b) =>
        b.affinity - a.affinity ||
        b.relevance - a.relevance ||
        a.index - b.index
    )
    .map(({ activity }) => activity);

  // Keep the ranked order, but don't let one kind of place dominate.
  const selected: ActivityOption[] = [];
  const overflow: ActivityOption[] = [];
  const perCategory = new Map<string, number>();
  for (const activity of ranked) {
    const count = perCategory.get(activity.category) ?? 0;
    if (count >= MAX_ACTIVITIES_PER_CATEGORY) {
      overflow.push(activity);
      continue;
    }
    perCategory.set(activity.category, count + 1);
    selected.push(activity);
  }
  return [...selected, ...overflow].slice(0, limit);
}

function trimActivitiesWithDiversity(
  activities: ActivityOption[],
  intent: VacationIntent
): ActivityOption[] {
  return rankActivities(activities, intent);
}

function rankPairsByFit(pairs: RawPair[], priority: BudgetPriority): RawPair[] {
  if (pairs.length < 2) return pairs;
  const costs = pairs.map((p) => p.combinedCost);
  const min = Math.min(...costs);
  const max = Math.max(...costs);
  const weights = PRIORITY_WEIGHTS[priority];
  const fit = new Map(
    pairs.map((pair) => [
      pair,
      weights.quality * stayQuality(pair.stay) +
        weights.cost * (max > min ? 1 - (pair.combinedCost - min) / (max - min) : 1),
    ])
  );
  // Array.prototype.sort is stable: ties keep the cheapest-first order.
  return [...pairs].sort((a, b) => fit.get(b)! - fit.get(a)!);
}

/**
 * Pure, deterministic filtering, date alignment, budget enforcement, and
 * diversity-preserving trimming across flights, stays, and activities.
 */
export function filterAndScoreCandidates(
  params: FilterCandidatesParams
): FeasibilityResult {
  const { intent, flights, stays, activities } = params;
  const diagnostics: string[] = [];
  const currency = intent.budget.currency;
  const hardMax = intent.budget.hardMax;
  const target = intent.budget.target;

  // 1. Duration cap
  const maxFlightHours = intent.location.maxFlightHours;
  let durationFilteredFlights = flights;
  if (typeof maxFlightHours === "number") {
    const maxMinutes = maxFlightHours * 60;
    durationFilteredFlights = flights.filter(
      (flight) => flight.durationMinutes <= maxMinutes
    );
    const prunedByDuration = flights.length - durationFilteredFlights.length;
    if (prunedByDuration > 0) {
      diagnostics.push(
        `Pruned ${prunedByDuration} flight${prunedByDuration === 1 ? "" : "s"} exceeding maxFlightHours (${maxFlightHours}h)`
      );
    }
  }

  // 2. Date alignment across all (flight, stay) pairs
  const allAlignedPairs: RawPair[] = [];
  const alignedFlightIds = new Set<string>();
  const alignedStayIds = new Set<string>();

  for (const flight of durationFilteredFlights) {
    for (const stay of stays) {
      if (isDateAlignedPair(flight, stay)) {
        alignedFlightIds.add(flight.id);
        alignedStayIds.add(stay.id);
        allAlignedPairs.push({
          flight,
          stay,
          combinedCost: roundCurrency(flight.totalPrice + stay.totalPrice),
        });
      }
    }
  }

  allAlignedPairs.sort((a, b) => {
    if (a.combinedCost !== b.combinedCost) {
      return a.combinedCost - b.combinedCost;
    }
    const flightCmp = a.flight.id.localeCompare(b.flight.id);
    if (flightCmp !== 0) return flightCmp;
    return a.stay.id.localeCompare(b.stay.id);
  });

  const unalignedFlightsCount =
    durationFilteredFlights.length - alignedFlightIds.size;
  const unalignedStaysCount = stays.length - alignedStayIds.size;
  if (unalignedFlightsCount > 0 || unalignedStaysCount > 0) {
    diagnostics.push(
      `Pruned ${unalignedFlightsCount} flight${unalignedFlightsCount === 1 ? "" : "s"} and ${unalignedStaysCount} stay${unalignedStaysCount === 1 ? "" : "s"} due to check-in/check-out date mismatch`
    );
  }

  if (allAlignedPairs.length === 0) {
    const feasibleActivities = trimActivitiesWithDiversity(activities, intent);
    if (activities.length > feasibleActivities.length) {
      diagnostics.push(
        `Trimmed activities from ${activities.length} to ${feasibleActivities.length}`
      );
    }
    return {
      feasibleFlights: [],
      feasibleStays: [],
      feasibleActivities,
      alignedPairs: [],
      budgetStatus:
        hardMax !== undefined ? "over_budget_fallback" : "within_target",
      overBudgetBy: 0,
      diagnostics,
    };
  }

  // 3 & 4. Budget math + graceful fallback
  let survivingPairs: RawPair[];
  let budgetStatus: BudgetStatus;
  let overBudgetBy = 0;

  if (hardMax !== undefined) {
    const withinHardMaxPairs = allAlignedPairs.filter(
      (pair) => pair.combinedCost <= hardMax
    );

    if (withinHardMaxPairs.length === 0) {
      budgetStatus = "over_budget_fallback";
      survivingPairs = allAlignedPairs.slice(0, FALLBACK_PAIR_LIMIT);
      overBudgetBy = roundCurrency(
        allAlignedPairs[0]!.combinedCost - hardMax
      );
      diagnostics.push(
        `No aligned pairs fit within hardMax (${hardMax} ${currency}); returning cheapest ${survivingPairs.length} aligned pair${survivingPairs.length === 1 ? "" : "s"} (over budget by ${overBudgetBy} ${currency})`
      );
    } else {
      survivingPairs = withinHardMaxPairs;
      const budgetDroppedFlightIds = new Set<string>();
      const survivingFlightIdSet = new Set(
        survivingPairs.map((p) => p.flight.id)
      );
      for (const fid of alignedFlightIds) {
        if (!survivingFlightIdSet.has(fid)) {
          budgetDroppedFlightIds.add(fid);
        }
      }
      const budgetDroppedStayIds = new Set<string>();
      const survivingStayIdSet = new Set(survivingPairs.map((p) => p.stay.id));
      for (const sid of alignedStayIds) {
        if (!survivingStayIdSet.has(sid)) {
          budgetDroppedStayIds.add(sid);
        }
      }
      if (budgetDroppedFlightIds.size > 0 || budgetDroppedStayIds.size > 0) {
        diagnostics.push(
          `Pruned ${budgetDroppedFlightIds.size} flight${budgetDroppedFlightIds.size === 1 ? "" : "s"} and ${budgetDroppedStayIds.size} stay${budgetDroppedStayIds.size === 1 ? "" : "s"} exceeding hardMax (${hardMax} ${currency})`
        );
      }

      if (target !== undefined) {
        budgetStatus =
          survivingPairs[0]!.combinedCost <= target
            ? "within_target"
            : "within_hard_max";
      } else {
        budgetStatus = "within_hard_max";
      }
    }
  } else {
    survivingPairs = allAlignedPairs;
    if (target !== undefined) {
      budgetStatus =
        survivingPairs[0]!.combinedCost <= target
          ? "within_target"
          : "within_hard_max";
    } else {
      budgetStatus = "within_target";
    }
  }

  // Unique flights & stays participating in survivingPairs
  const survivingFlightsMap = new Map<string, FlightOption>();
  const survivingStaysMap = new Map<string, StayOption>();
  for (const pair of survivingPairs) {
    survivingFlightsMap.set(pair.flight.id, pair.flight);
    survivingStaysMap.set(pair.stay.id, pair.stay);
  }

  const preTrimFlights = [...survivingFlightsMap.values()];
  const preTrimStays = [...survivingStaysMap.values()];

  // 5. Diversity-preserving trimming (max 12 per slot)
  let feasibleFlights = trimFlightsWithDiversity(preTrimFlights);
  let feasibleStays = trimStaysWithDiversity(
    preTrimStays,
    feasibleFlights,
    survivingPairs,
    intent.budget.priority
  );

  const keptFlightIds = new Set(feasibleFlights.map((f) => f.id));
  const keptStayIds = new Set(feasibleStays.map((s) => s.id));

  const keptPairs = survivingPairs.filter(
    (pair) =>
      keptFlightIds.has(pair.flight.id) && keptStayIds.has(pair.stay.id)
  );
  // Within budget, pairs are ranked best-fit first (stay quality vs total
  // cost, weighted by priority) so the default pick is not simply the
  // cheapest. The over-budget fallback stays cheapest-first.
  const finalRawPairs =
    budgetStatus === "over_budget_fallback"
      ? keptPairs
      : rankPairsByFit(keptPairs, intent.budget.priority);

  // Ensure every returned flight/stay still participates in final alignedPairs
  const pairedFlightIds = new Set(finalRawPairs.map((p) => p.flight.id));
  const pairedStayIds = new Set(finalRawPairs.map((p) => p.stay.id));
  feasibleFlights = feasibleFlights.filter((f) => pairedFlightIds.has(f.id));
  feasibleStays = feasibleStays.filter((s) => pairedStayIds.has(s.id));

  if (preTrimFlights.length > feasibleFlights.length) {
    diagnostics.push(
      `Trimmed flights from ${preTrimFlights.length} to ${feasibleFlights.length} while preserving cheapest, fewest-stops, and secondary-date options`
    );
  }
  if (preTrimStays.length > feasibleStays.length) {
    diagnostics.push(
      `Trimmed stays from ${preTrimStays.length} to ${feasibleStays.length} while preserving cheapest and highest-rated options`
    );
  }

  const feasibleActivities = trimActivitiesWithDiversity(activities, intent);
  if (activities.length > feasibleActivities.length) {
    diagnostics.push(
      `Trimmed activities from ${activities.length} to ${feasibleActivities.length}`
    );
  }

  const budgetCapForActivities = hardMax ?? target;
  const alignedPairs: AlignedPair[] = finalRawPairs.map((pair) => ({
    flightId: pair.flight.id,
    stayId: pair.stay.id,
    combinedCost: pair.combinedCost,
    remainingForActivities:
      budgetCapForActivities !== undefined
        ? Math.max(0, roundCurrency(budgetCapForActivities - pair.combinedCost))
        : 0,
  }));

  return {
    feasibleFlights,
    feasibleStays,
    feasibleActivities,
    alignedPairs,
    budgetStatus,
    overBudgetBy,
    diagnostics,
  };
}
