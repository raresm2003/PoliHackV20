"use client";

import type { ReactNode } from "react";
import {
  LoaderCircle,
  Lock,
  LockOpen,
  Pin,
  Zap,
  type LucideIcon,
} from "lucide-react";
import type { TripWorkspaceState } from "@vacation/contracts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { slotCard as styles } from "@/styles/trip.styles";

/** Props shared by FlightCard, StayCard and ActivitiesCard. */
export interface SlotCardProps {
  workspace: TripWorkspaceState;
  /** This slot is being rebuilt after a flight changed the dates. */
  resyncing: boolean;
  /** Some resync is running, so swaps are paused everywhere. */
  busy: boolean;
  /** Micro-badge text after a swap in this slot, e.g. "Updated". */
  feedback: string | null;
  onSwap: (alternativeId: string) => void;
  onToggleLock: () => void;
  /** Pins or unpins one activity (ActivitiesCard only). */
  onToggleActivityLock?: (activityId: string) => void;
}

export function SlotCard({
  icon: Icon,
  step,
  label,
  hint,
  title,
  locked,
  resyncing,
  feedback,
  onToggleLock,
  children,
  tray,
}: {
  icon: LucideIcon;
  /** Position in the booking flow, shown as "Step 1 · Flight". */
  step?: number;
  /** Slot name shown above the title: "Flight", "Stay", "Activities". */
  label: string;
  /** One plain sentence under the title saying what to do with this card. */
  hint?: string;
  title: string;
  locked: boolean;
  resyncing: boolean;
  feedback: string | null;
  /** Omit to show no lock button (the card can't be locked). */
  onToggleLock?: () => void;
  /** Detail lines beside the title on wide canvases. */
  children?: ReactNode;
  /** Full-width row under the header: the swap tray, or a card's own list. */
  tray: ReactNode;
}) {
  return (
    <Card
      data-testid={`slot-card-${label.toLowerCase()}`}
      data-locked={locked || undefined}
      aria-busy={resyncing || undefined}
      className={cn(styles.card, locked && styles.cardLocked)}
    >
      <CardHeader>
        <CardDescription className={styles.description}>
          <Icon className={styles.descriptionIcon} />
          {step !== undefined && <span className={styles.step}>Step {step}</span>}
          {label}
          {locked && (
            <Badge className={styles.lockedBadge}>
              <Pin />
              Locked in
            </Badge>
          )}
        </CardDescription>
        <CardTitle className={styles.title}>{title}</CardTitle>
        {hint && <p className={styles.hint}>{hint}</p>}
        {onToggleLock && (
          <CardAction>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant={locked ? "default" : "outline"}
                  size="sm"
                  className={styles.lockButton}
                  onClick={onToggleLock}
                  aria-pressed={locked}
                  aria-label={locked ? `Unlock ${label}` : `Lock ${label}`}
                >
                  {locked ? <Lock /> : <LockOpen />}
                  {locked ? "Locked in" : "Lock in"}
                </Button>
              </TooltipTrigger>
              <TooltipContent>
                {locked
                  ? "This pick is kept for booking. Click to unlock and change it."
                  : "Happy with this? Lock it in to keep it and book it."}
              </TooltipContent>
            </Tooltip>
          </CardAction>
        )}
      </CardHeader>

      {(children || feedback) && (
        <CardContent className={styles.content}>
          {children}
          {feedback && (
            <span key={feedback} className={styles.feedback}>
              <Zap className={styles.feedbackIcon} />
              {feedback}
            </span>
          )}
        </CardContent>
      )}

      {tray}

      {resyncing && (
        <div className={styles.resyncOverlay}>
          <span className={styles.resyncBadge}>
            <LoaderCircle className={styles.resyncSpinner} />
            Updating to your new dates…
          </span>
        </div>
      )}
    </Card>
  );
}
