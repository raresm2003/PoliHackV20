import {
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
  type TradeoffArchetype,
  type TripWorkspaceState,
  type VacationIntent,
  type WeatherSummary,
  type WorkspaceDataSource,
} from "@vacation/contracts";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { generateStructured } from "../llm/client.js";
import type { AlignedPair, FeasibilityResult } from "./feasibilityEngine.js";

const ARCHETYPES: readonly TradeoffArchetype[] = [
  "value",
  "comfort",
  "wildcard",
];
const MAX_ALTERNATIVES = 3;

export const CuratorAlternativePickSchema = z.object({
  id: z.string().min(1),
  tradeoffArchetype: TradeoffArchetypeSchema,
  tradeoffLabel: z.string().trim().min(1),
});

export const CuratorSelectionSchema = z.object({
  primaryFlightId: z.string().min(1),
  flightAlternatives: z.array(CuratorAlternativePickSchema).max(MAX_ALTERNATIVES),
  primaryStayId: z.string().min(1),
  stayAlternatives: z.array(CuratorAlternativePickSchema).max(MAX_ALTERNATIVES),
  primaryActivityIds: z.array(z.string().min(1)).min(2).max(4),
  activityAlternatives: z
    .array(CuratorAlternativePickSchema)
    .max(MAX_ALTERNATIVES),
  windowRationale: z.string().trim().min(1),
});

export type CuratorAlternativePick = z.infer<
  typeof CuratorAlternativePickSchema
>;
export type CuratorSelection = z.infer<typeof CuratorSelectionSchema>;

export interface CurateWorkspaceInput {
  tripId?: string;
  intent: VacationIntent;
  feasibility?: FeasibilityResult;
  feasibleFlights?: FlightOption[];
  feasibleStays?: StayOption[];
  feasibleActivities?: ActivityOption[];
  alignedPairs?: AlignedPair[];
  weatherSummary?: WeatherSummary;
  windowContext?: string;
  dataSource?: WorkspaceDataSource;
  onProgress?: (msg: string) => void;
}

function normalizeLabel(label: string, fallback: string): string {
  const cleaned = label.replace(/\s+/g, " ").trim();
  if (!cleaned) {
    return fallback;
  }
  return cleaned;
}

function inferDataSource(
  flights: FlightOption[],
  stays: StayOption[],
  activities: ActivityOption[]
): WorkspaceDataSource {
  // Any simulated provider data makes the whole workspace "sandbox"; it is
  // "live" only when every non-mock source returned real data.
  const hasSandbox =
    flights.some((f) => f.provider === "duffel_sandbox") ||
    stays.some((s) => s.provider === "liteapi_sandbox");
  if (hasSandbox) return "sandbox";
  const hasLive =
    flights.some((f) => f.provider === "duffel") ||
    stays.some((s) => s.provider === "liteapi") ||
    activities.some((a) => a.provider === "geoapify");
  return hasLive ? "live" : "mock";
}

function bundlePrimaryActivities(items: ActivityOption[]): ActivityOption {
  if (items.length === 1) {
    return items[0]!;
  }

  const first = items[0]!;
  const allGeoapify = items.every((item) => item.provider === "geoapify");
  const neighborhoods = [...new Set(items.map((item) => item.neighborhood))];
  const allIndoor = items.every((item) => item.weatherFriendly === "indoor");
  const allOutdoor = items.every((item) => item.weatherFriendly === "outdoor");

  const weatherFriendly = allIndoor
    ? "indoor"
    : allOutdoor
      ? "outdoor"
      : "both";

  const totalDuration = roundCurrency(
    items.reduce((sum, item) => sum + item.durationHours, 0)
  );
  const totalPrice = roundCurrency(
    items.reduce((sum, item) => sum + item.estimatedPrice, 0)
  );

  return {
    id: `bundle_${items.map((item) => item.id).join("_")}`,
    provider: allGeoapify ? "geoapify" : first.provider,
    name: items.map((item) => item.name).join(" + "),
    category: "curated-bundle",
    neighborhood: neighborhoods.join(", "),
    durationHours: totalDuration > 0 ? totalDuration : 1,
    estimatedPrice: totalPrice,
    currency: first.currency,
    weatherFriendly,
    description: `${items.length} curated experiences: ${items
      .map(
        (item) =>
          `${item.name} (${item.durationHours}h, ${item.currency} ${item.estimatedPrice})`
      )
      .join("; ")}.`,
    ...(first.coordinates ? { coordinates: first.coordinates } : {}),
  };
}

function hydrateFlightAlternatives(
  picks: CuratorAlternativePick[],
  primaryFlight: FlightOption,
  feasibleFlights: FlightOption[],
  flightById: Map<string, FlightOption>
): FlightAlternative[] {
  const seenIds = new Set<string>([primaryFlight.id]);
  const result: FlightAlternative[] = [];

  for (const pick of picks) {
    if (result.length >= MAX_ALTERNATIVES) {
      break;
    }
    const candidate = flightById.get(pick.id);
    if (!candidate || seenIds.has(candidate.id)) {
      continue;
    }
    seenIds.add(candidate.id);
    result.push({
      ...candidate,
      tradeoffArchetype: pick.tradeoffArchetype,
      tradeoffLabel: normalizeLabel(pick.tradeoffLabel, "Alternative flight"),
      priceDelta: 0,
    });
  }

  const remaining = feasibleFlights.filter((f) => !seenIds.has(f.id));
  const usedArchetypes = new Set(result.map((alt) => alt.tradeoffArchetype));
  const missingArchetypes = ARCHETYPES.filter((a) => !usedArchetypes.has(a));

  const pickByArchetype = (
    archetype: TradeoffArchetype
  ): { flight: FlightOption; label: string } | undefined => {
    const pool = remaining.filter((f) => !seenIds.has(f.id));
    if (pool.length === 0) return undefined;

    if (archetype === "value") {
      const sorted = [...pool].sort((a, b) => a.totalPrice - b.totalPrice);
      return { flight: sorted[0]!, label: "Lower fare option" };
    }
    if (archetype === "comfort") {
      const sorted = [...pool].sort((a, b) => {
        if (a.stops !== b.stops) return a.stops - b.stops;
        return a.durationMinutes - b.durationMinutes;
      });
      const chosen = sorted[0]!;
      return {
        flight: chosen,
        label: chosen.stops === 0 ? "Direct flight option" : "Shorter flight",
      };
    }
    // wildcard: prefer shifted dates if available
    const shifted = pool.find(
      (f) =>
        f.departureDate !== primaryFlight.departureDate ||
        f.returnDate !== primaryFlight.returnDate
    );
    const chosen = shifted ?? pool[0]!;
    return {
      flight: chosen,
      label: shifted ? "Shifted dates option" : "Alternative carrier",
    };
  };

  for (const archetype of missingArchetypes) {
    if (result.length >= MAX_ALTERNATIVES) break;
    const match = pickByArchetype(archetype);
    if (!match) break;
    seenIds.add(match.flight.id);
    result.push({
      ...match.flight,
      tradeoffArchetype: archetype,
      tradeoffLabel: match.label,
      priceDelta: 0,
    });
  }

  for (const candidate of remaining) {
    if (result.length >= MAX_ALTERNATIVES) break;
    if (seenIds.has(candidate.id)) continue;
    seenIds.add(candidate.id);
    const fallbackArchetype =
      ARCHETYPES[result.length % ARCHETYPES.length] ?? "value";
    result.push({
      ...candidate,
      tradeoffArchetype: fallbackArchetype,
      tradeoffLabel: "Alternative schedule",
      priceDelta: 0,
    });
  }

  return result.slice(0, MAX_ALTERNATIVES);
}

function hydrateStayAlternatives(
  picks: CuratorAlternativePick[],
  primaryStay: StayOption,
  primaryFlight: FlightOption,
  feasibleStays: StayOption[],
  stayById: Map<string, StayOption>,
  alignedPairSet: Set<string>
): StayAlternative[] {
  const seenIds = new Set<string>([primaryStay.id]);
  const result: StayAlternative[] = [];

  for (const pick of picks) {
    if (result.length >= MAX_ALTERNATIVES) {
      break;
    }
    const candidate = stayById.get(pick.id);
    if (!candidate || seenIds.has(candidate.id)) {
      continue;
    }
    seenIds.add(candidate.id);
    result.push({
      ...candidate,
      tradeoffArchetype: pick.tradeoffArchetype,
      tradeoffLabel: normalizeLabel(pick.tradeoffLabel, "Alternative stay"),
      priceDelta: 0,
    });
  }

  const remainingAll = feasibleStays.filter((s) => !seenIds.has(s.id));
  const alignedRemaining = remainingAll.filter((s) =>
    alignedPairSet.has(`${primaryFlight.id}|${s.id}`)
  );
  const preferredPool =
    alignedRemaining.length > 0 ? alignedRemaining : remainingAll;

  const usedArchetypes = new Set(result.map((alt) => alt.tradeoffArchetype));
  const missingArchetypes = ARCHETYPES.filter((a) => !usedArchetypes.has(a));

  const pickByArchetype = (
    archetype: TradeoffArchetype
  ): { stay: StayOption; label: string } | undefined => {
    const pool = preferredPool.filter((s) => !seenIds.has(s.id));
    const fallbackPool =
      pool.length > 0 ? pool : remainingAll.filter((s) => !seenIds.has(s.id));
    if (fallbackPool.length === 0) return undefined;

    if (archetype === "value") {
      const sorted = [...fallbackPool].sort(
        (a, b) => a.totalPrice - b.totalPrice
      );
      return { stay: sorted[0]!, label: "Budget-friendly stay" };
    }
    if (archetype === "comfort") {
      const sorted = [...fallbackPool].sort((a, b) => {
        if (b.rating !== a.rating) return b.rating - a.rating;
        return b.reviewCount - a.reviewCount;
      });
      return { stay: sorted[0]!, label: "Higher-rated stay" };
    }
    const distinctNeighborhood = fallbackPool.find(
      (s) => s.neighborhood !== primaryStay.neighborhood
    );
    const chosen = distinctNeighborhood ?? fallbackPool[0]!;
    return {
      stay: chosen,
      label: distinctNeighborhood
        ? `${chosen.neighborhood} neighborhood`
        : "Different stay style",
    };
  };

  for (const archetype of missingArchetypes) {
    if (result.length >= MAX_ALTERNATIVES) break;
    const match = pickByArchetype(archetype);
    if (!match) break;
    seenIds.add(match.stay.id);
    result.push({
      ...match.stay,
      tradeoffArchetype: archetype,
      tradeoffLabel: match.label,
      priceDelta: 0,
    });
  }

  for (const candidate of remainingAll) {
    if (result.length >= MAX_ALTERNATIVES) break;
    if (seenIds.has(candidate.id)) continue;
    seenIds.add(candidate.id);
    const fallbackArchetype =
      ARCHETYPES[result.length % ARCHETYPES.length] ?? "value";
    result.push({
      ...candidate,
      tradeoffArchetype: fallbackArchetype,
      tradeoffLabel: "Alternative stay",
      priceDelta: 0,
    });
  }

  return result.slice(0, MAX_ALTERNATIVES);
}

function hydrateActivities(
  selectedPrimaryIds: string[],
  picks: CuratorAlternativePick[],
  feasibleActivities: ActivityOption[],
  activityById: Map<string, ActivityOption>
): { primary: ActivityOption; alternatives: ActivityAlternative[] } {
  const primaryItems: ActivityOption[] = [];
  const primaryIds = new Set<string>();

  for (const id of selectedPrimaryIds) {
    const candidate = activityById.get(id);
    if (!candidate || primaryIds.has(candidate.id)) {
      continue;
    }
    primaryIds.add(candidate.id);
    primaryItems.push(candidate);
  }

  // Ensure at least 1 (preferring 2 when enough candidates exist) primary activities
  const minPrimaryTarget = feasibleActivities.length >= 4 ? 2 : 1;
  if (primaryItems.length < minPrimaryTarget) {
    for (const candidate of feasibleActivities) {
      if (primaryItems.length >= minPrimaryTarget) break;
      if (primaryIds.has(candidate.id)) continue;
      primaryIds.add(candidate.id);
      primaryItems.push(candidate);
    }
  }

  const primary = bundlePrimaryActivities(primaryItems);

  const seenAltIds = new Set<string>(primaryIds);
  const alternatives: ActivityAlternative[] = [];

  for (const pick of picks) {
    if (alternatives.length >= MAX_ALTERNATIVES) {
      break;
    }
    const candidate = activityById.get(pick.id);
    if (!candidate || seenAltIds.has(candidate.id)) {
      continue;
    }
    seenAltIds.add(candidate.id);
    alternatives.push({
      ...candidate,
      tradeoffArchetype: pick.tradeoffArchetype,
      tradeoffLabel: normalizeLabel(
        pick.tradeoffLabel,
        "Alternative activity"
      ),
      priceDelta: 0,
    });
  }

  const remaining = feasibleActivities.filter((a) => !seenAltIds.has(a.id));
  const usedArchetypes = new Set(
    alternatives.map((alt) => alt.tradeoffArchetype)
  );
  const missingArchetypes = ARCHETYPES.filter((a) => !usedArchetypes.has(a));

  const pickByArchetype = (
    archetype: TradeoffArchetype
  ): { activity: ActivityOption; label: string } | undefined => {
    const pool = remaining.filter((a) => !seenAltIds.has(a.id));
    if (pool.length === 0) return undefined;

    if (archetype === "value") {
      const sorted = [...pool].sort(
        (a, b) => a.estimatedPrice - b.estimatedPrice
      );
      return { activity: sorted[0]!, label: "Lower-cost experience" };
    }
    if (archetype === "comfort") {
      const sorted = [...pool].sort(
        (a, b) => b.estimatedPrice - a.estimatedPrice
      );
      return { activity: sorted[0]!, label: "Premium experience" };
    }
    const distinctCategory = pool.find(
      (a) => a.weatherFriendly === "indoor" || a.category !== primary.category
    );
    const chosen = distinctCategory ?? pool[0]!;
    return {
      activity: chosen,
      label:
        chosen.weatherFriendly === "indoor"
          ? "Indoor backup option"
          : "Different activity style",
    };
  };

  for (const archetype of missingArchetypes) {
    if (alternatives.length >= MAX_ALTERNATIVES) break;
    const match = pickByArchetype(archetype);
    if (!match) break;
    seenAltIds.add(match.activity.id);
    alternatives.push({
      ...match.activity,
      tradeoffArchetype: archetype,
      tradeoffLabel: match.label,
      priceDelta: 0,
    });
  }

  for (const candidate of remaining) {
    if (alternatives.length >= MAX_ALTERNATIVES) break;
    if (seenAltIds.has(candidate.id)) continue;
    seenAltIds.add(candidate.id);
    const fallbackArchetype =
      ARCHETYPES[alternatives.length % ARCHETYPES.length] ?? "value";
    alternatives.push({
      ...candidate,
      tradeoffArchetype: fallbackArchetype,
      tradeoffLabel: "Alternative activity",
      priceDelta: 0,
    });
  }

  return {
    primary,
    alternatives: alternatives.slice(0, MAX_ALTERNATIVES),
  };
}

/**
 * Curates a complete TripWorkspaceState using ID-only LLM selection followed
 * by deterministic hydration, alignment guards, and exact pricing calculation.
 */
export async function curateWorkspace(
  input: CurateWorkspaceInput
): Promise<TripWorkspaceState> {
  const feasibleFlights =
    input.feasibility?.feasibleFlights ?? input.feasibleFlights ?? [];
  const feasibleStays =
    input.feasibility?.feasibleStays ?? input.feasibleStays ?? [];
  const feasibleActivities =
    input.feasibility?.feasibleActivities ?? input.feasibleActivities ?? [];
  const alignedPairs =
    input.feasibility?.alignedPairs ?? input.alignedPairs ?? [];

  if (
    feasibleFlights.length === 0 ||
    feasibleStays.length === 0 ||
    alignedPairs.length === 0
  ) {
    throw new Error(
      "Cannot curate workspace without at least one aligned flight and stay pair"
    );
  }
  if (feasibleActivities.length === 0) {
    throw new Error(
      "Cannot curate workspace without at least one feasible activity"
    );
  }

  input.onProgress?.(
    `Curating workspace from ${feasibleFlights.length} flights, ${feasibleStays.length} stays, and ${feasibleActivities.length} activities...`
  );

  const instructions = [
    "You are a precision travel Curator. Select ONLY verified IDs and short tradeoff labels—NEVER output raw prices, totals, or timestamps.",
    "RULES:",
    "1. primaryFlightId and primaryStayId MUST come from the provided alignedPairs list so check-in/check-out dates match and budget rules hold.",
    "2. Pick up to 3 genuinely distinct alternatives for flightAlternatives, stayAlternatives, and activityAlternatives:",
    "   - value: meaningfully cheaper with an honest trade-off.",
    "   - comfort: better quality or convenience (e.g., direct flight, higher rating, or better amenities).",
    "   - wildcard: different style or neighborhood—and for Flights, prefer a candidate on shifted dates inside the user's flexible window if available.",
    "3. Keep every tradeoffLabel under 36 characters, punchy, and without redundant price numbers (e.g. 'Direct morning · +bags').",
    "4. primaryActivityIds must include 2 to 4 distinct activity IDs matching the traveler's interests and remaining budget.",
    "5. windowRationale must be 1-2 concise sentences explaining why these dates and primary picks won.",
  ].join("\n");

  const promptPayload = {
    intent: input.intent,
    ...(input.windowContext ? { windowContext: input.windowContext } : {}),
    ...(input.weatherSummary ? { weatherSummary: input.weatherSummary } : {}),
    alignedPairs: alignedPairs.slice(0, 20),
    flights: feasibleFlights.map((f) => ({
      id: f.id,
      airline: f.airlineName,
      departureDate: f.departureDate,
      returnDate: f.returnDate,
      stops: f.stops,
      durationMinutes: f.durationMinutes,
      totalPrice: f.totalPrice,
      currency: f.currency,
    })),
    stays: feasibleStays.map((s) => ({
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
    activities: feasibleActivities.map((a) => ({
      id: a.id,
      name: a.name,
      category: a.category,
      neighborhood: a.neighborhood,
      durationHours: a.durationHours,
      estimatedPrice: a.estimatedPrice,
      currency: a.currency,
      weatherFriendly: a.weatherFriendly,
    })),
  };

  const selection = await generateStructured({
    schema: CuratorSelectionSchema,
    instructions,
    prompt: `Select the primary options and alternatives from these verified candidates:\n${JSON.stringify(promptPayload, null, 2)}`,
  });

  // Build verified candidate maps
  const flightById = new Map(feasibleFlights.map((f) => [f.id, f]));
  const stayById = new Map(feasibleStays.map((s) => [s.id, s]));
  const activityById = new Map(feasibleActivities.map((a) => [a.id, a]));
  const alignedPairSet = new Set(
    alignedPairs.map((pair) => `${pair.flightId}|${pair.stayId}`)
  );

  // Deterministic guard for primaryFlight + primaryStay alignment
  const topPair = alignedPairs[0]!;
  const isRequestedPairValid =
    flightById.has(selection.primaryFlightId) &&
    stayById.has(selection.primaryStayId) &&
    alignedPairSet.has(
      `${selection.primaryFlightId}|${selection.primaryStayId}`
    );

  const primaryFlightId = isRequestedPairValid
    ? selection.primaryFlightId
    : topPair.flightId;
  const primaryStayId = isRequestedPairValid
    ? selection.primaryStayId
    : topPair.stayId;

  const primaryFlight = flightById.get(primaryFlightId);
  const primaryStay = stayById.get(primaryStayId);

  if (!primaryFlight || !primaryStay) {
    throw new Error(
      `Aligned pair (${primaryFlightId}, ${primaryStayId}) could not be hydrated from feasible candidates`
    );
  }

  const hydratedFlightAlts = hydrateFlightAlternatives(
    selection.flightAlternatives,
    primaryFlight,
    feasibleFlights,
    flightById
  );

  const hydratedStayAlts = hydrateStayAlternatives(
    selection.stayAlternatives,
    primaryStay,
    primaryFlight,
    feasibleStays,
    stayById,
    alignedPairSet
  );

  const hydratedActivities = hydrateActivities(
    selection.primaryActivityIds,
    selection.activityAlternatives,
    feasibleActivities,
    activityById
  );

  const weatherSummary: WeatherSummary = input.weatherSummary ?? {
    avgTempC: 20,
    rainChancePct: 15,
    summary: "Mild conditions expected across your travel dates.",
  };

  const tripId = input.tripId?.trim() || `trip_${randomUUID().slice(0, 8)}`;
  const dataSource =
    input.dataSource ??
    inferDataSource(feasibleFlights, feasibleStays, feasibleActivities);

  const draftWorkspace: TripWorkspaceState = {
    tripId,
    intent: input.intent,
    selectedDates: {
      start: primaryFlight.departureDate,
      end: primaryFlight.returnDate,
    },
    windowRationale: selection.windowRationale,
    weatherSummary,
    slots: {
      flight: {
        selected: primaryFlight,
        alternatives: hydratedFlightAlts,
        locked: false,
      },
      accommodation: {
        selected: primaryStay,
        alternatives: hydratedStayAlts,
        locked: false,
      },
      activities: {
        selected: hydratedActivities.primary,
        alternatives: hydratedActivities.alternatives,
        locked: false,
      },
    },
    pricing: {
      flightsTotal: 0,
      stayTotal: 0,
      activitiesTotal: 0,
      grandTotal: 0,
      currency: input.intent.budget.currency,
      withinHardMax: true,
      lastVerifiedAt: new Date().toISOString(),
    },
    dataSource,
  };

  const pricedWorkspace = recalculateWorkspacePricing(draftWorkspace);
  return TripWorkspaceStateSchema.parse(pricedWorkspace);
}
