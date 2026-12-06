import {
  recalculateWorkspacePricing,
  roundCurrency,
  type AlternativeMeta,
  type SlotKey,
  type TripWorkspaceState,
} from "@vacation/contracts";

const DAY_MS = 86_400_000;

/** Matches a leading signed price such as "-€130 · " or "+€140 · ". */
const DELTA_PREFIX = /^[+\-±]\S*\d\S*\s·\s/;

/** "+€140", "-€130", "±€0" */
export function formatDelta(delta: number, currency = "EUR"): string {
  const abs = Math.abs(delta);
  const amount = new Intl.NumberFormat("en-IE", {
    style: "currency",
    currency,
    minimumFractionDigits: Number.isInteger(abs) ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(abs);
  const sign = delta > 0 ? "+" : delta < 0 ? "-" : "±";
  return `${sign}${amount}`;
}

export function formatMoney(value: number, currency = "EUR"): string {
  return new Intl.NumberFormat("en-IE", {
    style: "currency",
    currency,
    minimumFractionDigits: Number.isInteger(value) ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(value);
}

/** The human description of a trade-off, without its "±€N · " price prefix. */
export function tradeoffDescription(label: string): string {
  return label.replace(DELTA_PREFIX, "");
}

/** "May 16" / "May 16–20" */
export function formatDateRange(start: string, end: string): string {
  const fmt = (iso: string, opts: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat("en-US", { timeZone: "UTC", ...opts }).format(
      new Date(`${iso}T00:00:00Z`)
    );
  const sameMonth = start.slice(0, 7) === end.slice(0, 7);
  const from = fmt(start, { month: "short", day: "numeric" });
  const to = sameMonth
    ? fmt(end, { day: "numeric" })
    : fmt(end, { month: "short", day: "numeric" });
  return start === end ? from : `${from}–${to}`;
}

export function nightsBetween(start: string, end: string): number {
  return Math.round((Date.parse(end) - Date.parse(start)) / DAY_MS);
}

type SlotLike<O extends { id: string }, A extends O & AlternativeMeta> = {
  selected: O;
  alternatives: A[];
  locked: boolean;
};

/**
 * Promotes one alternative to `selected`. The previous pick takes its place in
 * the list, so the slot still offers 3 trade-offs. Its archetype describes it
 * relative to the new pick: cheaper is "value", pricier is "comfort".
 * The lock state is unchanged; callers decide whether a swap should pin it.
 */
function swapWithin<O extends { id: string }, A extends O & AlternativeMeta>(
  slot: SlotLike<O, A>,
  alternativeId: string,
  priceOf: (option: O) => number
): SlotLike<O, A> {
  const index = slot.alternatives.findIndex((alt) => alt.id === alternativeId);
  const picked = slot.alternatives[index];
  if (!picked) {
    throw new Error(`No alternative "${alternativeId}" in this slot.`);
  }
  const option: Partial<AlternativeMeta> & O = { ...picked };
  delete option.tradeoffArchetype;
  delete option.tradeoffLabel;
  delete option.priceDelta;
  const previousPrice = priceOf(slot.selected);
  const pickedPrice = priceOf(picked);
  const previous = {
    ...slot.selected,
    tradeoffArchetype:
      previousPrice < pickedPrice ? "value" : previousPrice > pickedPrice ? "comfort" : picked.tradeoffArchetype,
    tradeoffLabel: "±€0 · Your previous pick",
    priceDelta: 0,
  } as A;
  return {
    selected: option,
    alternatives: slot.alternatives.with(index, previous),
    locked: slot.locked,
  };
}

/** True when a flight option would move the trip away from `selectedDates`. */
export function flightChangesDates(
  state: Pick<TripWorkspaceState, "selectedDates">,
  flight: Pick<TripWorkspaceState["slots"]["flight"]["selected"], "departureDate" | "returnDate">
): boolean {
  return (
    flight.departureDate !== state.selectedDates.start || flight.returnDate !== state.selectedDates.end
  );
}

/**
 * Whether swapping in this alternative needs the ripple-effect resync (a
 * flight on other dates) or can take the instant, deterministic path.
 */
export function needsDateResync(state: TripWorkspaceState, slot: SlotKey, alternativeId: string): boolean {
  if (slot !== "flight") return false;
  const alternative = state.slots.flight.alternatives.find((alt) => alt.id === alternativeId);
  return alternative !== undefined && flightChangesDates(state, alternative);
}

export function withSlotLocked(state: TripWorkspaceState, slot: SlotKey, locked: boolean): TripWorkspaceState {
  const { slots } = state;
  return { ...state, slots: { ...slots, [slot]: { ...slots[slot], locked } } };
}

export function withLockToggled(state: TripWorkspaceState, slot: SlotKey): TripWorkspaceState {
  return withSlotLocked(state, slot, !state.slots[slot].locked);
}

/** Pins or unpins one activity in the ranked list. */
export function withActivityLockToggled(state: TripWorkspaceState, activityId: string): TripWorkspaceState {
  const { activities } = state.slots;
  return {
    ...state,
    slots: {
      ...state.slots,
      activities: {
        ...activities,
        items: activities.items.map((item) => (item.id === activityId ? { ...item, locked: !item.locked } : item)),
      },
    },
  };
}

export function instantSwapLabel(_elapsedMs: number): string {
  return "Updated";
}

export function swapSlotOption(
  state: TripWorkspaceState,
  slot: SlotKey,
  alternativeId: string
): TripWorkspaceState {
  const { slots } = state;
  switch (slot) {
    case "flight":
      return {
        ...state,
        slots: { ...slots, flight: swapWithin(slots.flight, alternativeId, (f) => f.totalPrice) },
      };
    case "accommodation":
      return {
        ...state,
        slots: { ...slots, accommodation: swapWithin(slots.accommodation, alternativeId, (s) => s.totalPrice) },
      };
    case "activities":
      // A ranked list with no alternatives: nothing to swap in.
      return state;
  }
}

/**
 * Ripple effect of a flight change: when the selected flight's dates differ
 * from `selectedDates`, move the trip dates and every stay option's check-in
 * and check-out to match, re-pricing stays at their nightly rate.
 */
export function resyncStayToFlight(state: TripWorkspaceState): {
  state: TripWorkspaceState;
  notice: string | null;
} {
  const { departureDate, returnDate } = state.slots.flight.selected;
  const stay = state.slots.accommodation.selected;
  // Compare against the stay too: the orchestrator's swap already moves
  // `selectedDates`, but leaves the stay on the old dates.
  if (
    departureDate === state.selectedDates.start &&
    returnDate === state.selectedDates.end &&
    stay.checkIn === departureDate &&
    stay.checkOut === returnDate
  ) {
    return { state, notice: null };
  }

  const nights = nightsBetween(departureDate, returnDate);
  const move = <S extends TripWorkspaceState["slots"]["accommodation"]["selected"]>(
    stay: S
  ): S => ({
    ...stay,
    checkIn: departureDate,
    checkOut: returnDate,
    totalPrice: roundCurrency(stay.nightlyPrice * nights),
  });

  const { accommodation } = state.slots;
  const next: TripWorkspaceState = {
    ...state,
    selectedDates: { start: departureDate, end: returnDate },
    slots: {
      ...state.slots,
      accommodation: {
        ...accommodation,
        selected: move(accommodation.selected),
        alternatives: accommodation.alternatives.map(move),
      },
    },
  };

  return {
    state: next,
    notice: `Your flight now runs ${formatDateRange(departureDate, returnDate)}, so ${accommodation.selected.name} moved to match (${nights} nights).`,
  };
}

/** Rewrites each "±€N · …" label prefix from the alternative's current priceDelta. */
export function relabelAlternatives(state: TripWorkspaceState): TripWorkspaceState {
  const currency = state.pricing.currency;
  const relabel = <A extends AlternativeMeta>(alt: A): A => ({
    ...alt,
    tradeoffLabel: `${formatDelta(alt.priceDelta, currency)} · ${tradeoffDescription(alt.tradeoffLabel)}`,
  });
  const { flight, accommodation, activities } = state.slots;
  return {
    ...state,
    slots: {
      flight: { ...flight, alternatives: flight.alternatives.map(relabel) },
      accommodation: { ...accommodation, alternatives: accommodation.alternatives.map(relabel) },
      activities,
    },
  };
}

/** Recalculate totals and deltas, then refresh the labels that quote deltas. */
export function reprice(state: TripWorkspaceState): TripWorkspaceState {
  return relabelAlternatives(recalculateWorkspacePricing(state));
}
