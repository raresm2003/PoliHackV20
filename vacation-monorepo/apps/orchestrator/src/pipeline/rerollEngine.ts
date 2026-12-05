import type { RunAgentInput } from "@ag-ui/core";
import {
  BudgetPrioritySchema,
  SlotKeySchema,
  TradeoffArchetypeSchema,
  TripWorkspaceStateSchema,
  recalculateWorkspacePricing,
  roundCurrency,
  type ActivityAlternative,
  type ActivityOption,
  type FlightAlternative,
  type FlightOption,
  type SlotKey,
  type StayAlternative,
  type StayOption,
  type TradeoffArchetype,
  type TripWorkspaceState,
  type VacationIntent,
  type WeatherSummary,
} from "@vacation/contracts";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { AgUiEmitter } from "../agui/emitter.js";
import { generateStructured } from "../llm/client.js";
import { defaultSessionStore, type SessionStore } from "../store/sessions.js";
import {
  CuratorAlternativePickSchema,
  curateWorkspace,
  type CuratorAlternativePick,
} from "./curatorAgent.js";
import { filterAndScoreCandidates } from "./feasibilityEngine.js";
import {
  planIntentAndWindows,
  type TravelToolProvider,
} from "./intentPlanner.js";

const ARCHETYPES: readonly TradeoffArchetype[] = [
  "value",
  "comfort",
  "wildcard",
];
const MAX_ALTERNATIVES = 3;

export const TurnClassificationSchema = z.object({
  action: z.enum(["new_search", "partial_reroll", "answer_question"]),
  targetSlots: z.array(SlotKeySchema),
  intentPatch: z
    .object({
      locationNotes: z.string().optional(),
      stayNotes: z.string().optional(),
      activityTags: z.array(z.string()).optional(),
      activityFreeText: z.string().optional(),
      hardMax: z.number().nonnegative().optional(),
      targetBudget: z.number().nonnegative().optional(),
      priority: BudgetPrioritySchema.optional(),
      maxFlightHours: z.number().positive().optional(),
      preferWeekends: z.boolean().optional(),
    })
    .optional(),
  conversationalReply: z.string().trim().min(1),
});

export type TurnClassification = z.infer<typeof TurnClassificationSchema>;

const PartialCurationSchema = z.object({
  primaryFlightId: z.string().min(1).optional(),
  flightAlternatives: z
    .array(CuratorAlternativePickSchema)
    .max(MAX_ALTERNATIVES)
    .optional(),
  primaryStayId: z.string().min(1).optional(),
  stayAlternatives: z
    .array(CuratorAlternativePickSchema)
    .max(MAX_ALTERNATIVES)
    .optional(),
  primaryActivityIds: z.array(z.string().min(1)).min(1).max(4).optional(),
  activityAlternatives: z
    .array(
      z.object({
        id: z.string().min(1),
        tradeoffArchetype: TradeoffArchetypeSchema,
        tradeoffLabel: z.string().trim().min(1),
      })
    )
    .max(MAX_ALTERNATIVES)
    .optional(),
  summary: z.string().trim().min(1),
});

export interface HandleAgentTurnParams {
  input: RunAgentInput;
  tools: TravelToolProvider;
  emit: AgUiEmitter;
  sessions?: SessionStore;
}

function extractLatestUserMessage(input: RunAgentInput): string | undefined {
  const messages = input.messages ?? [];
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const msg = messages[i];
    if (!msg || msg.role !== "user") continue;
    if (typeof msg.content === "string") {
      const trimmed = msg.content.trim();
      if (trimmed) return trimmed;
    } else if (Array.isArray(msg.content)) {
      const text = msg.content
        .map((part) =>
          part &&
          typeof part === "object" &&
          "type" in part &&
          part.type === "text" &&
          "text" in part &&
          typeof part.text === "string"
            ? part.text
            : ""
        )
        .join(" ")
        .trim();
      if (text) return text;
    }
  }
  return undefined;
}

/** forwardedProps.command.type, e.g. "plan" or "refine" from the web client. */
function extractCommandType(input: RunAgentInput): string | undefined {
  const propsObj =
    input.forwardedProps && typeof input.forwardedProps === "object"
      ? (input.forwardedProps as Record<string, unknown>)
      : undefined;
  const command = propsObj?.command;
  if (command && typeof command === "object") {
    const type = (command as Record<string, unknown>).type;
    return typeof type === "string" ? type : undefined;
  }
  return undefined;
}

function loadExistingWorkspace(
  input: RunAgentInput,
  sessions: SessionStore
): TripWorkspaceState | undefined {
  const fromState = TripWorkspaceStateSchema.safeParse(input.state);
  if (fromState.success) {
    return fromState.data;
  }

  const stateObj =
    input.state && typeof input.state === "object"
      ? (input.state as Record<string, unknown>)
      : undefined;
  const propsObj =
    input.forwardedProps && typeof input.forwardedProps === "object"
      ? (input.forwardedProps as Record<string, unknown>)
      : undefined;

  const candidateTripIds = [
    typeof stateObj?.tripId === "string" ? stateObj.tripId : undefined,
    typeof propsObj?.tripId === "string" ? propsObj.tripId : undefined,
    input.threadId,
  ].filter((id): id is string => Boolean(id));

  for (const tripId of candidateTripIds) {
    const stored = sessions.get(tripId);
    if (stored) {
      const validated = TripWorkspaceStateSchema.safeParse(stored);
      if (validated.success) {
        return validated.data;
      }
    }
  }

  return undefined;
}

function extractFormIntent(input: RunAgentInput): Partial<VacationIntent> {
  const propsObj =
    input.forwardedProps && typeof input.forwardedProps === "object"
      ? (input.forwardedProps as Record<string, unknown>)
      : undefined;
  const stateObj =
    input.state && typeof input.state === "object"
      ? (input.state as Record<string, unknown>)
      : undefined;

  const candidate = propsObj?.formIntent ?? stateObj?.formIntent;
  if (candidate && typeof candidate === "object") {
    return candidate as Partial<VacationIntent>;
  }
  return {};
}

function dedupeById<T extends { id: string }>(items: T[]): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const item of items) {
    if (!seen.has(item.id)) {
      seen.add(item.id);
      out.push(item);
    }
  }
  return out;
}

function hydratePartialFlights(
  primaryId: string | undefined,
  picks: CuratorAlternativePick[],
  feasibleFlights: FlightOption[]
): { selected: FlightOption; alternatives: FlightAlternative[] } {
  const byId = new Map(feasibleFlights.map((f) => [f.id, f]));
  const selected = (primaryId ? byId.get(primaryId) : undefined) ?? feasibleFlights[0]!;
  const seen = new Set<string>([selected.id]);
  const alternatives: FlightAlternative[] = [];

  for (const pick of picks) {
    if (alternatives.length >= MAX_ALTERNATIVES) break;
    const candidate = byId.get(pick.id);
    if (!candidate || seen.has(candidate.id)) continue;
    seen.add(candidate.id);
    alternatives.push({
      ...candidate,
      tradeoffArchetype: pick.tradeoffArchetype,
      tradeoffLabel: pick.tradeoffLabel,
      priceDelta: 0,
    });
  }

  for (const candidate of feasibleFlights) {
    if (alternatives.length >= MAX_ALTERNATIVES) break;
    if (seen.has(candidate.id)) continue;
    seen.add(candidate.id);
    const archetype = ARCHETYPES[alternatives.length % ARCHETYPES.length] ?? "value";
    alternatives.push({
      ...candidate,
      tradeoffArchetype: archetype,
      tradeoffLabel:
        archetype === "value"
          ? "Lower fare option"
          : archetype === "comfort"
            ? "Comfort option"
            : "Alternative flight",
      priceDelta: 0,
    });
  }

  return { selected, alternatives: alternatives.slice(0, MAX_ALTERNATIVES) };
}

function hydratePartialStays(
  primaryId: string | undefined,
  picks: CuratorAlternativePick[],
  feasibleStays: StayOption[]
): { selected: StayOption; alternatives: StayAlternative[] } {
  const byId = new Map(feasibleStays.map((s) => [s.id, s]));
  const selected = (primaryId ? byId.get(primaryId) : undefined) ?? feasibleStays[0]!;
  const seen = new Set<string>([selected.id]);
  const alternatives: StayAlternative[] = [];

  for (const pick of picks) {
    if (alternatives.length >= MAX_ALTERNATIVES) break;
    const candidate = byId.get(pick.id);
    if (!candidate || seen.has(candidate.id)) continue;
    seen.add(candidate.id);
    alternatives.push({
      ...candidate,
      tradeoffArchetype: pick.tradeoffArchetype,
      tradeoffLabel: pick.tradeoffLabel,
      priceDelta: 0,
    });
  }

  const remaining = feasibleStays.filter((s) => !seen.has(s.id));
  const usedArchetypes = new Set(alternatives.map((a) => a.tradeoffArchetype));
  const missingArchetypes = ARCHETYPES.filter((a) => !usedArchetypes.has(a));

  for (const archetype of missingArchetypes) {
    if (alternatives.length >= MAX_ALTERNATIVES) break;
    const pool = remaining.filter((s) => !seen.has(s.id));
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
        pool.find((s) => s.neighborhood !== selected.neighborhood) ?? pool[0]!;
      label = `${chosen.neighborhood} neighborhood`;
    }

    seen.add(chosen.id);
    alternatives.push({
      ...chosen,
      tradeoffArchetype: archetype,
      tradeoffLabel: label,
      priceDelta: 0,
    });
  }

  for (const candidate of remaining) {
    if (alternatives.length >= MAX_ALTERNATIVES) break;
    if (seen.has(candidate.id)) continue;
    seen.add(candidate.id);
    alternatives.push({
      ...candidate,
      tradeoffArchetype: ARCHETYPES[alternatives.length % ARCHETYPES.length] ?? "value",
      tradeoffLabel: "Alternative stay",
      priceDelta: 0,
    });
  }

  return { selected, alternatives: alternatives.slice(0, MAX_ALTERNATIVES) };
}

function hydratePartialActivities(
  primaryIds: string[] | undefined,
  picks: CuratorAlternativePick[],
  feasibleActivities: ActivityOption[]
): { selected: ActivityOption; alternatives: ActivityAlternative[] } {
  const byId = new Map(feasibleActivities.map((a) => [a.id, a]));
  const pickedPrimary: ActivityOption[] = [];
  const seenPrimary = new Set<string>();

  for (const id of primaryIds ?? []) {
    const candidate = byId.get(id);
    if (!candidate || seenPrimary.has(candidate.id)) continue;
    seenPrimary.add(candidate.id);
    pickedPrimary.push(candidate);
  }

  if (pickedPrimary.length === 0 && feasibleActivities[0]) {
    seenPrimary.add(feasibleActivities[0].id);
    pickedPrimary.push(feasibleActivities[0]);
  }

  const first = pickedPrimary[0]!;
  const selected: ActivityOption =
    pickedPrimary.length === 1
      ? first
      : {
          id: `bundle_${pickedPrimary.map((a) => a.id).join("_")}`,
          provider: pickedPrimary.every((a) => a.provider === "geoapify")
            ? "geoapify"
            : first.provider,
          name: pickedPrimary.map((a) => a.name).join(" + "),
          category: "curated-bundle",
          neighborhood: [...new Set(pickedPrimary.map((a) => a.neighborhood))].join(", "),
          durationHours: roundCurrency(
            pickedPrimary.reduce((s, a) => s + a.durationHours, 0)
          ),
          estimatedPrice: roundCurrency(
            pickedPrimary.reduce((s, a) => s + a.estimatedPrice, 0)
          ),
          currency: first.currency,
          weatherFriendly: pickedPrimary.every((a) => a.weatherFriendly === "indoor")
            ? "indoor"
            : pickedPrimary.every((a) => a.weatherFriendly === "outdoor")
              ? "outdoor"
              : "both",
          description: `${pickedPrimary.length} curated experiences.`,
        };

  const seenAlt = new Set<string>(seenPrimary);
  const alternatives: ActivityAlternative[] = [];

  for (const pick of picks) {
    if (alternatives.length >= MAX_ALTERNATIVES) break;
    const candidate = byId.get(pick.id);
    if (!candidate || seenAlt.has(candidate.id)) continue;
    seenAlt.add(candidate.id);
    alternatives.push({
      ...candidate,
      tradeoffArchetype: pick.tradeoffArchetype,
      tradeoffLabel: pick.tradeoffLabel,
      priceDelta: 0,
    });
  }

  for (const candidate of feasibleActivities) {
    if (alternatives.length >= MAX_ALTERNATIVES) break;
    if (seenAlt.has(candidate.id)) continue;
    seenAlt.add(candidate.id);
    const archetype = ARCHETYPES[alternatives.length % ARCHETYPES.length] ?? "value";
    alternatives.push({
      ...candidate,
      tradeoffArchetype: archetype,
      tradeoffLabel: "Alternative activity",
      priceDelta: 0,
    });
  }

  return { selected, alternatives: alternatives.slice(0, MAX_ALTERNATIVES) };
}

async function runFullPipeline(params: {
  tripId: string;
  formIntent: Partial<VacationIntent>;
  userMessage?: string;
  tools: TravelToolProvider;
  emit: AgUiEmitter;
  sessions: SessionStore;
}): Promise<TripWorkspaceState> {
  const { tripId, formIntent, userMessage, tools, emit, sessions } = params;

  // Stage 1: be-1 (Intent & Windows)
  emit.stepStarted("intent_planning");
  const plan = await planIntentAndWindows({
    formIntent,
    userMessage,
    tools,
  });
  emit.stepFinished("intent_planning");

  // Stage 2: Parallel tool fan-out
  emit.stepStarted("tool_search");
  if (!tools.searchFlights || !tools.searchStays || !tools.searchActivities) {
    throw new Error(
      "TravelToolProvider must implement searchFlights, searchStays, and searchActivities for full search"
    );
  }

  const primarySlice = plan.slices[0];
  if (!primarySlice) {
    throw new Error("Intent planner returned no valid date slices");
  }

  const originIata = plan.intent.location.originIata ?? "OTP";
  const currency = plan.intent.budget.currency;

  const [settledSlices, activities] = await Promise.all([
    Promise.allSettled(
      plan.slices.map(async (slice) => {
        const [sliceFlights, sliceStays] = await Promise.all([
          tools.searchFlights!({
            originIata,
            destinationIata: slice.destination.iataCode,
            departureDate: slice.startDate,
            returnDate: slice.endDate,
            adults: plan.intent.party.adults,
            currency,
            maxFlightHours: plan.intent.location.maxFlightHours,
          }),
          tools.searchStays!({
            destination: slice.destination.city,
            destinationIata: slice.destination.iataCode,
            checkIn: slice.startDate,
            checkOut: slice.endDate,
            adults: plan.intent.party.adults,
            currency,
            notes: plan.intent.party.notes,
          }),
        ]);
        return { sliceFlights, sliceStays };
      })
    ),
    tools.searchActivities!({
      destination: primarySlice.destination.city,
      destinationIata: primarySlice.destination.iataCode,
      lat: primarySlice.destination.lat,
      lng: primarySlice.destination.lng,
      tags: plan.intent.activities?.tags,
      freeText: plan.intent.activities?.freeText,
      currency,
    }),
  ]);

  // A transient provider failure on one date slice should not sink the whole
  // run; drop that slice and continue as long as at least one succeeded.
  const sliceResults = settledSlices.flatMap((result, idx) => {
    if (result.status === "fulfilled") return [result.value];
    const slice = plan.slices[idx];
    console.warn(
      `[orchestrator] dropping slice ${slice?.destination.iataCode} ${slice?.startDate}..${slice?.endDate}: ${
        result.reason instanceof Error ? result.reason.message : String(result.reason)
      }`
    );
    return [];
  });
  if (sliceResults.length === 0) {
    const firstFailure = settledSlices.find(
      (r): r is PromiseRejectedResult => r.status === "rejected"
    );
    throw firstFailure?.reason instanceof Error
      ? firstFailure.reason
      : new Error("All date slices failed during tool search");
  }

  const flights = dedupeById(sliceResults.flatMap((r) => r.sliceFlights));
  const stays = dedupeById(sliceResults.flatMap((r) => r.sliceStays));
  const uniqueActivities = dedupeById(activities);

  const weatherSummary: WeatherSummary = {
    avgTempC: primarySlice.avgTempC,
    rainChancePct: primarySlice.rainChancePct,
    summary: `Expected ${primarySlice.avgTempC}°C average with a ${primarySlice.rainChancePct}% chance of rain.`,
  };
  emit.stepFinished("tool_search");

  // Stage 3: be-2 (Feasibility Engine)
  emit.stepStarted("feasibility_filtering");
  const feasibility = filterAndScoreCandidates({
    intent: plan.intent,
    flights,
    stays,
    activities: uniqueActivities,
  });
  emit.stepFinished("feasibility_filtering");

  // Stage 4: be-3 (Curator Agent)
  emit.stepStarted("curation");
  const workspace = await curateWorkspace({
    tripId,
    intent: plan.intent,
    feasibility,
    weatherSummary,
    windowContext: plan.windowRationale,
  });
  sessions.set(workspace);
  emit.stepFinished("curation");

  emit.stateSnapshot(workspace);
  emit.textMessage(
    `msg_${randomUUID().slice(0, 8)}`,
    `Planned your trip for ${workspace.selectedDates.start} to ${workspace.selectedDates.end} (${workspace.pricing.currency} ${workspace.pricing.grandTotal} total). ${workspace.windowRationale}`
  );

  return workspace;
}

/**
 * Orchestrates one AG-UI agent turn: either runs the full pipeline for a new
 * trip or classifies and executes a partial reroll / Q&A / new search on an
 * existing TripWorkspaceState while honoring locked slots.
 */
export async function handleAgentTurn(
  params: HandleAgentTurnParams
): Promise<void> {
  const { input, tools, emit } = params;
  const sessions = params.sessions ?? defaultSessionStore;
  const threadId = input.threadId || "thread_default";
  const runId = input.runId || `run_${randomUUID().slice(0, 8)}`;
  // A "plan" command (the web Intent Bar's "Find Best Trip") always starts a
  // fresh search from formIntent alone: it must not reuse the thread's
  // workspace or pick up an earlier chat message as a refinement.
  const isPlanCommand = extractCommandType(input) === "plan";
  const userMessage = isPlanCommand
    ? undefined
    : extractLatestUserMessage(input);

  emit.runStarted(threadId, runId);

  const existingWorkspace = isPlanCommand
    ? undefined
    : loadExistingWorkspace(input, sessions);

  if (!existingWorkspace) {
    const formIntent = extractFormIntent(input);
    const stateObj =
      input.state && typeof input.state === "object"
        ? (input.state as Record<string, unknown>)
        : undefined;
    const tripId =
      (typeof stateObj?.tripId === "string" && stateObj.tripId) ||
      threadId ||
      `trip_${randomUUID().slice(0, 8)}`;

    await runFullPipeline({
      tripId,
      formIntent,
      userMessage,
      tools,
      emit,
      sessions,
    });
    emit.runFinished(threadId, runId);
    return;
  }

  // Existing trip: classify user intent
  const classification = await generateStructured({
    schema: TurnClassificationSchema,
    instructions: [
      "You are routing a follow-up user message for an existing vacation workspace.",
      "Classify the user message into:",
      "- 'partial_reroll': user wants to change or refine specific slots (e.g. 'quieter stays with a kitchen', 'cheaper flights', 'indoor activities') while keeping the trip destination/dates.",
      "- 'new_search': user wants a completely different destination or completely different travel dates.",
      "- 'answer_question': user is asking a question about the current itinerary, pricing, weather, or options.",
      "For 'partial_reroll', list only the relevant slots in targetSlots ('flight', 'accommodation', 'activities') and populate intentPatch with requested constraints.",
      "For 'answer_question', write a clear, accurate conversationalReply grounded strictly in the provided workspace state.",
    ].join("\n"),
    prompt: JSON.stringify(
      {
        userMessage: userMessage ?? "",
        currentWorkspace: {
          selectedDates: existingWorkspace.selectedDates,
          intent: existingWorkspace.intent,
          weatherSummary: existingWorkspace.weatherSummary,
          pricing: existingWorkspace.pricing,
          slots: {
            flight: {
              locked: existingWorkspace.slots.flight.locked,
              selected: existingWorkspace.slots.flight.selected,
            },
            accommodation: {
              locked: existingWorkspace.slots.accommodation.locked,
              selected: existingWorkspace.slots.accommodation.selected,
            },
            activities: {
              locked: existingWorkspace.slots.activities.locked,
              selected: existingWorkspace.slots.activities.selected,
            },
          },
        },
      },
      null,
      2
    ),
  });

  if (classification.action === "answer_question") {
    emit.textMessage(
      `msg_${randomUUID().slice(0, 8)}`,
      classification.conversationalReply
    );
    emit.runFinished(threadId, runId);
    return;
  }

  if (classification.action === "new_search") {
    const patch = classification.intentPatch;
    const patchedFormIntent: Partial<VacationIntent> = {
      ...existingWorkspace.intent,
      location: {
        ...existingWorkspace.intent.location,
        ...(patch?.maxFlightHours !== undefined
          ? { maxFlightHours: patch.maxFlightHours }
          : {}),
        ...(patch?.locationNotes
          ? { queries: [patch.locationNotes] }
          : {}),
      },
      period: {
        ...existingWorkspace.intent.period,
        ...(patch?.preferWeekends !== undefined
          ? { preferWeekends: patch.preferWeekends }
          : {}),
      },
      budget: {
        ...existingWorkspace.intent.budget,
        ...(patch?.hardMax !== undefined ? { hardMax: patch.hardMax } : {}),
        ...(patch?.targetBudget !== undefined
          ? { target: patch.targetBudget }
          : {}),
        ...(patch?.priority !== undefined ? { priority: patch.priority } : {}),
      },
      activities: {
        ...existingWorkspace.intent.activities,
        ...(patch?.activityTags !== undefined
          ? { tags: patch.activityTags }
          : {}),
        ...(patch?.activityFreeText !== undefined
          ? { freeText: patch.activityFreeText }
          : {}),
      },
    };

    await runFullPipeline({
      tripId: existingWorkspace.tripId,
      formIntent: patchedFormIntent,
      userMessage,
      tools,
      emit,
      sessions,
    });
    emit.runFinished(threadId, runId);
    return;
  }

  // partial_reroll
  const requestedSlots: SlotKey[] =
    classification.targetSlots.length > 0
      ? [...new Set(classification.targetSlots)]
      : ["flight", "accommodation", "activities"];

  const unlockedSlots = requestedSlots.filter(
    (slot) => !existingWorkspace.slots[slot].locked
  );

  if (unlockedSlots.length === 0) {
    const lockedNames = requestedSlots.join(", ");
    emit.textMessage(
      `msg_${randomUUID().slice(0, 8)}`,
      `Your ${lockedNames} ${requestedSlots.length === 1 ? "slot is" : "slots are"} currently locked, so I kept your existing picks unchanged. Unlock ${requestedSlots.length === 1 ? "it" : "them"} if you'd like me to search for new options.`
    );
    emit.runFinished(threadId, runId);
    return;
  }

  const cloned = structuredClone(existingWorkspace);
  const patch = classification.intentPatch;

  if (patch?.hardMax !== undefined) {
    cloned.intent.budget.hardMax = patch.hardMax;
  }
  if (patch?.targetBudget !== undefined) {
    cloned.intent.budget.target = patch.targetBudget;
  }
  if (patch?.priority !== undefined) {
    cloned.intent.budget.priority = patch.priority;
  }
  if (patch?.maxFlightHours !== undefined) {
    cloned.intent.location.maxFlightHours = patch.maxFlightHours;
  }
  if (patch?.activityTags !== undefined) {
    cloned.intent.activities.tags = patch.activityTags;
  }
  if (patch?.activityFreeText !== undefined) {
    cloned.intent.activities.freeText = patch.activityFreeText;
  }

  const rerollFlight = unlockedSlots.includes("flight");
  const rerollStay = unlockedSlots.includes("accommodation");
  const rerollActivities = unlockedSlots.includes("activities");

  // Compute remaining budget after all frozen/locked slots
  const frozenCost =
    (rerollFlight ? 0 : cloned.slots.flight.selected.totalPrice) +
    (rerollStay ? 0 : cloned.slots.accommodation.selected.totalPrice) +
    (rerollActivities ? 0 : cloned.slots.activities.selected.estimatedPrice);

  const remainingHardMax =
    cloned.intent.budget.hardMax !== undefined
      ? Math.max(0, roundCurrency(cloned.intent.budget.hardMax - frozenCost))
      : undefined;

  const remainingTarget =
    cloned.intent.budget.target !== undefined
      ? Math.max(0, roundCurrency(cloned.intent.budget.target - frozenCost))
      : undefined;

  const destination =
    cloned.intent.location.queries?.[0] ??
    cloned.slots.flight.selected.destinationIata;
  const originIata = cloned.slots.flight.selected.originIata;
  const destinationIata = cloned.slots.flight.selected.destinationIata;
  const currency = cloned.intent.budget.currency;
  const coords = cloned.slots.activities.selected.coordinates ??
    cloned.slots.activities.alternatives.find((a) => a.coordinates)
      ?.coordinates ?? { lat: 0, lng: 0 };

  // Re-query ONLY unlocked slots
  emit.stepStarted("tool_search");
  const [freshFlights, freshStays, freshActivities] = await Promise.all([
    rerollFlight
      ? (() => {
          if (!tools.searchFlights) {
            throw new Error("TravelToolProvider.searchFlights is required");
          }
          return tools.searchFlights({
            originIata,
            destinationIata,
            departureDate: cloned.selectedDates.start,
            returnDate: cloned.selectedDates.end,
            adults: cloned.intent.party.adults,
            currency,
            maxFlightHours: cloned.intent.location.maxFlightHours,
          });
        })()
      : Promise.resolve<FlightOption[]>([]),
    rerollStay
      ? (() => {
          if (!tools.searchStays) {
            throw new Error("TravelToolProvider.searchStays is required");
          }
          return tools.searchStays({
            destination,
            destinationIata,
            checkIn: cloned.selectedDates.start,
            checkOut: cloned.selectedDates.end,
            adults: cloned.intent.party.adults,
            currency,
            // Keep the traveller's standing requirements (e.g. "kitchen")
            // alongside whatever this follow-up asks for.
            notes: [cloned.intent.party.notes, patch?.stayNotes ?? userMessage]
              .filter(Boolean)
              .join("\n"),
          });
        })()
      : Promise.resolve<StayOption[]>([]),
    rerollActivities
      ? (() => {
          if (!tools.searchActivities) {
            throw new Error("TravelToolProvider.searchActivities is required");
          }
          return tools.searchActivities({
            destination,
            destinationIata,
            lat: coords.lat,
            lng: coords.lng,
            tags: cloned.intent.activities?.tags,
            freeText: patch?.activityFreeText ?? userMessage,
            currency,
          });
        })()
      : Promise.resolve<ActivityOption[]>([]),
  ]);
  emit.stepFinished("tool_search");

  // Feasibility filtering against remaining budget
  emit.stepStarted("feasibility_filtering");
  const scopedIntent: VacationIntent = {
    ...cloned.intent,
    budget: {
      ...cloned.intent.budget,
      ...(remainingHardMax !== undefined ? { hardMax: remainingHardMax } : {}),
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

  const flightInputForFeasibility: FlightOption[] = rerollFlight
    ? dedupeById(freshFlights)
    : [
        {
          ...cloned.slots.flight.selected,
          departureDate: cloned.selectedDates.start,
          returnDate: cloned.selectedDates.end,
          totalPrice: 0,
        },
      ];

  const stayInputForFeasibility: StayOption[] = rerollStay
    ? dedupeById(freshStays)
    : [
        {
          ...cloned.slots.accommodation.selected,
          checkIn: cloned.selectedDates.start,
          checkOut: cloned.selectedDates.end,
          totalPrice: 0,
        },
      ];

  const feasibility = filterAndScoreCandidates({
    intent: scopedIntent,
    flights: flightInputForFeasibility,
    stays: stayInputForFeasibility,
    activities: rerollActivities ? dedupeById(freshActivities) : [],
  });
  emit.stepFinished("feasibility_filtering");

  // Partial curation for ONLY unlocked slots
  emit.stepStarted("curation");
  const partialSelection = await generateStructured({
    schema: PartialCurationSchema,
    instructions: [
      "You are performing a partial curation on ONLY the unlocked requested slots.",
      "Select verified IDs ONLY from the provided candidate lists for the unlocked slots.",
      "Provide up to 3 distinct alternatives (value, comfort, wildcard) per unlocked slot with short tradeoffLabels (<36 chars).",
      "Write a concise summary (1-2 sentences) describing what was updated.",
    ].join("\n"),
    prompt: JSON.stringify(
      {
        userMessage: userMessage ?? "",
        unlockedSlots,
        remainingBudget: remainingHardMax,
        ...(rerollFlight
          ? {
              feasibleFlights: feasibility.feasibleFlights.map((f) => ({
                id: f.id,
                airline: f.airlineName,
                stops: f.stops,
                durationMinutes: f.durationMinutes,
                totalPrice: f.totalPrice,
                currency: f.currency,
              })),
            }
          : {}),
        ...(rerollStay
          ? {
              feasibleStays: feasibility.feasibleStays.map((s) => ({
                id: s.id,
                name: s.name,
                neighborhood: s.neighborhood,
                rating: s.rating,
                totalPrice: s.totalPrice,
                currency: s.currency,
                amenities: s.amenities.slice(0, 5),
              })),
            }
          : {}),
        ...(rerollActivities
          ? {
              feasibleActivities: feasibility.feasibleActivities.map((a) => ({
                id: a.id,
                name: a.name,
                category: a.category,
                estimatedPrice: a.estimatedPrice,
                weatherFriendly: a.weatherFriendly,
              })),
            }
          : {}),
      },
      null,
      2
    ),
  });

  if (rerollFlight && feasibility.feasibleFlights.length > 0) {
    const hydratedFlight = hydratePartialFlights(
      partialSelection.primaryFlightId,
      partialSelection.flightAlternatives ?? [],
      feasibility.feasibleFlights
    );
    cloned.slots.flight = {
      selected: hydratedFlight.selected,
      alternatives: hydratedFlight.alternatives,
      locked: false,
    };
  }

  if (rerollStay && feasibility.feasibleStays.length > 0) {
    const hydratedStay = hydratePartialStays(
      partialSelection.primaryStayId,
      partialSelection.stayAlternatives ?? [],
      feasibility.feasibleStays
    );
    cloned.slots.accommodation = {
      selected: hydratedStay.selected,
      alternatives: hydratedStay.alternatives,
      locked: false,
    };
  }

  if (rerollActivities && feasibility.feasibleActivities.length > 0) {
    const hydratedActivities = hydratePartialActivities(
      partialSelection.primaryActivityIds,
      partialSelection.activityAlternatives ?? [],
      feasibility.feasibleActivities
    );
    cloned.slots.activities = {
      selected: hydratedActivities.selected,
      alternatives: hydratedActivities.alternatives,
      locked: false,
    };
  }

  cloned.pricing.lastVerifiedAt = new Date().toISOString();
  const updatedWorkspace = TripWorkspaceStateSchema.parse(
    recalculateWorkspacePricing(cloned)
  );
  sessions.set(updatedWorkspace);
  emit.stepFinished("curation");

  emit.stateSnapshot(updatedWorkspace);
  emit.textMessage(
    `msg_${randomUUID().slice(0, 8)}`,
    partialSelection.summary
  );
  emit.runFinished(threadId, runId);
}
