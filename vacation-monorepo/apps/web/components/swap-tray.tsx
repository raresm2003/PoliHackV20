"use client";

import { useId, useState } from "react";
import { ArrowLeftRight, CalendarClock, ChevronDown, TriangleAlert } from "lucide-react";
import type { TradeoffArchetype, TripWorkspaceState } from "@vacation/contracts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { formatDelta, formatMoney, tradeoffDescription } from "@/lib/workspace-ops";
import { cn } from "@/lib/utils";

/** One alternative as the tray shows it, whatever the slot's option type. */
export interface TrayAlternative {
  id: string;
  archetype: TradeoffArchetype;
  tradeoffLabel: string;
  priceDelta: number;
  title: string;
  detail: string;
  price: number;
  /** Flights only: this option moves the trip off `selectedDates`. */
  changesDates?: boolean;
}

export const ARCHETYPES: Record<TradeoffArchetype, { label: string; className: string }> = {
  value: {
    label: "Value Pick",
    className: "bg-emerald-500/12 text-emerald-700 dark:text-emerald-400",
  },
  comfort: {
    label: "Comfort Upgrade",
    className: "bg-violet-500/12 text-violet-700 dark:text-violet-400",
  },
  wildcard: {
    label: "Wildcard",
    className: "bg-amber-500/15 text-amber-700 dark:text-amber-400",
  },
};

/** Would choosing this alternative push the trip past the hard cap? */
export function exceedsHardMax(workspace: TripWorkspaceState, priceDelta: number): boolean {
  const { hardMax } = workspace.intent.budget;
  return hardMax !== undefined && workspace.pricing.grandTotal + priceDelta > hardMax;
}

export function SwapTray({
  slotName,
  alternatives,
  workspace,
  locked,
  busy,
  onSwap,
}: {
  /** e.g. "flight", used in labels. */
  slotName: string;
  alternatives: TrayAlternative[];
  workspace: TripWorkspaceState;
  locked: boolean;
  /** A resync is running; swaps wait until it finishes. */
  busy: boolean;
  onSwap: (alternativeId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const currency = workspace.pricing.currency;
  const count = alternatives.length;
  if (count === 0) return null;

  const blockedReason = locked ? "Unlock slot to swap" : busy ? "Wait for the re-sync to finish" : null;

  return (
    <div className="border-t">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-controls={panelId}
        className="flex w-full items-center justify-between px-4 py-2.5 text-sm font-medium transition-colors hover:bg-muted/60 focus-visible:bg-muted/60 focus-visible:outline-none"
      >
        <span className="flex items-center gap-1.5">
          <ArrowLeftRight className="size-3.5 text-muted-foreground" />
          Compare {count} alternative{count === 1 ? "" : "s"}
        </span>
        <ChevronDown className={cn("size-4 text-muted-foreground transition-transform", open && "rotate-180")} />
      </button>

      {open && (
        <ul id={panelId} className="flex flex-col gap-2 px-3 pb-3 animate-in fade-in slide-in-from-top-1">
          {alternatives.map((alt) => {
            const archetype = ARCHETYPES[alt.archetype];
            const overCap = exceedsHardMax(workspace, alt.priceDelta);
            return (
              <li key={alt.id} className="flex flex-col gap-2 rounded-lg border bg-background p-3">
                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge className={cn("font-semibold", archetype.className)}>{archetype.label}</Badge>
                  <Badge
                    variant="outline"
                    className={cn(
                      "tabular-nums",
                      alt.priceDelta < 0 && "border-emerald-500/30 text-emerald-700 dark:text-emerald-400",
                      alt.priceDelta > 0 && "border-foreground/20"
                    )}
                    aria-label={`Price change ${formatDelta(alt.priceDelta, currency)}`}
                  >
                    {formatDelta(alt.priceDelta, currency)}
                  </Badge>
                  {overCap && (
                    <Badge variant="destructive">
                      <TriangleAlert />
                      Over hard max
                    </Badge>
                  )}
                  {alt.changesDates && (
                    <Badge className="bg-sky-500/12 text-sky-700 dark:text-sky-400">
                      <CalendarClock />
                      Different dates · re-syncs hotel
                    </Badge>
                  )}
                </div>

                <span className="w-fit max-w-full rounded-full bg-muted px-2.5 py-0.5 text-xs font-medium">
                  {tradeoffDescription(alt.tradeoffLabel)}
                </span>

                <div className="flex items-end justify-between gap-3">
                  <div className="flex min-w-0 flex-col">
                    <span className="truncate text-sm font-medium">{alt.title}</span>
                    <span className="truncate text-xs text-muted-foreground">{alt.detail}</span>
                  </div>
                  <span className="shrink-0 text-sm font-semibold tabular-nums">{formatMoney(alt.price, currency)}</span>
                </div>

                {blockedReason ? (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      {/* Disabled buttons get no pointer events, so the span carries the tooltip. */}
                      <span tabIndex={0} className="w-full rounded-md focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
                        <Button
                          size="sm"
                          variant="secondary"
                          disabled
                          className="w-full"
                          aria-label={`Swap ${slotName} to ${alt.title}`}
                        >
                          Swap to this
                        </Button>
                      </span>
                    </TooltipTrigger>
                    <TooltipContent>{blockedReason}</TooltipContent>
                  </Tooltip>
                ) : (
                  <Button
                    size="sm"
                    variant="secondary"
                    className="w-full"
                    onClick={() => onSwap(alt.id)}
                    aria-label={`Swap ${slotName} to ${alt.title}`}
                  >
                    Swap to this
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
