import {
  SwapRequestSchema,
  SwapResponseSchema,
  TradeoffArchetypeSchema,
  TripWorkspaceStateSchema,
  recalculateWorkspacePricing,
  roundCurrency,
  type ActivityAlternative,
  type ActivityOption,
  type FlightAlternative,
  type FlightOption,
  type StayAlternative,
  type StayOption,
  type SwapRequest,
  type SwapResponse,
  type TradeoffArchetype,
  type TripWorkspaceState,
  type VacationIntent,
  type WeatherSummary,
} from "@vacation/contracts";
import { z } from "zod";
import { generateStructured } from "../llm/client.js";
import { filterAndScoreCandidates } from "./feasibilityEngine.js";
import type { WeatherDay } from "./intentPlanner.js";

const ARCHETYPES: readonly TradeoffArchetype[] = [
  "value",
  "comfort",
  "wildcard",
];
const MAX_ALTERNATIVES = 3;

export class SwapError extends Error {
  readonly statusCode: 400 | 404;

  constructor(message: string, statusCode: 400 | 404) {
    super(message);
    this.name = "SwapError";
    this.statusCode = statusCode;
  }
}

export type ExtendedSwapRequest = SwapRequest & {
  replaceSelectedId?: string;
};

export interface ResyncToolProvider {
  searchStays(params: {
    destination: string;
    destinationIata?: string;
    checkIn: string;
    checkOut: string;
    adults: number;
    currency: string;
    notes?: string;
  }): Promise<StayOption[]>;

  getWeather(params: {
    lat: number;
    lng: number;
    startDate: string;
    endDate: string;
  }): Promise<WeatherDay[]>;
}

export interface ResyncForShiftedDatesInput {
  workspace: TripWorkspaceState;
  tools: ResyncToolProvider;
  onProgress?: (msg: string) => void;
}

const StayResyncAlternativeSchema = z.object({
  id: z.string().min(1),
  tradeoffArchetype: TradeoffArchetypeSchema,
  tradeoffLabel: z.string().trim().min(1),
});

const StayResyncSelectionSchema = z.object({
  primaryStayId: z.string().min(1),
  stayAlternatives: z
    .array(StayResyncAlternativeSchema)
    .max(MAX_ALTERNATIVES),
  windowRationale: z.string().trim().min(1),
});

function stripAlternativeMeta<
  T extends FlightAlternative | StayAlternative | ActivityAlternative,
>(
  item: T
): Omit<T, "tradeoffArchetype" | "tradeoffLabel" | "priceDelta"> {
  const {
    tradeoffArchetype: _archetype,
    tradeoffLabel: _label,
    priceDelta: _delta,
    ...base
  } = item;
  return base;
}

function swapSlotItem<
  TOption extends FlightOption | StayOption | ActivityOption,
  TAlt extends TOption & {
    tradeoffArchetype: TradeoffArchetype;
    tradeoffLabel: string;
    priceDelta: number;
  },
>(slot: { selected: TOption; alternatives: TAlt[]; locked: boolean }, alternativeId: string): {
  selected: TOption;
  alternatives: TAlt[];
  locked: boolean;
} {
  const matchIndex = slot.alternatives.findIndex(
    (alt) => alt.id === alternativeId
  );
  if (matchIndex === -1) {
    throw new SwapError(
      `Alternative "${alternativeId}" was not found in slot alternatives`,
      404
    );
  }

  const matchedAlt = slot.alternatives[matchIndex]!;
  const newSelected = stripAlternativeMeta(matchedAlt) as unknown as TOption;
  const previousAsAlt = {
    ...slot.selected,
    tradeoffArchetype: matchedAlt.tradeoffArchetype,
    tradeoffLabel: "Previous pick",
    priceDelta: 0,
  } as unknown as TAlt;

  const updatedAlternatives = slot.alternatives.map((alt, idx) =>
    idx === matchIndex ? previousAsAlt : alt
  );

  return {
    ...slot,
    selected: newSelected,
    alternatives: updatedAlternatives,
  };
}

/**
 * Pure, deterministic instant slot swap (zero LLM calls).
 * Validates the swap request, swaps the item inside the target slot,
 * flags shifted-date flight swaps for resync, and recalculates all pricing.
 */
export function executeInstantSwap(
  workspace: TripWorkspaceState,
  req: ExtendedSwapRequest
): SwapResponse {
  const parsed = SwapRequestSchema.safeParse(req);
  if (!parsed.success) {
    throw new SwapError(
      `Invalid swap request: ${parsed.error.issues.map((i) => i.message).join("; ")}`,
      400
    );
  }

  const { slot, alternativeId } = parsed.data;
  const nowIso = new Date().toISOString();

  let updatedWorkspace: TripWorkspaceState;
  let requiresDateResync = false;
  let resyncReason: string | undefined;

  if (slot === "flight") {
    const swappedFlightSlot = swapSlotItem(
      workspace.slots.flight,
      alternativeId
    );
    const newFlight = swappedFlightSlot.selected;
    const datesChanged =
      newFlight.departureDate !== workspace.selectedDates.start ||
      newFlight.returnDate !== workspace.selectedDates.end;

    if (datesChanged) {
      requiresDateResync = true;
      resyncReason = `Flight shifted travel dates from ${workspace.selectedDates.start}–${workspace.selectedDates.end} to ${newFlight.departureDate}–${newFlight.returnDate}; accommodation and weather need re-syncing.`;
    }

    updatedWorkspace = {
      ...workspace,
      selectedDates: datesChanged
        ? { start: newFlight.departureDate, end: newFlight.returnDate }
        : workspace.selectedDates,
      slots: {
        ...workspace.slots,
        flight: {
          ...swappedFlightSlot,
          locked: datesChanged ? true : swappedFlightSlot.locked,
        },
      },
      pricing: {
        ...workspace.pricing,
        lastVerifiedAt: nowIso,
      },
    };
  } else if (slot === "accommodation") {
    const swappedStaySlot = swapSlotItem(
      workspace.slots.accommodation,
      alternativeId
    );
    updatedWorkspace = {
      ...workspace,
      slots: {
        ...workspace.slots,
        accommodation: swappedStaySlot,
      },
      pricing: {
        ...workspace.pricing,
        lastVerifiedAt: nowIso,
      },
    };
  } else {
    // activities slot (supports optional replaceSelectedId when targeting current selection)
    if (
      req.replaceSelectedId !== undefined &&
      req.replaceSelectedId !== workspace.slots.activities.selected.id &&
      !workspace.slots.activities.selected.id.includes(req.replaceSelectedId)
    ) {
      throw new SwapError(
        `Selected activity "${req.replaceSelectedId}" does not match current activities slot selection`,
        400
      );
    }

    const swappedActivitySlot = swapSlotItem(
      workspace.slots.activities,
      alternativeId
    );
    updatedWorkspace = {
      ...workspace,
      slots: {
        ...workspace.slots,
        activities: swappedActivitySlot,
      },
      pricing: {
        ...workspace.pricing,
        lastVerifiedAt: nowIso,
      },
    };
  }

  const pricedWorkspace = recalculateWorkspacePricing(updatedWorkspace);

  return SwapResponseSchema.parse({
    workspace: pricedWorkspace,
    requiresDateResync,
    ...(resyncReason !== undefined ? { resyncReason } : {}),
  });
}

function resolveWeatherTemp(day: WeatherDay): number {
  if (typeof day.avgTempC === "number") return day.avgTempC;
  if (typeof day.tempMaxC === "number" && typeof day.tempMinC === "number") {
    return (day.tempMaxC + day.tempMinC) / 2;
  }
  if (typeof day.tempMaxC === "number") return day.tempMaxC;
  if (typeof day.tempMinC === "number") return day.tempMinC;
  return 20;
}

function buildWeatherSummary(
  weatherDays: WeatherDay[],
  fallback: WeatherSummary
): WeatherSummary {
  if (weatherDays.length === 0) {
    return fallback;
  }

  const avgTempC =
    Math.round(
      (weatherDays.reduce((sum, d) => sum + resolveWeatherTemp(d), 0) /
        weatherDays.length) *
        10
    ) / 10;

  const rainChancePct = Math.min(
    100,
    Math.max(
      0,
      Math.round(
        weatherDays.reduce((sum, d) => sum + d.rainChancePct, 0) /
          weatherDays.length
      )
    )
  );

  const condition =
    rainChancePct <= 20
      ? "Mostly sunny and mild"
      : rainChancePct <= 45
        ? "Partly cloudy with a moderate chance of showers"
        : "Unsettled with a higher chance of rain";

  return {
    avgTempC,
    rainChancePct,
    summary: `${condition}, averaging ${avgTempC}°C with a ${rainChancePct}% chance of rain.`,
  };
}

function hydrateResyncedStays(
  selection: z.infer<typeof StayResyncSelectionSchema>,
  feasibleStays: StayOption[]
): { selected: StayOption; alternatives: StayAlternative[] } {
  const stayById = new Map(feasibleStays.map((s) => [s.id, s]));
  const primaryStay = stayById.get(selection.primaryStayId) ?? feasibleStays[0]!;

  const seenIds = new Set<string>([primaryStay.id]);
  const alternatives: StayAlternative[] = [];

  for (const pick of selection.stayAlternatives) {
    if (alternatives.length >= MAX_ALTERNATIVES) break;
    const candidate = stayById.get(pick.id);
    if (!candidate || seenIds.has(candidate.id)) continue;
    seenIds.add(candidate.id);
    alternatives.push({
      ...candidate,
      tradeoffArchetype: pick.tradeoffArchetype,
      tradeoffLabel: pick.tradeoffLabel.replace(/\s+/g, " ").trim() || "Alternative stay",
      priceDelta: 0,
    });
  }

  const remaining = feasibleStays.filter((s) => !seenIds.has(s.id));
  const usedArchetypes = new Set(alternatives.map((a) => a.tradeoffArchetype));
  const missingArchetypes = ARCHETYPES.filter((a) => !usedArchetypes.has(a));

  for (const archetype of missingArchetypes) {
    if (alternatives.length >= MAX_ALTERNATIVES) break;
    const pool = remaining.filter((s) => !seenIds.has(s.id));
    if (pool.length === 0) break;

    let chosen: StayOption;
    let label: string;

    if (archetype === "value") {
      chosen = [...pool].sort((a, b) => a.totalPrice - b.totalPrice)[0]!;
      label = "Budget-friendly stay";
    } else if (archetype === "comfort") {
      chosen = [...pool].sort((a, b) => b.rating - a.rating)[0]!;
      label = "Higher-rated stay";
    } else {
      chosen =
        pool.find((s) => s.neighborhood !== primaryStay.neighborhood) ??
        pool[0]!;
      label = `${chosen.neighborhood} neighborhood`;
    }

    seenIds.add(chosen.id);
    alternatives.push({
      ...chosen,
      tradeoffArchetype: archetype,
      tradeoffLabel: label,
      priceDelta: 0,
    });
  }

  for (const candidate of remaining) {
    if (alternatives.length >= MAX_ALTERNATIVES) break;
    if (seenIds.has(candidate.id)) continue;
    seenIds.add(candidate.id);
    alternatives.push({
      ...candidate,
      tradeoffArchetype: ARCHETYPES[alternatives.length % ARCHETYPES.length] ?? "value",
      tradeoffLabel: "Alternative stay",
      priceDelta: 0,
    });
  }

  return {
    selected: primaryStay,
    alternatives: alternatives.slice(0, MAX_ALTERNATIVES),
  };
}

/**
 * Re-syncs accommodation and weather for shifted flight dates while keeping
 * `slots.flight` and `slots.activities` frozen.
 */
export async function resyncForShiftedDates(
  input: ResyncForShiftedDatesInput
): Promise<TripWorkspaceState> {
  const { workspace, tools, onProgress } = input;
  const frozenFlightSlot = workspace.slots.flight;
  const frozenFlight = frozenFlightSlot.selected;
  const checkIn = workspace.selectedDates.start;
  const checkOut = workspace.selectedDates.end;

  onProgress?.(
    `Fetching updated stays and weather for shifted dates ${checkIn} to ${checkOut}...`
  );

  const destination =
    workspace.intent.location.queries?.[0] ?? frozenFlight.destinationIata;
  const coords = workspace.slots.activities.selected.coordinates ??
    workspace.slots.activities.alternatives.find((a) => a.coordinates)
      ?.coordinates ?? { lat: 0, lng: 0 };

  const [freshStays, weatherDays] = await Promise.all([
    tools.searchStays({
      destination,
      destinationIata: frozenFlight.destinationIata,
      checkIn,
      checkOut,
      adults: workspace.intent.party.adults,
      currency: workspace.intent.budget.currency,
      ...(workspace.intent.party.notes
        ? { notes: workspace.intent.party.notes }
        : {}),
    }),
    tools.getWeather({
      lat: coords.lat,
      lng: coords.lng,
      startDate: checkIn,
      endDate: checkOut,
    }),
  ]);

  const hardMax = workspace.intent.budget.hardMax;
  const target = workspace.intent.budget.target;
  const remainingHardMax =
    hardMax !== undefined
      ? Math.max(0, roundCurrency(hardMax - frozenFlight.totalPrice))
      : undefined;
  const remainingTarget =
    target !== undefined
      ? Math.max(0, roundCurrency(target - frozenFlight.totalPrice))
      : undefined;

  const stayBudgetIntent: VacationIntent = {
    ...workspace.intent,
    budget: {
      ...workspace.intent.budget,
      ...(remainingHardMax !== undefined
        ? { hardMax: remainingHardMax }
        : {}),
      ...(remainingTarget !== undefined
        ? {
            target:
              remainingHardMax !== undefined
                ? Math.min(remainingTarget, remainingHardMax)
                : remainingTarget,
          }
        : {}),
    },
  };

  // Use a zero-price shim for the already-subtracted flight so feasibilityEngine
  // enforces stay.totalPrice <= remainingBudget (`hardMax - flight.totalPrice`).
  const flightDateShim: FlightOption = {
    ...frozenFlight,
    departureDate: checkIn,
    returnDate: checkOut,
    totalPrice: 0,
  };

  const feasibility = filterAndScoreCandidates({
    intent: stayBudgetIntent,
    flights: [flightDateShim],
    stays: freshStays,
    activities: [],
  });

  if (feasibility.feasibleStays.length === 0) {
    throw new SwapError(
      `No date-aligned stays found for shifted dates ${checkIn} to ${checkOut}`,
      404
    );
  }

  onProgress?.(
    `Re-curating accommodation from ${feasibility.feasibleStays.length} aligned stay options...`
  );

  const selection = await generateStructured({
    schema: StayResyncSelectionSchema,
    instructions: [
      "You are re-curating ONLY accommodation for shifted travel dates while the flight stays locked.",
      "Select verified IDs from the provided feasibleStays list.",
      "Prefer keeping the traveler's previous stay if it fits well on the new dates; otherwise pick the best overall fit within remainingBudget.",
      "Provide up to 3 distinct stayAlternatives (value, comfort, wildcard) with short tradeoffLabels (<36 chars).",
      "Write 1 concise windowRationale sentence noting the locked flight dates and updated stay choice.",
    ].join("\n"),
    prompt: JSON.stringify(
      {
        selectedDates: workspace.selectedDates,
        lockedFlight: {
          id: frozenFlight.id,
          airline: frozenFlight.airlineName,
          totalPrice: frozenFlight.totalPrice,
          currency: frozenFlight.currency,
        },
        previousStayId: workspace.slots.accommodation.selected.id,
        remainingBudgetForStay: remainingHardMax,
        feasibleStays: feasibility.feasibleStays.map((s) => ({
          id: s.id,
          name: s.name,
          neighborhood: s.neighborhood,
          rating: s.rating,
          reviewCount: s.reviewCount,
          checkIn: s.checkIn,
          checkOut: s.checkOut,
          totalPrice: s.totalPrice,
          currency: s.currency,
          amenities: s.amenities.slice(0, 4),
        })),
      },
      null,
      2
    ),
  });

  const hydratedStays = hydrateResyncedStays(
    selection,
    feasibility.feasibleStays
  );
  const weatherSummary = buildWeatherSummary(
    weatherDays,
    workspace.weatherSummary
  );

  const updatedWorkspace: TripWorkspaceState = {
    ...workspace,
    windowRationale: selection.windowRationale,
    weatherSummary,
    slots: {
      flight: frozenFlightSlot,
      accommodation: {
        selected: hydratedStays.selected,
        alternatives: hydratedStays.alternatives,
        locked: false,
      },
      activities: workspace.slots.activities,
    },
    pricing: {
      ...workspace.pricing,
      lastVerifiedAt: new Date().toISOString(),
    },
  };

  const priced = recalculateWorkspacePricing(updatedWorkspace);
  return TripWorkspaceStateSchema.parse(priced);
}
