"use client";

import { CloudSun, House, Sun, Ticket } from "lucide-react";
import type { ActivityOption } from "@vacation/contracts";
import { SlotCard, type SlotCardProps } from "@/components/slot-card";
import { SwapTray } from "@/components/swap-tray";
import { formatMoney } from "@/lib/workspace-ops";

const WEATHER = {
  indoor: { label: "Indoor", icon: House },
  outdoor: { label: "Outdoor", icon: Sun },
  both: { label: "Any weather", icon: CloudSun },
} as const;

const summary = (a: ActivityOption) => `${a.neighborhood} · ${a.durationHours}h · ${WEATHER[a.weatherFriendly].label}`;

export function ActivitiesCard({ workspace, resyncing, busy, feedback, onSwap, onToggleLock }: SlotCardProps) {
  const { selected, alternatives, locked } = workspace.slots.activities;
  const Weather = WEATHER[selected.weatherFriendly].icon;

  return (
    <SlotCard
      icon={Ticket}
      label="Activities"
      title={selected.name}
      locked={locked}
      resyncing={resyncing}
      feedback={feedback}
      onToggleLock={onToggleLock}
      tray={
        <SwapTray
          slotName="activities"
          workspace={workspace}
          locked={locked}
          busy={busy}
          onSwap={onSwap}
          alternatives={alternatives.map((alt) => ({
            id: alt.id,
            archetype: alt.tradeoffArchetype,
            tradeoffLabel: alt.tradeoffLabel,
            priceDelta: alt.priceDelta,
            title: alt.name,
            detail: summary(alt),
            price: alt.estimatedPrice,
          }))}
        />
      }
    >
      <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
        <Weather className="size-3.5 shrink-0" />
        {summary(selected)}
      </p>
      <p className="line-clamp-2 text-sm text-muted-foreground">{selected.description}</p>
      <p className="text-lg font-semibold tabular-nums">{formatMoney(selected.estimatedPrice, selected.currency)}</p>
    </SlotCard>
  );
}
