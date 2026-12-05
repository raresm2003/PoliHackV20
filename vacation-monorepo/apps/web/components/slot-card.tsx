"use client";

import type { ReactNode } from "react";
import { LoaderCircle, Lock, LockOpen, Pin, Zap, type LucideIcon } from "lucide-react";
import type { TripWorkspaceState } from "@vacation/contracts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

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
  onToggleLock: () => void;
  children: ReactNode;
  tray: ReactNode;
}) {
  return (
    <Card
      data-testid={`slot-card-${label.toLowerCase()}`}
      data-locked={locked || undefined}
      aria-busy={resyncing || undefined}
      className={cn(
        "relative gap-3 pb-0 transition-shadow",
        locked && "bg-primary/[0.03] ring-2 ring-primary shadow-[0_0_0_6px] shadow-primary/10"
      )}
    >
      <CardHeader>
        <CardDescription className="flex flex-wrap items-center gap-1.5">
          <Icon className="size-3.5" />
          {label}
          {locked && (
            <Badge className="h-5 gap-1 bg-primary text-primary-foreground">
              <Pin />
              Locked
            </Badge>
          )}
        </CardDescription>
        <CardTitle className="leading-snug">{title}</CardTitle>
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
              {locked ? "Locked: swaps and the copilot leave this as is" : "Lock to keep this pick"}
            </TooltipContent>
          </Tooltip>
        </CardAction>
      </CardHeader>

      <CardContent className="flex flex-col gap-2">
        {children}
        {feedback && (
          <span
            key={feedback}
            className="flex w-fit items-center gap-1 rounded-full bg-muted px-2 py-0.5 font-mono text-[10px] text-muted-foreground animate-in fade-in zoom-in-95"
          >
            <Zap className="size-3 text-amber-500" />
            {feedback}
          </span>
        )}
      </CardContent>

      {tray}

      {resyncing && (
        <div className="absolute inset-0 flex items-center justify-center bg-background/75 backdrop-blur-[1px] animate-in fade-in">
          <span className="flex items-center gap-2 rounded-full border bg-background px-3 py-1.5 text-xs font-medium shadow-sm">
            <LoaderCircle className="size-3.5 animate-spin" />
            Re-syncing to new dates…
          </span>
        </div>
      )}
    </Card>
  );
}
