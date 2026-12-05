"use client";

import { useTripWorkspace } from "@/hooks/use-trip-workspace";
import { CopilotRail, useCopilotRail } from "@/components/copilot-rail";
import { IntentBar } from "@/components/intent-bar";
import { TripCanvas } from "@/components/trip/trip-canvas";

/**
 * Intent Bar on top, Trip Canvas in the middle, Copilot Rail on the right
 * (docked on lg+, a drawer below).
 */
export function TripShell() {
  const trip = useTripWorkspace();
  const rail = useCopilotRail();

  return (
    <div className="flex h-dvh flex-col">
      <IntentBar
        intent={trip.intent}
        isSearching={trip.isSearching}
        onSubmit={(intent) => void trip.submitIntent(intent)}
        copilotOpen={rail.open}
        copilotBusy={trip.isRefining}
        onToggleCopilot={rail.toggle}
      />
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
    </div>
  );
}
