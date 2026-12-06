"use client";

import { useState } from "react";
import type { VacationIntent } from "@vacation/contracts";
import { useTripWorkspace } from "@/hooks/use-trip-workspace";
import { CopilotRail, useCopilotRail } from "@/components/copilot-rail";
import { IntentBar } from "@/components/intent-bar";
import { TripCanvas } from "@/components/trip/trip-canvas";
import { TripHistory } from "@/components/trip/trip-history";
import { TripPaywall } from "@/components/trip/trip-paywall";
import { FREE_TRIP_SEARCHES, useTripSearchSession } from "@/components/trip/trip-search-session";
import { saveTrip } from "@/lib/trip-history";

/**
 * Intent Bar on top, Trip Canvas in the middle, Copilot Rail on the right
 * (docked on lg+, a drawer below).
 */
export function TripShell() {
  const trip = useTripWorkspace();
  const rail = useCopilotRail();
  const session = useTripSearchSession();
  const [saveFailed, setSaveFailed] = useState(false);
  const [paywallOpen, setPaywallOpen] = useState(false);
  const remaining = FREE_TRIP_SEARCHES - session.consumed;

  async function submitIntent(intent: VacationIntent) {
    const result = await session.attemptSearch(async () => {
      setSaveFailed(false);
      const completed = await trip.submitIntent(intent);
      if (!completed) return false;
      setSaveFailed(!saveTrip(intent, completed));
      return true;
    });
    if (result === "payment-required") setPaywallOpen(true);
  }

  return (
    <div className="flex h-dvh flex-col">
      <IntentBar
        intent={trip.intent}
        isSearching={trip.isSearching || session.pending}
        searchDisabled={!trip.canSubmitIntent}
        onSubmit={(intent) => void submitIntent(intent)}
        copilotOpen={rail.open}
        copilotBusy={trip.isRefining}
        onToggleCopilot={rail.toggle}
        searchAllowance={session.paid ? "Unlimited searches" : `${remaining} free ${remaining === 1 ? "search" : "searches"} left`}
        historyControl={
          <TripHistory
            busy={session.pending || trip.isSearching || trip.isRefining || trip.resyncingSlots.length > 0}
            onOpenTrip={({ workspace, originalIntent }) => {
              const opened = trip.openWorkspace(workspace, originalIntent);
              if (opened) setSaveFailed(false);
              return opened;
            }}
          />
        }
      />
      {saveFailed && (
        <p role="status" className="px-4 py-2 text-sm text-muted-foreground">
          This trip couldn&apos;t be saved to browser history.
        </p>
      )}
      <div className="flex min-h-0 flex-1">
        <TripCanvas
          workspace={trip.workspace}
          isSearching={trip.isSearching}
          statusSteps={trip.statusSteps}
          resyncNotice={trip.resyncNotice}
          resyncingSlots={trip.resyncingSlots}
          swapFeedback={trip.swapFeedback}
          onSwap={trip.swapSlot}
          onToggleLock={trip.toggleLock}
        />
        <CopilotRail trip={trip} rail={rail} />
      </div>
      <TripPaywall
        open={paywallOpen}
        onOpenChange={setPaywallOpen}
        onConfirm={() => {
          session.confirmPayment();
          setPaywallOpen(false);
        }}
      />
    </div>
  );
}
