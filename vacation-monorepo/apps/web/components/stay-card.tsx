"use client";

import { BedDouble } from "lucide-react";
import type { StayOption } from "@vacation/contracts";
import { SlotCard, type SlotCardProps } from "@/components/slot-card";
import { SwapTray } from "@/components/swap-tray";
import { formatDateRange, formatMoney, nightsBetween } from "@/lib/workspace-ops";
import { stayCard as styles } from "@/styles/trip.styles";

const rating = (s: StayOption) => `★ ${s.rating.toFixed(1)} (${s.reviewCount.toLocaleString("en")})`;
const nights = (s: StayOption) => nightsBetween(s.checkIn, s.checkOut);

export function StayCard({ workspace, resyncing, busy, feedback, onSwap, onToggleLock }: SlotCardProps) {
  const { selected, alternatives, locked } = workspace.slots.accommodation;

  return (
    <SlotCard
      icon={BedDouble}
      label="Stay"
      title={selected.name}
      locked={locked}
      resyncing={resyncing}
      feedback={feedback}
      onToggleLock={onToggleLock}
      tray={
        <SwapTray
          slotName="stay"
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
            detail: `${alt.neighborhood} · ${rating(alt)} · ${formatMoney(alt.nightlyPrice, alt.currency)}/night`,
            price: alt.totalPrice,
          }))}
        />
      }
    >
      <p className={styles.detail}>
        {selected.neighborhood} · {rating(selected)}
      </p>
      <p className={styles.detail}>
        {nights(selected)} nights × {formatMoney(selected.nightlyPrice, selected.currency)} ·{" "}
        {formatDateRange(selected.checkIn, selected.checkOut)}
      </p>
      <p className={styles.price}>{formatMoney(selected.totalPrice, selected.currency)}</p>
    </SlotCard>
  );
}
