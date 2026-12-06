"use client";

import { Plane } from "lucide-react";
import type { FlightOption } from "@vacation/contracts";
import { SlotCard, type SlotCardProps } from "@/components/slot-card";
import { SwapTray } from "@/components/swap-tray";
import { flightChangesDates, formatDateRange, formatMoney } from "@/lib/workspace-ops";
import { flightCard as styles } from "@/styles/trip.styles";

const clock = (isoDateTime: string) => isoDateTime.slice(11, 16);

function hoursMinutes(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${h}h ${m}m` : `${h}h`;
}

const stopsLabel = (stops: number) => (stops === 0 ? "Direct" : `${stops} stop${stops > 1 ? "s" : ""}`);

export function FlightCard({ workspace, resyncing, busy, feedback, onSwap, onToggleLock }: SlotCardProps) {
  const { selected, alternatives, locked } = workspace.slots.flight;
  const route = (f: FlightOption) => `${f.originIata} → ${f.destinationIata}`;

  return (
    <SlotCard
      icon={Plane}
      step={1}
      label="Flight"
      hint={locked ? undefined : "Our best pick for your dates. Compare other options below, then lock it in."}
      title={`${selected.airlineName} · ${stopsLabel(selected.stops)}`}
      locked={locked}
      resyncing={resyncing}
      feedback={feedback}
      onToggleLock={onToggleLock}
      tray={
        <SwapTray
          slotName="flight"
          workspace={workspace}
          locked={locked}
          busy={busy}
          onSwap={onSwap}
          alternatives={alternatives.map((alt) => ({
            id: alt.id,
            archetype: alt.tradeoffArchetype,
            tradeoffLabel: alt.tradeoffLabel,
            priceDelta: alt.priceDelta,
            title: `${alt.airlineName} · ${stopsLabel(alt.stops)}`,
            detail: `${formatDateRange(alt.departureDate, alt.returnDate)} · departs ${clock(alt.outboundDepartureTime)} · ${hoursMinutes(alt.durationMinutes)} flight`,
            price: alt.totalPrice,
            changesDates: flightChangesDates(workspace, alt),
          }))}
        />
      }
    >
      <p className={styles.detail}>
        {route(selected)} · {formatDateRange(selected.departureDate, selected.returnDate)}
      </p>
      <p className={styles.detail}>
        <span className={styles.detailLabel}>Departs</span> {clock(selected.outboundDepartureTime)}
        <span aria-hidden>·</span>
        <span className={styles.detailLabel}>Returns</span> {clock(selected.returnDepartureTime)}
      </p>
      <p className={styles.detail}>
        <span className={styles.detailLabel}>Flight time</span> {hoursMinutes(selected.durationMinutes)}
      </p>
      <p className={styles.price}>
        <span className={styles.priceCaption}>Flight total</span>
        {formatMoney(selected.totalPrice, selected.currency)}
      </p>
    </SlotCard>
  );
}
