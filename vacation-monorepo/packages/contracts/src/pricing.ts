import type { TripWorkspaceState } from "./workspace.js";

export function roundCurrency(value: number): number {
  const rounded = Math.round((value + Number.EPSILON) * 100) / 100;
  return Object.is(rounded, -0) ? 0 : rounded;
}

/**
 * Pure, deterministic pricing recalculation for a TripWorkspaceState.
 * Recomputes slot totals, grandTotal, remainingBudget, withinHardMax,
 * and each flight/stay alternative's signed priceDelta relative to its slot's
 * selected item. Activities count as the sum of the listed items.
 */
export function recalculateWorkspacePricing(
  state: TripWorkspaceState
): TripWorkspaceState {
  const selectedFlightPrice = state.slots.flight.selected.totalPrice;
  const selectedStayPrice = state.slots.accommodation.selected.totalPrice;
  const activitiesPrice = state.slots.activities.items.reduce(
    (sum, item) => sum + item.estimatedPrice,
    0
  );

  const flightsTotal = roundCurrency(selectedFlightPrice);
  const stayTotal = roundCurrency(selectedStayPrice);
  const activitiesTotal = roundCurrency(activitiesPrice);
  const grandTotal = roundCurrency(flightsTotal + stayTotal + activitiesTotal);

  const { target, hardMax } = state.intent.budget;
  const budgetReference = target ?? hardMax;
  const remainingBudget =
    budgetReference !== undefined
      ? roundCurrency(budgetReference - grandTotal)
      : undefined;

  const withinHardMax = hardMax !== undefined ? grandTotal <= hardMax : true;

  return {
    ...state,
    slots: {
      flight: {
        ...state.slots.flight,
        alternatives: state.slots.flight.alternatives.map((alt) => ({
          ...alt,
          priceDelta: roundCurrency(alt.totalPrice - selectedFlightPrice),
        })),
      },
      accommodation: {
        ...state.slots.accommodation,
        alternatives: state.slots.accommodation.alternatives.map((alt) => ({
          ...alt,
          priceDelta: roundCurrency(alt.totalPrice - selectedStayPrice),
        })),
      },
      activities: state.slots.activities,
    },
    pricing: {
      ...state.pricing,
      flightsTotal,
      stayTotal,
      activitiesTotal,
      grandTotal,
      ...(remainingBudget !== undefined
        ? { remainingBudget }
        : { remainingBudget: undefined }),
      withinHardMax,
    },
  };
}
