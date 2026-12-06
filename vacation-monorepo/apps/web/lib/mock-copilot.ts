import {
  ActivityOptionSchema,
  MAX_ACTIVITIES,
  isWithinForecastHorizon,
  keepLockedActivities,
  type ActivityOption,
  type SlotKey,
  type TripWorkspaceState,
} from "@vacation/contracts";
import mockTripJson from "@vacation/contracts/fixtures/mock-trip.json";
import { flightChangesDates, formatDelta, formatMoney, reprice, swapSlotOption } from "@/lib/workspace-ops";

/**
 * Mock-mode copilot: turns a refinement message into a deterministic
 * "re-roll" of the unlocked slots. Locked slots are never touched (the same
 * objects are kept). Replies use the same plain format as the live agent.
 */
export interface RefinementPlan {
  /** Progress labels, played only to pace the mock reply. */
  steps: string[];
  /** The new workspace, or null when nothing changes. */
  next: TripWorkspaceState | null;
  reply: string;
}

export type RefinementKind = "stay" | "activities" | "trim" | "indoor";

/** Suggestion chips in the copilot rail; the label is sent as the message. */
export const QUICK_ACTIONS: Array<{ label: string; kind: RefinementKind }> = [
  { label: "Different stay", kind: "stay" },
  { label: "Different activities", kind: "activities" },
  { label: "Make it cheaper", kind: "trim" },
];

export function classifyRefinement(message: string): RefinementKind {
  if (/indoor|rain|weather/i.test(message)) return "indoor";
  if (/trim|cheap|save|saving|budget|less|lower|€\s?\d+|\d+\s?€/i.test(message)) return "trim";
  if (/activit|experience|things to do|tour|excursion|museum|sightseeing/i.test(message)) return "activities";
  return "stay";
}

function trimAmount(message: string): number {
  const match = /€\s?(\d[\d,.]*)|(\d[\d,.]*)\s?(?:€|eur)/i.exec(message);
  const amount = Number((match?.[1] ?? match?.[2] ?? "").replace(/,/g, ""));
  return Number.isFinite(amount) && amount > 0 ? amount : 150;
}

const activity = (
  id: string,
  name: string,
  category: string,
  neighborhood: string,
  durationHours: number,
  estimatedPrice: number,
  weatherFriendly: ActivityOption["weatherFriendly"],
  description: string
): ActivityOption => ({
  id,
  provider: "mock",
  name,
  category,
  neighborhood,
  durationHours,
  estimatedPrice,
  currency: "EUR",
  weatherFriendly,
  description,
});

/** Every Lisbon activity mock mode knows: the fixture's list, then a second set. */
const ACTIVITY_POOL: ActivityOption[] = [
  ...ActivityOptionSchema.array().parse(mockTripJson.slots.activities.items),
  activity("act_oceanario", "Oceanário de Lisboa", "aquarium", "Parque das Nações", 2.5, 50, "indoor", "One of Europe's largest aquariums, built around a single giant ocean tank."),
  activity("act_gulbenkian", "Gulbenkian Museum", "museum", "Avenidas Novas", 2, 20, "indoor", "Art from Egypt to Lalique in a modernist building with a quiet garden."),
  activity("act_fado", "Fado Night in Mouraria", "music", "Mouraria", 2, 60, "indoor", "Live fado in a small tavern in the neighbourhood where it was born."),
  activity("act_sao_jorge", "São Jorge Castle", "history", "Alfama", 2, 30, "outdoor", "Moorish castle walls with the widest view over the city and the river."),
  activity("act_tram28", "Tram 28 Ride", "sightseeing", "Graça", 1, 7, "both", "The classic yellow tram through Graça, Alfama and Baixa."),
  activity("act_pasteis", "Pastéis de Belém Tasting", "food", "Belém", 1, 10, "indoor", "Custard tarts from the original 1837 bakery, eaten warm."),
  activity("act_maat", "MAAT Museum", "museum", "Belém", 2, 22, "indoor", "Art, architecture and technology museum with a walkable riverside roof."),
  activity("act_cascais", "Cascais Day Trip", "beach", "Cascais", 6, 15, "outdoor", "Train along the coast to Cascais for beaches and the old fishing town."),
];

/** The pool's next 8 that aren't on the list yet, topped up from the list if short. */
function differentActivities(current: ActivityOption[]): ActivityOption[] {
  const shown = new Set(current.map((a) => a.name));
  const fresh = ACTIVITY_POOL.filter((a) => !shown.has(a.name)).slice(0, MAX_ACTIVITIES);
  return [...fresh, ...current.slice(0, MAX_ACTIVITIES - fresh.length)];
}

/** Indoor first, then any-weather, from everything mock mode knows. */
function rainyDayActivities(current: ActivityOption[]): ActivityOption[] {
  const pool = [...current, ...ACTIVITY_POOL.filter((a) => !current.some((c) => c.name === a.name))];
  return [
    ...pool.filter((a) => a.weatherFriendly === "indoor"),
    ...pool.filter((a) => a.weatherFriendly === "both"),
  ].slice(0, MAX_ACTIVITIES);
}

/** Swaps in a new ranked list, keeping every activity the traveller locked. */
function withActivities(ws: TripWorkspaceState, items: ActivityOption[]): TripWorkspaceState {
  const kept = keepLockedActivities(ws.slots.activities.items, items);
  return { ...ws, slots: { ...ws.slots, activities: { ...ws.slots.activities, items: kept } } };
}

function describeActivities(before: TripWorkspaceState, after: TripWorkspaceState, prefix = "New activities"): string {
  const shown = new Set(before.slots.activities.items.map((a) => a.name));
  const fresh = after.slots.activities.items.filter((a) => !shown.has(a.name));
  const lead = fresh.slice(0, 3).map((a) => a.name);
  const leadText = lead.length > 1 ? `${lead.slice(0, -1).join(", ")} and ${lead.at(-1)}` : lead[0];
  const currency = after.pricing.currency;
  const delta = after.pricing.activitiesTotal - before.pricing.activitiesTotal;
  return `${prefix}: ${fresh.length} new ${fresh.length === 1 ? "pick" : "picks"} in your list, led by ${leadText}. Activities total ${formatMoney(after.pricing.activitiesTotal, currency)} (${formatDelta(delta, currency)}).\n${totalLine(before, after)}`;
}

function totalLine(before: TripWorkspaceState, after: TripWorkspaceState): string {
  const currency = after.pricing.currency;
  const delta = after.pricing.grandTotal - before.pricing.grandTotal;
  return `Trip total: ${formatMoney(after.pricing.grandTotal, currency)} (${formatDelta(delta, currency)}).`;
}

/** Reprice, but keep every slot that was not changed as the very same object. */
function commitChanges(before: TripWorkspaceState, after: TripWorkspaceState, changed: SlotKey[]): TripWorkspaceState {
  const repriced = reprice(after);
  const slots = { ...repriced.slots };
  for (const slot of Object.keys(slots) as SlotKey[]) {
    if (!changed.includes(slot)) Object.assign(slots, { [slot]: before.slots[slot] });
  }
  return { ...repriced, slots };
}

/** Swap in the first stay alternative, then rotate so unseen options lead the list. */
function rerollStay(ws: TripWorkspaceState): TripWorkspaceState | null {
  const first = ws.slots.accommodation.alternatives[0];
  if (!first) return null;
  const swapped = swapSlotOption(ws, "accommodation", first.id);
  const [previous, ...rest] = swapped.slots.accommodation.alternatives;
  const rotated = previous ? [...rest, previous] : rest;
  return {
    ...swapped,
    slots: { ...swapped.slots, accommodation: { ...swapped.slots.accommodation, alternatives: rotated } },
  };
}

function lockedReply(noun: string, plural = false): RefinementPlan {
  const them = plural ? "them" : "it";
  return {
    steps: [],
    next: null,
    reply: `Your ${noun} ${plural ? "are" : "is"} locked, so I left ${them} as is. Unlock ${them} on the card and ask again to get something new.`,
  };
}

const SEARCH_STEP = ["Searching..."];

export function planMockRefinement(ws: TripWorkspaceState, message: string): RefinementPlan {
  const kind = classifyRefinement(message);
  const currency = ws.pricing.currency;
  const money = (v: number) => formatMoney(v, currency);

  if (kind === "stay") {
    if (ws.slots.accommodation.locked) return lockedReply("stay");
    const rerolled = rerollStay(ws);
    if (!rerolled) {
      return { steps: SEARCH_STEP, next: null, reply: `I couldn't find another stay for these dates, so I kept ${ws.slots.accommodation.selected.name}.` };
    }
    const next = commitChanges(ws, rerolled, ["accommodation"]);
    const after = next.slots.accommodation.selected;
    const delta = after.totalPrice - ws.slots.accommodation.selected.totalPrice;
    return {
      steps: SEARCH_STEP,
      next,
      reply: `New stay: ${after.name} in ${after.neighborhood}, rated ${after.rating.toFixed(1)}/10, ${money(after.totalPrice)} total (${formatDelta(delta, currency)}).\n${totalLine(ws, next)}`,
    };
  }

  if (kind === "activities") {
    if (ws.slots.activities.locked) return lockedReply("activities", true);
    const next = commitChanges(ws, withActivities(ws, differentActivities(ws.slots.activities.items)), ["activities"]);
    return { steps: SEARCH_STEP, next, reply: describeActivities(ws, next) };
  }

  if (kind === "indoor") {
    if (ws.slots.activities.locked) return lockedReply("activities", true);
    const items = keepLockedActivities(ws.slots.activities.items, rainyDayActivities(ws.slots.activities.items));
    const unchanged = items.map((a) => a.id).join() === ws.slots.activities.items.map((a) => a.id).join();
    if (unchanged) return { steps: SEARCH_STEP, next: null, reply: "Your list is already rain-proof, so I kept it." };
    const next = commitChanges(ws, withActivities(ws, items), ["activities"]);
    // Only a real forecast (trip within 2 weeks) is worth quoting.
    const rain = ws.weatherSummary && isWithinForecastHorizon(ws.selectedDates.start)
      ? ws.weatherSummary.rainChancePct
      : undefined;
    const prefix = rain === undefined
      ? "Too early for a reliable forecast, so here's a rainy-day list"
      : rain >= 40
        ? `Rain chance is ${rain}%, so here's a rainy-day list`
        : `Rain chance is only ${rain}%, but here's a rainy-day list anyway`;
    return { steps: SEARCH_STEP, next, reply: describeActivities(ws, next, prefix) };
  }

  // trim: cheapest set of swaps in unlocked slots that reaches the amount.
  const amount = trimAmount(message);
  const { flight, accommodation } = ws.slots;
  const savings = (slot: "flight" | "accommodation", alts: Array<{ id: string; priceDelta: number }>) =>
    alts.filter((alt) => alt.priceDelta < 0).map((alt) => ({ slot, id: alt.id, saving: -alt.priceDelta }));
  const candidates = [
    // Date-changing flights need the full resync flow, not a quiet trim.
    ...(flight.locked ? [] : savings("flight", flight.alternatives.filter((alt) => !flightChangesDates(ws, alt)))),
    ...(accommodation.locked ? [] : savings("accommodation", accommodation.alternatives)),
  ];
  if (candidates.length === 0) {
    return { steps: SEARCH_STEP, next: null, reply: "There's nothing cheaper in the parts of the trip that aren't locked." };
  }

  // One swap that covers the amount with the smallest change, else the
  // biggest saving per slot until the amount is reached.
  const single = candidates.filter((c) => c.saving >= amount).sort((a, b) => a.saving - b.saving)[0];
  const picks: typeof candidates = [];
  if (single) picks.push(single);
  else {
    const bestPerSlot = new Map<SlotKey, (typeof candidates)[number]>();
    for (const c of candidates) {
      if ((bestPerSlot.get(c.slot)?.saving ?? 0) < c.saving) bestPerSlot.set(c.slot, c);
    }
    let saved = 0;
    for (const c of [...bestPerSlot.values()].sort((a, b) => b.saving - a.saving)) {
      if (saved >= amount) break;
      picks.push(c);
      saved += c.saving;
    }
  }

  let working = ws;
  const lines: string[] = [];
  for (const pick of picks) {
    working = swapSlotOption(working, pick.slot, pick.id);
    const after = working.slots[pick.slot].selected;
    const name =
      "name" in after ? after.name : `${after.airlineName} ${after.stops === 0 ? "direct" : `${after.stops}-stop`}`;
    const noun = pick.slot === "accommodation" ? "stay" : pick.slot;
    lines.push(`New ${noun}: ${name} (−${money(pick.saving)}).`);
  }
  const next = commitChanges(ws, working, picks.map((p) => p.slot));
  return { steps: SEARCH_STEP, next, reply: [...lines, totalLine(ws, next)].join("\n") };
}
