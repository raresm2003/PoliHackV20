import type { SlotKey, TripWorkspaceState } from "@vacation/contracts";
import {
  flightChangesDates,
  formatDateRange,
  formatDelta,
  formatMoney,
  reprice,
  swapSlotOption,
} from "@/lib/workspace-ops";

/**
 * Mock-mode copilot: turns a refinement message into a deterministic
 * "re-roll" of the unlocked slots, with the tool steps a real agent would
 * show. Locked slots are never touched (the same objects are kept).
 */
export interface RefinementPlan {
  steps: string[];
  /** The new workspace, or null when nothing changes. */
  next: TripWorkspaceState | null;
  reply: string;
}

export type RefinementKind = "stay" | "trim" | "indoor";

export const QUICK_ACTIONS: Array<{ label: string; kind: RefinementKind }> = [
  { label: "Keep flight, find quieter stay", kind: "stay" },
  { label: "Trim €150 from total", kind: "trim" },
  { label: "Swap for indoor rainy-day plan", kind: "indoor" },
];

export function classifyRefinement(message: string): RefinementKind {
  if (/indoor|rain|weather|museum|workshop/i.test(message)) return "indoor";
  if (/trim|cheap|save|saving|budget|less|lower|€\s?\d+|\d+\s?€/i.test(message)) return "trim";
  return "stay";
}

function trimAmount(message: string): number {
  const match = /€\s?(\d[\d,.]*)|(\d[\d,.]*)\s?(?:€|eur)/i.exec(message);
  const amount = Number((match?.[1] ?? match?.[2] ?? "").replace(/,/g, ""));
  return Number.isFinite(amount) && amount > 0 ? amount : 150;
}

function preservingSteps(ws: TripWorkspaceState): string[] {
  const { flight, accommodation, activities } = ws.slots;
  const steps: string[] = [];
  if (flight.locked) steps.push(`Preserving locked ${flight.selected.airlineName} flight...`);
  if (accommodation.locked) steps.push(`Preserving locked stay at ${accommodation.selected.name}...`);
  if (activities.locked) steps.push("Preserving locked activities plan...");
  return steps;
}

function keptNote(ws: TripWorkspaceState): string {
  const kept: string[] = [];
  if (ws.slots.flight.locked) {
    const f = ws.slots.flight.selected;
    kept.push(`your ${f.airlineName} flight (${formatDateRange(f.departureDate, f.returnDate)})`);
  }
  if (ws.slots.accommodation.locked) kept.push(`your stay at ${ws.slots.accommodation.selected.name}`);
  if (ws.slots.activities.locked) kept.push("your activities");
  return kept.length > 0 ? ` I kept ${kept.join(" and ")} exactly as pinned.` : "";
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

/** Swap in the first stay alternative, then rotate so fresh options lead the list. */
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

function lockedReply(ws: TripWorkspaceState, slotName: string, steps: string[]): RefinementPlan {
  return {
    steps: [...steps, `Nothing to re-roll: your ${slotName} is pinned`],
    next: null,
    reply: `Your ${slotName} is pinned, so I left it alone.${keptNote(ws)} Unlock it on the canvas and ask again if you want me to look for alternatives.`,
  };
}

export function planMockRefinement(ws: TripWorkspaceState, message: string): RefinementPlan {
  const kind = classifyRefinement(message);
  const steps = preservingSteps(ws);
  const currency = ws.pricing.currency;
  const money = (v: number) => formatMoney(v, currency);

  if (kind === "stay") {
    if (ws.slots.accommodation.locked) return lockedReply(ws, "stay", steps);
    const before = ws.slots.accommodation.selected;
    const rerolled = rerollStay(ws);
    if (!rerolled) return { steps, next: null, reply: "I don't have other stays for these dates yet." };
    const next = commitChanges(ws, rerolled, ["accommodation"]);
    const after = next.slots.accommodation.selected;
    const delta = next.pricing.grandTotal - ws.pricing.grandTotal;
    return {
      steps: [...steps, "Re-querying LiteAPI for quieter stays...", "Re-pricing trip against your budget..."],
      next,
      reply:
        `Swapped ${before.name} (${before.neighborhood}) for ${after.name} in ${after.neighborhood}, ` +
        `a calmer base away from the busier ${before.neighborhood} streets (${formatDelta(delta, currency)}).` +
        `${keptNote(ws)} Total is now ${money(next.pricing.grandTotal)}.`,
    };
  }

  if (kind === "indoor") {
    if (ws.slots.activities.locked) return lockedReply(ws, "activities plan", steps);
    const { selected, alternatives } = ws.slots.activities;
    const toolSteps = [
      ...steps,
      `Checking Open-Meteo rain risk for ${formatDateRange(ws.selectedDates.start, ws.selectedDates.end)}...`,
      "Searching Geoapify for indoor activities...",
    ];
    if (selected.weatherFriendly === "indoor") {
      return { steps: toolSteps, next: null, reply: `${selected.name} is already an indoor plan, so there's nothing to swap.` };
    }
    // Prefer an indoor plan that doesn't raise the total (closest in price
    // first); only if there is none, take the smallest increase.
    const indoorAlts = alternatives.filter((a) => a.weatherFriendly === "indoor");
    const indoor =
      indoorAlts.filter((a) => a.priceDelta <= 0).sort((a, b) => b.priceDelta - a.priceDelta)[0] ??
      indoorAlts.sort((a, b) => a.priceDelta - b.priceDelta)[0];
    if (!indoor) return { steps: toolSteps, next: null, reply: "I couldn't find an indoor alternative for these dates." };
    const next = commitChanges(ws, swapSlotOption(ws, "activities", indoor.id), ["activities"]);
    const rain = ws.weatherSummary.rainChancePct;
    const why = rain >= 40 ? `Rain chance is ${rain}%, so I swapped` : `Rain chance is only ${rain}%, but as a rainy-day plan I swapped`;
    return {
      steps: [...toolSteps, "Re-pricing trip against your budget..."],
      next,
      reply:
        `${why} ${selected.name} for ${indoor.name} ` +
        `in ${indoor.neighborhood}, which works whatever the weather (${formatDelta(indoor.priceDelta, currency)}).` +
        `${keptNote(ws)} Total is now ${money(next.pricing.grandTotal)}.`,
    };
  }

  // trim: cheapest set of swaps in unlocked slots that reaches the amount.
  const amount = trimAmount(message);
  const { flight, accommodation, activities } = ws.slots;
  const savings = (slot: SlotKey, alts: Array<{ id: string; priceDelta: number }>) =>
    alts.filter((alt) => alt.priceDelta < 0).map((alt) => ({ slot, id: alt.id, saving: -alt.priceDelta }));
  const candidates = [
    // Date-changing flights need the full resync flow, not a quiet trim.
    ...(flight.locked ? [] : savings("flight", flight.alternatives.filter((alt) => !flightChangesDates(ws, alt)))),
    ...(accommodation.locked ? [] : savings("accommodation", accommodation.alternatives)),
    ...(activities.locked ? [] : savings("activities", activities.alternatives)),
  ];
  const toolSteps = [...steps, "Scanning unlocked slots for savings...", `Re-pricing against your ${money(ws.intent.budget.target ?? ws.pricing.grandTotal)} target...`];
  if (candidates.length === 0) {
    return { steps: toolSteps, next: null, reply: `There's nothing cheaper left in your unlocked slots.${keptNote(ws)}` };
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
    const before = working.slots[pick.slot].selected;
    working = swapSlotOption(working, pick.slot, pick.id);
    const after = working.slots[pick.slot].selected;
    const name = (o: typeof before) => ("name" in o ? o.name : `${o.airlineName} ${o.stops === 0 ? "direct" : `${o.stops}-stop`}`);
    lines.push(`${name(before)} → ${name(after)} (−${money(pick.saving)})`);
  }
  const next = commitChanges(ws, working, picks.map((p) => p.slot));
  const saved = ws.pricing.grandTotal - next.pricing.grandTotal;
  const shortfall = saved < amount ? ` That's the most I could save without touching pinned slots.` : "";
  return {
    steps: toolSteps,
    next,
    reply: `Trimmed ${money(saved)}: ${lines.join("; ")}.${shortfall}${keptNote(ws)} Total is now ${money(next.pricing.grandTotal)}.`,
  };
}
