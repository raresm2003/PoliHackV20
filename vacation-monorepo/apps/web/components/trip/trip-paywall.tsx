"use client";

import { Button } from "@/components/ui/button";
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { FREE_TRIP_SEARCHES } from "@/components/trip/trip-search-session";
import { formatMoney } from "@/lib/workspace-ops";

const DEMO_SERVICE_FEE_EUR = 4.99;

export function TripPaywall({ open, onOpenChange, onConfirm }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void;
}) {
  const fee = formatMoney(DEMO_SERVICE_FEE_EUR);
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="bottom" className="gap-0 sm:inset-x-auto sm:left-1/2 sm:w-full sm:max-w-md sm:-translate-x-1/2 sm:rounded-t-xl">
        <SheetHeader>
          <SheetTitle>Unlock more trip searches</SheetTitle>
          <SheetDescription className="mt-2">
            You&apos;ve used all {FREE_TRIP_SEARCHES} complimentary trip searches. A {fee} service fee unlocks unlimited planning for this page session.
          </SheetDescription>
          <p className="mt-2 text-sm text-muted-foreground">This is a simulation. No actual payment is processed.</p>
        </SheetHeader>
        <SheetFooter className="flex-row justify-end">
          <SheetClose asChild>
            <Button type="button" variant="outline">Cancel</Button>
          </SheetClose>
          <Button type="button" onClick={onConfirm}>Simulate payment · {fee}</Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
