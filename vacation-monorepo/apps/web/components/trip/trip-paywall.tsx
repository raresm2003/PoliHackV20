"use client";

import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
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
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Unlock more trip searches</DialogTitle>
          <DialogDescription className="mt-2">
            You&apos;ve used all {FREE_TRIP_SEARCHES} complimentary trip searches. A {fee} service fee unlocks unlimited planning for this page session.
          </DialogDescription>
          <p className="mt-2 text-sm text-muted-foreground">This is a simulation. No actual payment is processed.</p>
        </DialogHeader>
        <DialogFooter>
          <DialogClose asChild>
            <Button type="button" variant="outline">Cancel</Button>
          </DialogClose>
          <Button type="button" onClick={onConfirm}>Simulate payment · {fee}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
