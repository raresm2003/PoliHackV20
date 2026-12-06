"use client";

import { BedDouble, ExternalLink } from "lucide-react";
import type { StayOption } from "@vacation/contracts";
import { SlotCard, type SlotCardProps } from "@/components/slot-card";
import { SwapTray } from "@/components/swap-tray";
import { formatDateRange, formatMoney, nightsBetween } from "@/lib/workspace-ops";
import { stayCard as styles } from "@/styles/trip.styles";

const rating = (s: StayOption) => `★ ${s.rating.toFixed(1)} (${s.reviewCount.toLocaleString("en")} reviews)`;
const listingUrl = (s: StayOption) =>
  s.deepLinkUrl ??
  `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${s.name}, ${s.neighborhood}`)}`;
const nights = (s: StayOption) => nightsBetween(s.checkIn, s.checkOut);

export function StayCard({ workspace, resyncing, busy, feedback, onSwap, onToggleLock }: SlotCardProps) {
  const { selected, alternatives, locked } = workspace.slots.accommodation;

  return (
    <SlotCard
      icon={BedDouble}
      step={2}
      label="Stay"
      hint={locked ? undefined : "Where you'll sleep. Compare other places below, then lock it in."}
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
            detail: `${alt.neighborhood} · ${rating(alt)} · ${formatMoney(alt.nightlyPrice, alt.currency)} per night`,
            price: alt.totalPrice,
          }))}
        />
      }
    >
      <p className={styles.detail}>
        {selected.neighborhood} · {rating(selected)}
      </p>
      <p className={styles.detail}>
        <span className={styles.detailLabel}>Dates</span> {formatDateRange(selected.checkIn, selected.checkOut)}
      </p>
      <p className={styles.detail}>
        {nights(selected)} {nights(selected) === 1 ? "night" : "nights"} × {formatMoney(selected.nightlyPrice, selected.currency)} per night
      </p>
      <a
        href={listingUrl(selected)}
        target="_blank"
        rel="noopener noreferrer"
        className={`${styles.detail} underline-offset-2 hover:underline`}
      >
        <ExternalLink className="size-3.5" aria-hidden /> View property
      </a>
      <p className={styles.price}>
        <span className={styles.priceCaption}>Stay total</span>
        {formatMoney(selected.totalPrice, selected.currency)}
      </p>
    </SlotCard>
  );
}
