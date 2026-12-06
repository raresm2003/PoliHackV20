"use client";

import { useState } from "react";
import { CircleCheck } from "lucide-react";
import type { TripWorkspaceState } from "@vacation/contracts";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { formatDateRange, formatMoney, nightsBetween } from "@/lib/workspace-ops";

/** Service fee charged on top of the booked items (3.5%). */
export const SERVICE_FEE_RATE = 0.035;
export const SERVICE_FEE_LABEL = `Service fee (${+(SERVICE_FEE_RATE * 100).toFixed(2)}%)`;

/** What checkout books: the locked flight and stay, plus any locked activities. */
export function checkoutItems(workspace: TripWorkspaceState) {
  const { flight, accommodation, activities } = workspace.slots;
  const lockedActivities = activities.items.filter((item) => item.locked);
  const subtotal =
    flight.selected.totalPrice +
    accommodation.selected.totalPrice +
    lockedActivities.reduce((sum, item) => sum + item.estimatedPrice, 0);
  const serviceFee = Math.round(subtotal * SERVICE_FEE_RATE * 100) / 100;
  const total = subtotal + serviceFee;
  return { flight: flight.selected, stay: accommodation.selected, activities: lockedActivities, subtotal, serviceFee, total };
}

function Line({ label, detail, price }: { label: string; detail: string; price: string }) {
  return (
    <li className="flex items-start justify-between gap-4 py-3">
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="font-medium text-foreground">{label}</span>
        <span className="text-xs text-muted-foreground">{detail}</span>
      </span>
      <span className="shrink-0 font-medium tabular-nums">{price}</span>
    </li>
  );
}

export function TripCheckout({ workspace, open, onOpenChange }: {
  workspace: TripWorkspaceState;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [confirmed, setConfirmed] = useState(false);
  const { flight, stay, activities, serviceFee, total } = checkoutItems(workspace);
  const currency = workspace.pricing.currency;
  const money = (value: number) => formatMoney(value, currency);
  const destination = workspace.destinationCity ?? flight.destinationIata;
  const nights = nightsBetween(workspace.selectedDates.start, workspace.selectedDates.end);

  function changeOpen(next: boolean) {
    if (!next) setConfirmed(false);
    onOpenChange(next);
  }

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogContent>
        {confirmed ? (
          <>
            <DialogHeader className="items-start gap-2">
              <CircleCheck className="size-6 text-success" />
              <DialogTitle>Your {destination} trip is booked</DialogTitle>
              <DialogDescription>
                {formatDateRange(workspace.selectedDates.start, workspace.selectedDates.end)} · {money(total)} total.
                This is a simulation. No actual booking or payment was made.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <DialogClose asChild>
                <Button type="button">Done</Button>
              </DialogClose>
            </DialogFooter>
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>Review your {destination} trip</DialogTitle>
              <DialogDescription>
                {formatDateRange(workspace.selectedDates.start, workspace.selectedDates.end)} · {nights} nights ·{" "}
                {workspace.intent.party.adults} {workspace.intent.party.adults === 1 ? "adult" : "adults"}
              </DialogDescription>
            </DialogHeader>
            <ul className="divide-y divide-border border-y border-border px-4" aria-label="Booking summary">
              <Line
                label={`Flight · ${flight.airlineName}`}
                detail={`${flight.originIata} → ${flight.destinationIata} · ${formatDateRange(flight.departureDate, flight.returnDate)}`}
                price={money(flight.totalPrice)}
              />
              <Line
                label={`Stay · ${stay.name}`}
                detail={`${stay.neighborhood} · ${formatDateRange(stay.checkIn, stay.checkOut)}`}
                price={money(stay.totalPrice)}
              />
              {activities.map((activity) => (
                <Line
                  key={activity.id}
                  label={activity.name}
                  detail={`${activity.neighborhood} · ${activity.durationHours}h`}
                  price={activity.estimatedPrice === 0 ? "Free" : money(activity.estimatedPrice)}
                />
              ))}
              <Line label={SERVICE_FEE_LABEL} detail="Charged on the booking subtotal" price={money(serviceFee)} />
            </ul>
            {workspace.groundTransfer && (
              <p className="px-4 pt-3 text-xs text-muted-foreground">
                Not included: the {workspace.groundTransfer.distanceKm} km transfer from {workspace.groundTransfer.airportCity} to{" "}
                {workspace.groundTransfer.destinationCity} by train, bus or rental car.
              </p>
            )}
            <div className="flex items-baseline justify-between px-4 pt-4 text-base">
              <span className="font-medium">Total</span>
              <span className="text-xl font-semibold tabular-nums" data-testid="checkout-total">{money(total)}</span>
            </div>
            <p className="px-4 pt-2 text-xs text-muted-foreground">This is a simulation. No actual booking or payment is made.</p>
            <DialogFooter>
              <DialogClose asChild>
                <Button type="button" variant="outline">Back to trip</Button>
              </DialogClose>
              <Button type="button" onClick={() => setConfirmed(true)}>Confirm booking · {money(total)}</Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
