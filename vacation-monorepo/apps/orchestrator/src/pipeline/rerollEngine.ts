import type { RunAgentInput } from "@ag-ui/core";
import {
  BudgetPrioritySchema,
  GROUND_TRANSFER_THRESHOLD_KM,
  MAX_ACTIVITIES,
  SlotKeySchema,
  TripWorkspaceStateSchema,
  recalculateWorkspacePricing,
  keepLockedActivities,
  roundCurrency,
  type ActivityOption,
  type FlightAlternative,
  type FlightOption,
  type GroundTransfer,
  type SlotKey,
  type StayAlternative,
  type StayOption,
  type TradeoffArchetype,
  type TripWorkspaceState,
  type VacationIntent,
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
  type CandidateDestination,
  type TravelToolProvider,
} from "./intentPlanner.js";
import { fetchTripWeather } from "./weatherPolicy.js";

/** Great-circle distance in km. */
function haversineKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const rad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

/**
 * Flags a long last leg when the destination's nearest airport is in another
 * city (Alba Iulia -> Sibiu): the traveller needs a train, bus or car.
 */
export function groundTransferFor(destination: CandidateDestination): GroundTransfer | undefined {
  const { airportLat, airportLng } = destination;
  if (airportLat === undefined || airportLng === undefined) return undefined;
  const distanceKm = Math.round(
    haversineKm({ lat: destination.lat, lng: destination.lng }, { lat: airportLat, lng: airportLng })
  );
  if (distanceKm < GROUND_TRANSFER_THRESHOLD_KM) return undefined;
  return {
    airportIata: destination.iataCode,
    airportCity: destination.airportCity ?? destination.iataCode,
    destinationCity: destination.city,
    distanceKm,
  };
}

function groundTransferLine(transfer: GroundTransfer): string {
  return `Heads up: ${transfer.destinationCity} has no airport of its own. You'll fly into ${transfer.airportCity} (${transfer.airportIata}), about ${transfer.distanceKm} km away, then need a train, bus or rental car for the last leg.`;
}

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
});

// ---------------------------------------------------------------------------
// Plain-language helpers for the copilot's replies. Replies are built from
// the actual workspace diff, never from what an LLM says it did.
// ---------------------------------------------------------------------------

const SLOT_ORDER: readonly SlotKey[] = ["flight", "accommodation", "activities"];

const SLOT_NOUN: Record<SlotKey, string> = {
  flight: "flight",
  accommodation: "stay",
  activities: "activities",
};

function isPlural(slot: SlotKey): boolean {
  return slot === "activities";
}

export function formatMoney(value: number, currency: string): string {
  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency,
      maximumFractionDigits: 0,
    }).format(value);
  } catch {
    return `${currency} ${Math.round(value)}`;
  }
}

function formatDelta(delta: number, currency: string): string {
  const rounded = Math.round(delta);
  if (rounded === 0) return "same price";
  const sign = rounded > 0 ? "+" : "−";
  return `${sign}${formatMoney(Math.abs(rounded), currency)}`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "May 11–15", or "May 30 – Jun 2" across months. */
export function formatDateRange(start: string, end: string): string {
  const [, sm, sd] = start.split("-").map(Number);
  const [, em, ed] = end.split("-").map(Number);
  const sMonth = MONTHS[(sm ?? 1) - 1];
  const eMonth = MONTHS[(em ?? 1) - 1];
  return sm === em
    ? `${sMonth} ${sd}–${ed}`
    : `${sMonth} ${sd} – ${eMonth} ${ed}`;
}

/** The trip-total line, with a warning when it breaks the hard budget. */
function totalLine(
  workspace: TripWorkspaceState,
  before?: TripWorkspaceState
): string {
  const { grandTotal, currency, withinHardMax } = workspace.pricing;
  const change =
    before !== undefined
      ? ` (${formatDelta(grandTotal - before.pricing.grandTotal, currency)})`
      : "";
  const hardMax = workspace.intent.budget.hardMax;
  const over =
    !withinHardMax && hardMax !== undefined
      ? ` That's over your ${formatMoney(hardMax, currency)} limit.`
      : "";
  return `Trip total: ${formatMoney(grandTotal, currency)}${change}.${over}`;
}

function describeSelection(
  workspace: TripWorkspaceState,
  slot: SlotKey,
  before: TripWorkspaceState
): string {
  const currency = workspace.pricing.currency;
  if (slot === "flight") {
    const f = workspace.slots.flight.selected;
    const delta = f.totalPrice - before.slots.flight.selected.totalPrice;
    const stops = f.stops === 0 ? "direct" : `${f.stops} stop${f.stops === 1 ? "" : "s"}`;
    return `New flight: ${f.airlineName}, ${stops}, ${formatMoney(f.totalPrice, currency)} (${formatDelta(delta, currency)}).`;
  }
  if (slot === "accommodation") {
    const s = workspace.slots.accommodation.selected;
    const delta = s.totalPrice - before.slots.accommodation.selected.totalPrice;
    const rating = s.rating > 0 ? `, rated ${s.rating.toFixed(1)}/10` : "";
    return `New stay: ${s.name} in ${s.neighborhood}${rating}, ${formatMoney(s.totalPrice, currency)} total (${formatDelta(delta, currency)}).`;
  }
  const previous = activityNames(before);
  const fresh = workspace.slots.activities.items.filter(
    (item) => !previous.has(nameKey(item))
  );
  const lead = fresh.slice(0, 3).map((item) => item.name);
  const leadText =
    lead.length > 1 ? `${lead.slice(0, -1).join(", ")} and ${lead.at(-1)}` : lead[0];
  const { activitiesTotal } = workspace.pricing;
  const delta = activitiesTotal - before.pricing.activitiesTotal;
  return `New activities: ${fresh.length} new ${fresh.length === 1 ? "pick" : "picks"} in your list, led by ${leadText}. Activities total ${formatMoney(activitiesTotal, currency)} (${formatDelta(delta, currency)}).`;
}

function selectedName(workspace: TripWorkspaceState, slot: SlotKey): string {
  if (slot === "flight") return `your ${workspace.slots.flight.selected.airlineName} flight`;
  if (slot === "activities") return "your current list";
  return workspace.slots.accommodation.selected.name;
}

function slotChanged(
  before: TripWorkspaceState,
  after: TripWorkspaceState,
  slot: SlotKey
): boolean {
  if (slot === "activities") {
    const previous = activityNames(before);
    return after.slots.activities.items.some((item) => !previous.has(nameKey(item)));
  }
  return after.slots[slot].selected.id !== before.slots[slot].selected.id;
}

/**
 * The reply after a partial re-roll: what actually changed, what could not,
 * and what was kept because it is locked.
 */
export function describeReroll(params: {
  before: TripWorkspaceState;
  after: TripWorkspaceState;
  requested: SlotKey[];
  skippedLocked: SlotKey[];
}): string {
  const { before, after, requested, skippedLocked } = params;
  const lines: string[] = [];

  for (const slot of SLOT_ORDER) {
    if (!requested.includes(slot)) continue;
    const changed = slotChanged(before, after, slot);
    lines.push(
      changed
        ? describeSelection(after, slot, before)
        : `I couldn't find ${slot === "activities" ? "other activities" : `another ${SLOT_NOUN[slot]}`} for these dates and budget, so I kept ${selectedName(before, slot)}.`
    );
  }

  for (const slot of SLOT_ORDER) {
    if (!skippedLocked.includes(slot)) continue;
    lines.push(
      `Kept your ${SLOT_NOUN[slot]} as ${isPlural(slot) ? "they are" : "it is"}: ${isPlural(slot) ? "they're" : "it's"} locked.`
    );
  }

  lines.push(totalLine(after, before));
  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// Deterministic slot detection: backs up the LLM router so "new
// accommodations" or "other experiences" always reach the right slot.
// ---------------------------------------------------------------------------

const SLOT_PATTERNS: Record<SlotKey, RegExp> = {
  flight: /\b(flights?|fly|flying|airlines?|planes?|layovers?)\b/i,
  accommodation:
    /\b(stays?|hotels?|accommodations?|accomodations?|lodging|apartments?|airbnbs?|rooms?|hostels?|guesthouses?|places? to stay|somewhere to stay|where (?:we|i) sleep)\b/i,
  activities:
    /\b(activit(?:y|ies)|experiences?|things to do|tours?|excursions?|sightseeing|attractions?|museums?)\b/i,
};

/** "keep the flight", "don't touch the hotel": slots the user wants left alone. */
const KEEP_CLAUSE_RE =
  /\b(?:keep(?:ing)?|leave|don'?t (?:change|touch)|do not (?:change|touch)|without changing)\b[^,.;!?]*?(?=,|\.|;|!|\?|\bbut\b|\band\b|\bthen\b|$)/gi;

/** Imperative change requests ("give me", "different", "swap"). */
const CHANGE_RE =
  /\b(new|different|another|change|swap|replace|switch|cheaper|instead|re-?roll|find|give me|show me|get me|suggest)\b/i;

/** Slots the message asks to change, ignoring slots it says to keep. */
export function detectRequestedSlots(message: string): SlotKey[] {
  const text = message.replace(KEEP_CLAUSE_RE, " ");
  return SLOT_ORDER.filter((slot) => SLOT_PATTERNS[slot].test(text));
}

/** Combines the LLM's target slots with the slots the message names. */
function resolveTargetSlots(
  llmTargets: SlotKey[],
  mentioned: SlotKey[]
): SlotKey[] {
  const llm = [...new Set(llmTargets)];
  if (mentioned.length > 0) {
    const both = mentioned.filter((slot) => llm.includes(slot));
    return both.length > 0 ? both : mentioned;
  }
  return llm.length > 0 ? llm : [...SLOT_ORDER];
}

// Identity keys: provider IDs are not stable across searches (Duffel issues a
// new offer ID every time), so "is this the same option?" compares what the
// traveller would recognise instead.

function flightKey(f: FlightOption): string {
  return `${f.airlineCode}|${f.outboundDepartureTime}|${f.returnDepartureTime}`.toLowerCase();
}

function nameKey(option: { name: string }): string {
  return option.name.trim().toLowerCase();
}

/** Name keys of the activities currently in the list. */
function activityNames(workspace: TripWorkspaceState): Set<string> {
  return new Set(workspace.slots.activities.items.map(nameKey));
}

function activitiesCost(workspace: TripWorkspaceState): number {
  return workspace.slots.activities.items.reduce((sum, item) => sum + item.estimatedPrice, 0);
}

/** Stable reorder: options the user has not seen yet come first. */
function unseenFirst<T>(items: T[], seen: Set<string>, key: (item: T) => string): T[] {
  return [
    ...items.filter((item) => !seen.has(key(item))),
    ...items.filter((item) => seen.has(key(item))),
  ];
}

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

/**
 * Why a search produced no bookable trip, in words a traveller can act on,
 * instead of the curator's internal "no aligned pair" failure.
 */
function noTripFoundMessage(params: {
  originIata: string;
  destination: string;
  flightsFound: number;
  staysFound: number;
  maxFlightHours?: number;
}): string {
  const { originIata, destination, flightsFound, staysFound, maxFlightHours } = params;
  if (flightsFound === 0) {
    return `We couldn't find any flights from ${originIata} to ${destination} for those dates. Try different dates, another departure city, or a different destination.`;
  }
  if (staysFound === 0) {
    return `We found flights to ${destination}, but no available places to stay for those dates. Try different dates or a different destination.`;
  }
  if (maxFlightHours !== undefined) {
    return `None of the flights to ${destination} fit your ${maxFlightHours}h maximum flight time with an available stay. Try allowing longer flights or a closer destination.`;
  }
  return `We couldn't match a flight with a place to stay in ${destination} on the same dates. Try different dates or a different destination.`;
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
            checkIn: slice.startDate,
            checkOut: slice.endDate,
            adults: plan.intent.party.adults,
            currency,
            notes: plan.intent.party.notes,
            priority: plan.intent.budget.priority,
          }),
        ]);
        return { sliceFlights, sliceStays };
      })
    ),
    tools.searchActivities!({
      destination: primarySlice.destination.city,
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

  if (feasibility.alignedPairs.length === 0) {
    throw new Error(
      noTripFoundMessage({
        originIata,
        destination: primarySlice.destination.city,
        flightsFound: flights.length,
        staysFound: stays.length,
        maxFlightHours: plan.intent.location.maxFlightHours,
      })
    );
  }

  // Stage 4: be-3 (Curator Agent)
  emit.stepStarted("curation");
  const curated = await curateWorkspace({
    tripId,
    intent: plan.intent,
    feasibility,
    windowContext: plan.windowRationale,
  });

  // Weather only for trips starting within the forecast horizon (2 weeks);
  // further out it would be a guess, so the workspace carries none.
  const destinationIata = curated.slots.flight.selected.destinationIata;
  const destination =
    plan.slices.find((slice) => slice.destination.iataCode === destinationIata)
      ?.destination ?? primarySlice.destination;
  const weatherSummary = await fetchTripWeather({
    getWeather: tools.getWeather?.bind(tools),
    coordinates: { lat: destination.lat, lng: destination.lng },
    startDate: curated.selectedDates.start,
    endDate: curated.selectedDates.end,
  });
  // Remember the resolved city: later rerolls/resyncs search by it, since the
  // user's location query may not be a city ("somewhere warm").
  const groundTransfer = groundTransferFor(destination);
  const workspace = TripWorkspaceStateSchema.parse({
    ...curated,
    destinationCity: destination.city,
    ...(weatherSummary ? { weatherSummary } : {}),
    ...(groundTransfer ? { groundTransfer } : {}),
  });
  sessions.set(workspace);
  emit.stepFinished("curation");

  emit.stateSnapshot(workspace);
  emit.textMessage(
    `msg_${randomUUID().slice(0, 8)}`,
    [
      `Your trip is ready: ${formatDateRange(workspace.selectedDates.start, workspace.selectedDates.end)}, staying at ${workspace.slots.accommodation.selected.name}.`,
      ...(groundTransfer ? [groundTransferLine(groundTransfer)] : []),
      totalLine(workspace),
      "Ask me for a different stay, flight or activities.",
    ].join("\n")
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
      "You route a follow-up message about an existing vacation plan.",
      "The plan has three slots: 'flight', 'accommodation' (the stay / hotel) and 'activities' (experiences, things to do).",
      "Classify the message as:",
      "- 'partial_reroll': the user wants a different or better pick for one or more slots at the same destination and dates.",
      "  Examples: 'give me new accommodations' -> ['accommodation']; 'other experiences' -> ['activities']; 'cheaper flight' -> ['flight']; 'make it cheaper' -> the slots that can save money; 'keep the flight, find a quieter hotel' -> ['accommodation']; 'indoor activities' -> ['activities'].",
      "- 'new_search': the user wants a different destination or different travel dates.",
      "- 'answer_question': the user only asks something and does not ask for a change.",
      "For 'partial_reroll', put only the slots to change in targetSlots, and put concrete requirements in intentPatch (stayNotes for stay wishes like 'quiet' or 'kitchen'; activityTags/activityFreeText for activity wishes; budgets as numbers).",
      "conversationalReply: for 'answer_question', answer in at most 2 short plain sentences, using only facts from currentWorkspace, with prices like '€420'. Never mention IDs, JSON or internal field names. For other actions, write a short acknowledgement.",
      "If the workspace has no weatherSummary, the trip is more than 2 weeks away: say a reliable forecast is not available yet and never estimate the weather.",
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
            ...Object.fromEntries(
              (["flight", "accommodation"] as const).map((slot) => [
                slot,
                {
                  locked: existingWorkspace.slots[slot].locked,
                  selected: existingWorkspace.slots[slot].selected,
                  alternatives: existingWorkspace.slots[slot].alternatives.map(
                    (alt) => ({
                      name: "name" in alt ? alt.name : alt.airlineName,
                      label: alt.tradeoffLabel,
                      priceDelta: alt.priceDelta,
                    })
                  ),
                },
              ])
            ),
            activities: {
              locked: existingWorkspace.slots.activities.locked,
              rankedList: existingWorkspace.slots.activities.items.map((a) => ({
                name: a.name,
                category: a.category,
                neighborhood: a.neighborhood,
                estimatedPrice: a.estimatedPrice,
                weatherFriendly: a.weatherFriendly,
                ...(a.locked ? { locked: true } : {}),
              })),
            },
          },
        },
      },
      null,
      2
    ),
  });

  // The LLM sometimes files a clear change request ("give me new
  // accommodations") as a question; the message itself settles it.
  const mentionedSlots = detectRequestedSlots(userMessage ?? "");
  const action =
    classification.action === "answer_question" &&
    mentionedSlots.length > 0 &&
    CHANGE_RE.test(userMessage ?? "")
      ? "partial_reroll"
      : classification.action;

  if (action === "answer_question") {
    emit.textMessage(
      `msg_${randomUUID().slice(0, 8)}`,
      classification.conversationalReply
    );
    emit.runFinished(threadId, runId);
    return;
  }

  if (action === "new_search") {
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
  const requestedSlots = resolveTargetSlots(
    classification.targetSlots,
    mentionedSlots
  );
  const unlockedSlots = requestedSlots.filter(
    (slot) => !existingWorkspace.slots[slot].locked
  );
  const skippedLocked = requestedSlots.filter(
    (slot) => existingWorkspace.slots[slot].locked
  );

  if (unlockedSlots.length === 0) {
    const names = skippedLocked.map((slot) => SLOT_NOUN[slot]);
    const list =
      names.length > 1
        ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`
        : names[0];
    const plural = skippedLocked.length > 1 || isPlural(skippedLocked[0]!);
    const them = plural ? "them" : "it";
    emit.textMessage(
      `msg_${randomUUID().slice(0, 8)}`,
      `Your ${list} ${plural ? "are" : "is"} locked, so I left ${them} as is. Unlock ${them} on the card and ask again to get something new.`
    );
    emit.runFinished(threadId, runId);
    return;
  }

  const before = existingWorkspace;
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

  const searchFlight = unlockedSlots.includes("flight");
  const searchStay = unlockedSlots.includes("accommodation");
  const searchActivities = unlockedSlots.includes("activities");

  const destination =
    cloned.destinationCity ??
    cloned.intent.location.queries?.[0] ??
    cloned.slots.flight.selected.destinationIata;
  const originIata = cloned.slots.flight.selected.originIata;
  const destinationIata = cloned.slots.flight.selected.destinationIata;
  const currency = cloned.intent.budget.currency;
  const coords = cloned.slots.activities.items.find((a) => a.coordinates)
    ?.coordinates ?? { lat: 0, lng: 0 };

  // Re-query ONLY unlocked slots
  emit.stepStarted("tool_search");
  const [freshFlights, freshStays, freshActivities] = await Promise.all([
    searchFlight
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
    searchStay
      ? (() => {
          if (!tools.searchStays) {
            throw new Error("TravelToolProvider.searchStays is required");
          }
          return tools.searchStays({
            destination,
            checkIn: cloned.selectedDates.start,
            checkOut: cloned.selectedDates.end,
            adults: cloned.intent.party.adults,
            currency,
            priority: cloned.intent.budget.priority,
            // Keep the traveller's standing requirements (e.g. "kitchen")
            // alongside whatever this follow-up asks for.
            notes: [cloned.intent.party.notes, patch?.stayNotes ?? userMessage]
              .filter(Boolean)
              .join("\n"),
          });
        })()
      : Promise.resolve<StayOption[]>([]),
    searchActivities
      ? (() => {
          if (!tools.searchActivities) {
            throw new Error("TravelToolProvider.searchActivities is required");
          }
          return tools.searchActivities({
            destination,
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

  // The user asked for something different, so the current pick is never a
  // candidate: otherwise the same search returns the same hotel and the
  // re-roll silently changes nothing.
  const currentFlightKey = flightKey(before.slots.flight.selected);
  const currentStayKey = nameKey(before.slots.accommodation.selected);
  const currentActivityKeys = activityNames(before);

  const flightCandidates = dedupeById(freshFlights).filter(
    (f) => flightKey(f) !== currentFlightKey
  );
  const stayCandidates = dedupeById(freshStays).filter(
    (s) => nameKey(s) !== currentStayKey
  );
  const activityCandidates = dedupeById(freshActivities).filter(
    (a) => !currentActivityKeys.has(nameKey(a))
  );

  // A slot with nothing new to offer stays frozen at its current pick.
  const rerollFlight = searchFlight && flightCandidates.length > 0;
  const rerollStay = searchStay && stayCandidates.length > 0;
  const rerollActivities = searchActivities && activityCandidates.length > 0;

  // Feasibility filtering against the budget left after frozen slots
  emit.stepStarted("feasibility_filtering");
  const frozenCost =
    (rerollFlight ? 0 : cloned.slots.flight.selected.totalPrice) +
    (rerollStay ? 0 : cloned.slots.accommodation.selected.totalPrice) +
    (rerollActivities ? 0 : activitiesCost(cloned));

  const remainingHardMax =
    cloned.intent.budget.hardMax !== undefined
      ? Math.max(0, roundCurrency(cloned.intent.budget.hardMax - frozenCost))
      : undefined;

  const remainingTarget =
    cloned.intent.budget.target !== undefined
      ? Math.max(0, roundCurrency(cloned.intent.budget.target - frozenCost))
      : undefined;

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

  const feasibility = filterAndScoreCandidates({
    intent: scopedIntent,
    flights: rerollFlight
      ? flightCandidates
      : [
          {
            ...cloned.slots.flight.selected,
            departureDate: cloned.selectedDates.start,
            returnDate: cloned.selectedDates.end,
            totalPrice: 0,
          },
        ],
    stays: rerollStay
      ? stayCandidates
      : [
          {
            ...cloned.slots.accommodation.selected,
            checkIn: cloned.selectedDates.start,
            checkOut: cloned.selectedDates.end,
            totalPrice: 0,
          },
        ],
    activities: rerollActivities ? activityCandidates : [],
  });

  // Options the user has never seen lead, so "new stays" means new stays.
  const shownFlights = new Set(
    before.slots.flight.alternatives.map(flightKey)
  );
  const shownStays = new Set(
    before.slots.accommodation.alternatives.map(nameKey)
  );
  const feasibleFlights = rerollFlight
    ? unseenFirst(feasibility.feasibleFlights, shownFlights, flightKey)
    : [];
  const feasibleStays = rerollStay
    ? unseenFirst(feasibility.feasibleStays, shownStays, nameKey)
    : [];
  // Activities: the new ranked matches lead; if there are fewer than 8, the
  // best of the previous list fills the rest.
  if (rerollActivities && feasibility.feasibleActivities.length > 0) {
    const fresh = feasibility.feasibleActivities.slice(0, MAX_ACTIVITIES);
    const topUp = cloned.slots.activities.items.slice(
      0,
      MAX_ACTIVITIES - fresh.length
    );
    cloned.slots.activities = {
      items: keepLockedActivities(cloned.slots.activities.items, [...fresh, ...topUp]),
      locked: false,
    };
  }
  emit.stepFinished("feasibility_filtering");

  emit.stepStarted("curation");
  const slotsToChange: SlotKey[] = [
    ...(feasibleFlights.length > 0 ? (["flight"] as const) : []),
    ...(feasibleStays.length > 0 ? (["accommodation"] as const) : []),
  ];

  if (slotsToChange.length > 0) {
    const partialSelection = await generateStructured({
      schema: PartialCurationSchema,
      instructions: [
        "Pick new options for the trip slots listed in slotsToChange, using ONLY IDs from the candidate lists.",
        "The traveller's current pick is not in the lists: they asked for something different.",
        "Choose the primary option that best fits userMessage. Prefer candidates with previouslyShown=false, unless one with previouslyShown=true clearly fits the request better (for example the cheapest when they asked for cheaper).",
        "Then pick up to 3 distinct alternatives per slot (value, comfort, wildcard) with plain tradeoffLabels under 36 characters, e.g. 'Cheaper, further out' or 'Top rated, near the beach'.",
        "Candidate lists are pre-ranked best-fit first. For stays weigh rating with reviewCount (a 9.4 with 3000 reviews beats a 9.6 with 12), stars, distanceKm from the centre and matchedPreferences against price, following budgetPriority.",
      ].join("\n"),
      prompt: JSON.stringify(
        {
          userMessage: userMessage ?? "",
          slotsToChange,
          remainingBudget: remainingHardMax,
          currency,
          budgetPriority: cloned.intent.budget.priority,
          ...(cloned.intent.party.notes
            ? { partyNotes: cloned.intent.party.notes }
            : {}),
          ...(feasibleFlights.length > 0
            ? {
                feasibleFlights: feasibleFlights.map((f) => ({
                  id: f.id,
                  airline: f.airlineName,
                  stops: f.stops,
                  durationMinutes: f.durationMinutes,
                  totalPrice: f.totalPrice,
                  previouslyShown: shownFlights.has(flightKey(f)),
                })),
              }
            : {}),
          ...(feasibleStays.length > 0
            ? {
                feasibleStays: feasibleStays.map((s) => ({
                  id: s.id,
                  name: s.name,
                  neighborhood: s.neighborhood,
                  rating: s.rating,
                  reviewCount: s.reviewCount,
                  ...(s.stars !== undefined ? { stars: s.stars } : {}),
                  ...(s.distanceKm !== undefined ? { distanceKm: s.distanceKm } : {}),
                  ...(s.matchedPreferences ? { matchedPreferences: s.matchedPreferences } : {}),
                  totalPrice: s.totalPrice,
                  amenities: s.amenities.slice(0, 5),
                  previouslyShown: shownStays.has(nameKey(s)),
                })),
              }
            : {}),
        },
        null,
        2
      ),
    });

    if (feasibleFlights.length > 0) {
      const hydrated = hydratePartialFlights(
        partialSelection.primaryFlightId,
        partialSelection.flightAlternatives ?? [],
        feasibleFlights
      );
      cloned.slots.flight = { ...hydrated, locked: false };
    }

    if (feasibleStays.length > 0) {
      const hydrated = hydratePartialStays(
        partialSelection.primaryStayId,
        partialSelection.stayAlternatives ?? [],
        feasibleStays
      );
      cloned.slots.accommodation = { ...hydrated, locked: false };
    }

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
    describeReroll({
      before,
      after: updatedWorkspace,
      requested: unlockedSlots,
      skippedLocked,
    })
  );
  emit.runFinished(threadId, runId);
}
