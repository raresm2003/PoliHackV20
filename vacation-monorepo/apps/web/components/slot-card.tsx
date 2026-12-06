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
  /** Micro-badge text after a swap in this slot, e.g. "Instant swap (0ms · no LLM)". */
  feedback: string | null;
  onSwap: (alternativeId: string) => void;
  onToggleLock: () => void;
  /** Pins or unpins one activity (ActivitiesCard only). */
  onToggleActivityLock?: (activityId: string) => void;
}

export function SlotCard({
  icon: Icon,
  label,
  title,
  locked,
  resyncing,
  feedback,
  onToggleLock,
  children,
  tray,
}: {
  icon: LucideIcon;
  /** Slot name shown above the title: "Flight", "Stay", "Activities". */
  label: string;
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
          {label}
          {locked && (
            <Badge className={styles.lockedBadge}>
              <Pin />
              Locked
            </Badge>
          )}
        </CardDescription>
        <CardTitle className={styles.title}>{title}</CardTitle>
        {onToggleLock && (
          <CardAction>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant={locked ? "default" : "ghost"}
                  size="icon-sm"
                  onClick={onToggleLock}
                  aria-pressed={locked}
                  aria-label={locked ? `Unlock ${label}` : `Lock ${label}`}
                >
                  {locked ? <Lock /> : <LockOpen />}
                </Button>
              </TooltipTrigger>
              <TooltipContent>
                {locked
                  ? "Locked: swaps and the copilot leave this as is"
                  : "Lock to keep this pick"}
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
            Re-syncing to new dates…
          </span>
        </div>
      )}
    </Card>
  );
}
