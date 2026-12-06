"use client";

import { useState } from "react";
import { History, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { deleteSavedTrip, readTripHistory, type SavedTrip } from "@/lib/trip-history";
import { formatDateRange } from "@/lib/workspace-ops";

export function TripHistory({ busy, onOpenTrip }: { busy: boolean; onOpenTrip: (trip: SavedTrip) => boolean }) {
  const [open, setOpen] = useState(false);
  const [trips, setTrips] = useState<SavedTrip[] | null>([]);
  const [deleteFailed, setDeleteFailed] = useState(false);

  function changeOpen(nextOpen: boolean) {
    if (nextOpen) {
      setTrips(readTripHistory());
      setDeleteFailed(false);
    }
    setOpen(nextOpen);
  }

  function removeTrip(id: string) {
    const deleted = deleteSavedTrip(id);
    setDeleteFailed(!deleted);
    if (deleted) setTrips((current) => current?.filter((trip) => trip.id !== id) ?? null);
  }

  return (
    <Sheet open={open} onOpenChange={changeOpen}>
      <Tooltip>
        <TooltipTrigger asChild>
          <SheetTrigger asChild>
            <Button type="button" variant="outline" size="icon" className="rounded-full" aria-label="Trip history">
              <History />
            </Button>
          </SheetTrigger>
        </TooltipTrigger>
        <TooltipContent>Trip history</TooltipContent>
      </Tooltip>
      <SheetContent side="left">
        <SheetHeader>
          <SheetTitle>Trip history</SheetTitle>
          <SheetDescription>Completed trips saved in this browser.</SheetDescription>
        </SheetHeader>
        <div className="min-h-0 overflow-y-auto px-4 pb-4">
          {trips === null && <p role="status">Trip history is unavailable in this browser.</p>}
          {trips?.length === 0 && <p className="text-muted-foreground">No saved trips yet.</p>}
          {deleteFailed && <p role="status" className="mb-2">Couldn&apos;t delete the trip. Try again.</p>}
          <ul className="space-y-2">
            {trips?.map((trip) => {
              const { selectedDates, slots } = trip.workspace;
              const destination = trip.workspace.destinationCity ?? slots.flight.selected.destinationIata;
              const dates = formatDateRange(selectedDates.start, selectedDates.end);
              const requested = trip.originalIntent.location.queries?.join(", ");
              return (
                <li key={trip.id} className="flex items-center gap-2 rounded-lg border border-border p-3">
                  <button
                    type="button"
                    className="min-w-0 flex-1 rounded-sm text-left disabled:opacity-50"
                    disabled={busy}
                    onClick={() => { if (onOpenTrip(trip)) setOpen(false); }}
                  >
                    <span className="block font-medium">{destination} · {dates}</span>
                    {requested && requested !== destination && (
                      <span className="block truncate text-muted-foreground">{requested}</span>
                    )}
                    <time className="block text-xs text-muted-foreground" dateTime={trip.createdAt}>
                      {new Date(trip.createdAt).toLocaleString()}
                    </time>
                  </button>
                  <Button type="button" variant="ghost" size="icon-sm" aria-label={`Delete ${destination} trip for ${dates}`} onClick={() => removeTrip(trip.id)}>
                    <Trash2 />
                  </Button>
                </li>
              );
            })}
          </ul>
        </div>
      </SheetContent>
    </Sheet>
  );
}
