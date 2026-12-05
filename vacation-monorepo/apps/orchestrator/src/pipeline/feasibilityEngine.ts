import {
  roundCurrency,
  type ActivityOption,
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
  survivingPairs: RawPair[]
): StayOption[] {
  if (stays.length <= MAX_CANDIDATES_PER_SLOT) {
    return [...stays].sort(compareStaysByPrice);
  }

  const byPrice = [...stays].sort(compareStaysByPrice);
  const byRating = [...stays].sort(compareStaysByRating);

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

  // 1. Cheapest stay and highest-rated stay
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

  // 3. Fill remaining slots with cheapest stays
  for (const stay of byPrice) {
    if (selected.length >= MAX_CANDIDATES_PER_SLOT) {
      break;
    }
    addStay(stay);
  }

  return selected.sort(compareStaysByPrice);
}

function computeActivityAffinity(
  activity: ActivityOption,
  intent: VacationIntent
): number {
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

function trimActivitiesWithDiversity(
  activities: ActivityOption[],
  intent: VacationIntent
): ActivityOption[] {
  if (activities.length <= MAX_CANDIDATES_PER_SLOT) {
    return [...activities].sort((a, b) => {
      const affinityDiff =
        computeActivityAffinity(b, intent) - computeActivityAffinity(a, intent);
      if (affinityDiff !== 0) return affinityDiff;
      if (a.estimatedPrice !== b.estimatedPrice) {
        return a.estimatedPrice - b.estimatedPrice;
      }
      return a.id.localeCompare(b.id);
    });
  }

  const byPrice = [...activities].sort((a, b) => {
    if (a.estimatedPrice !== b.estimatedPrice) {
      return a.estimatedPrice - b.estimatedPrice;
    }
    return a.id.localeCompare(b.id);
  });

  const byAffinity = [...activities].sort((a, b) => {
    const affinityDiff =
      computeActivityAffinity(b, intent) - computeActivityAffinity(a, intent);
    if (affinityDiff !== 0) return affinityDiff;
    if (a.estimatedPrice !== b.estimatedPrice) {
      return a.estimatedPrice - b.estimatedPrice;
    }
    return a.id.localeCompare(b.id);
  });

  const selected: ActivityOption[] = [];
  const selectedIds = new Set<string>();

  const addActivity = (activity: ActivityOption | undefined): void => {
    if (
      activity &&
      !selectedIds.has(activity.id) &&
      selected.length < MAX_CANDIDATES_PER_SLOT
    ) {
      selected.push(activity);
      selectedIds.add(activity.id);
    }
  };

  // Cheapest + best tag-matched + indoor/outdoor diversity
  addActivity(byPrice[0]);
  addActivity(byAffinity[0]);
  addActivity(byAffinity.find((a) => a.weatherFriendly === "indoor"));
  addActivity(byAffinity.find((a) => a.weatherFriendly === "outdoor"));

  for (const activity of byAffinity) {
    if (selected.length >= MAX_CANDIDATES_PER_SLOT) {
      break;
    }
    addActivity(activity);
  }

  return selected;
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
    survivingPairs
  );

  const keptFlightIds = new Set(feasibleFlights.map((f) => f.id));
  const keptStayIds = new Set(feasibleStays.map((s) => s.id));

  const finalRawPairs = survivingPairs.filter(
    (pair) =>
      keptFlightIds.has(pair.flight.id) && keptStayIds.has(pair.stay.id)
  );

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
