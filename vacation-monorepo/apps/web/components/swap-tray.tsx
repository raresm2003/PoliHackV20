"use client";

import { useId, useState } from "react";
import { ArrowLeftRight, CalendarClock, ChevronDown, TriangleAlert } from "lucide-react";
import type { TradeoffArchetype, TripWorkspaceState } from "@vacation/contracts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { formatDelta, formatMoney, tradeoffDescription } from "@/lib/workspace-ops";
import { cn } from "@/lib/utils";
import { archetype as archetypeStyles, swapTray as styles } from "@/styles/trip.styles";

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
    className: archetypeStyles.value,
  },
  comfort: {
    label: "Comfort Upgrade",
    className: archetypeStyles.comfort,
  },
  wildcard: {
    label: "Wildcard",
    className: archetypeStyles.wildcard,
  },
};

/** "€160 cheaper" / "€40 more" / "Same price": reads without decoding a sign. */
function priceChangeText(delta: number, currency: string): string {
  if (delta === 0) return "Same price";
  const amount = formatMoney(Math.abs(delta), currency);
  return delta < 0 ? `${amount} cheaper` : `${amount} more`;
}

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

  const blockedReason = locked
    ? `Your ${slotName} is locked in. Unlock it to choose another.`
    : busy
      ? "Hold on, we're updating your trip"
      : null;

  return (
    <div className={styles.root}>
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-controls={panelId}
        className={styles.trigger}
      >
        <span className={styles.triggerLabel}>
          <ArrowLeftRight className={styles.triggerIcon} />
          {open ? "Hide" : "See"} {count} other option{count === 1 ? "" : "s"}
        </span>
        <ChevronDown className={cn(styles.chevron, open && styles.chevronOpen)} />
      </button>

      {open && (
        <ul id={panelId} className={styles.list}>
          {alternatives.map((alt) => {
            const archetype = ARCHETYPES[alt.archetype];
            const overCap = exceedsHardMax(workspace, alt.priceDelta);
            return (
              <li key={alt.id} className={styles.item}>
                <div className={styles.badges}>
                  <Badge className={cn(styles.archetypeBadge, archetype.className)}>{archetype.label}</Badge>
                  <Badge
                    variant="outline"
                    className={cn(
                      styles.deltaBadge,
                      alt.priceDelta < 0 && styles.deltaNegative,
                      alt.priceDelta > 0 && styles.deltaPositive
                    )}
                    aria-label={`Price change ${formatDelta(alt.priceDelta, currency)}`}
                  >
                    {priceChangeText(alt.priceDelta, currency)}
                  </Badge>
                  {overCap && (
                    <Badge variant="destructive">
                      <TriangleAlert />
                      Over your max budget
                    </Badge>
                  )}
                  {alt.changesDates && (
                    <Badge className={styles.datesBadge}>
                      <CalendarClock />
                      Different dates · stay will update
                    </Badge>
                  )}
                </div>

                <span className={styles.tradeoffPill}>
                  {tradeoffDescription(alt.tradeoffLabel)}
                </span>

                <div className={styles.detailRow}>
                  <div className={styles.detailText}>
                    <span className={styles.detailTitle}>{alt.title}</span>
                    <span className={styles.detailSub}>{alt.detail}</span>
                  </div>
                  <span className={styles.detailPrice}>{formatMoney(alt.price, currency)}</span>
                </div>

                {blockedReason ? (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <span tabIndex={0} className={styles.disabledWrap}>
                        <Button
                          size="sm"
                          variant="secondary"
                          disabled
                          className={styles.swapButton}
                          aria-label={`Swap ${slotName} to ${alt.title}`}
                        >
                          Choose this instead
                        </Button>
                      </span>
                    </TooltipTrigger>
                    <TooltipContent>{blockedReason}</TooltipContent>
                  </Tooltip>
                ) : (
                  <Button
                    size="sm"
                    variant="secondary"
                    className={styles.swapButton}
                    onClick={() => onSwap(alt.id)}
                    aria-label={`Swap ${slotName} to ${alt.title}`}
                  >
                    Choose this instead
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
