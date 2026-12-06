"use client";

import { useState, type ReactNode } from "react";
import { ArrowLeftRight, Circle, CircleCheck, CloudRain, Info, LoaderCircle, Lock, Search, Sun, TrainFront } from "lucide-react";
import { isCheckoutReady, isWithinForecastHorizon, type TripWorkspaceState } from "@vacation/contracts";
import { ActivitiesCard } from "@/components/activities-card";
import { FlightCard } from "@/components/flight-card";
import type { SlotCardProps } from "@/components/slot-card";
import { StayCard } from "@/components/stay-card";
import { SERVICE_FEE_LABEL, TripCheckout, checkoutItems } from "@/components/trip/trip-checkout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import type { SlotKey, StatusStep, TripWorkspaceApi } from "@/hooks/use-trip-workspace";
import { formatDateRange, formatMoney, nightsBetween } from "@/lib/workspace-ops";
import { cn } from "@/lib/utils";
import { tripCanvas as styles } from "@/styles/trip.styles";

/**
 * What the traveller is actually booking: the flight, the stay and only the
 * activities they locked, so the budget bar moves as soon as one is picked.
 */
function bookedPricing(workspace: TripWorkspaceState) {
  const { pricing, intent } = workspace;
  const { activities, serviceFee, total } = checkoutItems(workspace);
  const round = (value: number) => Math.round(value * 100) / 100;
  const activitiesTotal = round(activities.reduce((sum, item) => sum + item.estimatedPrice, 0));
  const grandTotal = round(total);
  const { target, hardMax } = intent.budget;
  const reference = target ?? hardMax;
  return {
    ...pricing,
    activitiesTotal,
    serviceFee: round(serviceFee),
    grandTotal,
    remainingBudget: reference !== undefined ? round(reference - grandTotal) : undefined,
    withinHardMax: hardMax !== undefined ? grandTotal <= hardMax : true,
  };
}

function BudgetSummary({ workspace }: { workspace: TripWorkspaceState }) {
  const { intent } = workspace;
  const pricing = bookedPricing(workspace);
  const { target, hardMax } = intent.budget;
  const scale = Math.max(hardMax ?? 0, target ?? 0, pricing.grandTotal) || 1;
  const pct = (value: number) => `${Math.min(100, (value / scale) * 100)}%`;
  const money = (value: number) => formatMoney(value, pricing.currency);
  const lines = [
    { label: "Flight", value: pricing.flightsTotal },
    { label: "Stay", value: pricing.stayTotal },
    { label: "Activities", value: pricing.activitiesTotal },
    { label: SERVICE_FEE_LABEL, value: pricing.serviceFee },
  ];

  return (
    <Card>
      <CardContent className={styles.budgetContent}>
        <div className={styles.budgetTop}>
          <div className={styles.budgetIntro}>
            <h2 className={styles.budgetHeading}>What this trip costs</h2>
            <p className={styles.budgetSub}>Activities count only once you add them.</p>
          </div>
          <div className={styles.budgetTotalWrap}>
            <span className={styles.budgetTotalLabel}>Total</span>
            <span className={styles.budgetTotal} data-testid="grand-total">
              {money(pricing.grandTotal)}
            </span>
          </div>
        </div>

        <dl className={styles.budgetBreakdown}>
          {lines.map((line) => (
            <div key={line.label} className={styles.budgetLine}>
              <dt>{line.label}</dt>
              <dd className={styles.budgetValue}>{money(line.value)}</dd>
            </div>
          ))}
        </dl>

        {(target !== undefined || hardMax !== undefined) && (
          <>
            <div className={styles.budgetBar}>
              <div
                className={pricing.withinHardMax ? styles.budgetBarFillOk : styles.budgetBarFillOver}
                style={{ width: pct(pricing.grandTotal) }}
              />
              {target !== undefined && (
                <span className={styles.budgetTargetMark} style={{ left: pct(target) }} />
              )}
            </div>
            <div className={styles.budgetFooter}>
              {pricing.remainingBudget !== undefined ? (
                <span className={cn(pricing.remainingBudget < 0 ? styles.budgetRemainingOver : styles.budgetRemainingUnder)}>
                  {pricing.remainingBudget < 0
                    ? `${money(-pricing.remainingBudget)} over your ${target !== undefined ? "budget" : "maximum"}`
                    : `${money(pricing.remainingBudget)} left in your ${target !== undefined ? "budget" : "maximum"}`}
                </span>
              ) : (
                <span />
              )}
              <span className={styles.budgetLimits}>
                {target !== undefined && <span>Your budget {money(target)}</span>}
                {hardMax !== undefined && (
                  <span className={cn(!pricing.withinHardMax && styles.budgetHardMaxOver)}>
                    {pricing.withinHardMax ? "Maximum" : "Over your maximum of"} {money(hardMax)}
                  </span>
                )}
              </span>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}

/** Locking the flight and stay unlocks checkout; locked activities ride along. */
function CheckoutBar({ workspace }: { workspace: TripWorkspaceState }) {
  const [open, setOpen] = useState(false);
  const ready = isCheckoutReady(workspace);
  const { flight, accommodation } = workspace.slots;

  if (!ready) {
    const steps = [
      { label: "Flight", done: flight.locked },
      { label: "Stay", done: accommodation.locked },
    ];
    return (
      <div className={styles.checkoutBar}>
        <div className={styles.checkoutChecklistWrap}>
          <span className={styles.checkoutTextReady}>Ready to book? Lock in these first:</span>
          <ul className={styles.checkoutChecklist}>
            {steps.map((step) => (
              <li key={step.label} className={cn(styles.checkoutStep, step.done && styles.checkoutStepDone)}>
                {step.done ? <CircleCheck className="size-4" /> : <Circle className="size-4" />}
                {step.label}
                {step.done ? " locked in" : ""}
              </li>
            ))}
          </ul>
        </div>
        <Button type="button" className={styles.checkoutButton} disabled>
          <Lock />
          Book trip
        </Button>
      </div>
    );
  }

  const { activities, total } = checkoutItems(workspace);
  return (
    <div className={styles.checkoutBar}>
      <span className={styles.checkoutTextReady}>
        <CircleCheck className="mr-2 inline size-4 align-[-3px] text-success" />
        All set: flight and stay locked in{activities.length > 0 ? `, plus ${activities.length} ${activities.length === 1 ? "activity" : "activities"}` : ""}.
      </span>
      <Button type="button" className={styles.checkoutButton} onClick={() => setOpen(true)}>
        Book trip · {formatMoney(total, workspace.pricing.currency)}
      </Button>
      <TripCheckout workspace={workspace} open={open} onOpenChange={setOpen} />
    </div>
  );
}

function SearchProgress({ steps }: { steps: StatusStep[] }) {
  return (
    <Card className={styles.searchCard}>
      <CardHeader>
        <CardTitle>Planning your trip</CardTitle>
        <CardDescription>We&apos;re checking every possible date to find you the best deal. This takes a few seconds.</CardDescription>
      </CardHeader>
      <CardContent>
        <ol className={styles.searchList}>
          {steps.map((step) => (
            <li
              key={step.id}
              className={cn(styles.searchStep, step.status === "pending" && styles.searchStepPending)}
            >
              {step.status === "done" ? (
                <CircleCheck className={styles.searchStepDoneIcon} />
              ) : step.status === "running" ? (
                <LoaderCircle className={styles.searchStepRunningIcon} />
              ) : (
                <Circle className={styles.searchStepPendingIcon} />
              )}
              {step.label}
            </li>
          ))}
        </ol>
      </CardContent>
    </Card>
  );
}

const HOW_IT_WORKS = [
  {
    icon: Search,
    title: "Tell us your trip",
    text: "Fill in where you're leaving from, where and when you'd like to go, and your budget. Or pick one of the examples.",
  },
  {
    icon: ArrowLeftRight,
    title: "Compare and choose",
    text: "We pick the best flight, stay and things to do. Not quite right? Each one has other options to choose from.",
  },
  {
    icon: Lock,
    title: "Lock in and book",
    text: "Lock in the flight and stay you like, add any activities, and book everything in one go.",
  },
];

function EmptyState({ notice }: { notice: string | null }) {
  return (
    <div className={styles.empty}>
      {notice && (
        <div role="status" className={styles.resyncNotice}>
          <Info className={styles.resyncNoticeDoneIcon} />
          {notice}
        </div>
      )}
      <Sun className={styles.emptyIcon} />
      <h2 className={styles.emptyHeading}>Where should we go?</h2>
      <p className={styles.emptyText}>
        Plan your whole trip in a minute. Fill in the bar above and press <b>Find Best Trip</b>.
      </p>
      <ol className={styles.howList} aria-label="How it works">
        {HOW_IT_WORKS.map((item, index) => (
          <li key={item.title} className={styles.howItem}>
            <span className={styles.howIcon}>
              <item.icon className="size-5" />
            </span>
            <span className={styles.howStep}>Step {index + 1}</span>
            <span className={styles.howTitle}>{item.title}</span>
            <span className={styles.howText}>{item.text}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

function Shell({ children }: { children: ReactNode }) {
  return (
    <main className={styles.shell}>{children}</main>
  );
}

const SLOT_CARDS: Array<{ slot: SlotKey; Card: (props: SlotCardProps) => ReactNode }> = [
  { slot: "flight", Card: FlightCard },
  { slot: "accommodation", Card: StayCard },
  { slot: "activities", Card: ActivitiesCard },
];

export function TripCanvas({
  workspace,
  isSearching,
  statusSteps,
  resyncNotice,
  resyncingSlots,
  swapFeedback,
  onSwap,
  onToggleLock,
  onToggleActivityLock,
}: Pick<
  TripWorkspaceApi,
  "workspace" | "isSearching" | "statusSteps" | "resyncNotice" | "resyncingSlots" | "swapFeedback"
> & {
  onSwap: TripWorkspaceApi["swapSlot"];
  onToggleLock: TripWorkspaceApi["toggleLock"];
  onToggleActivityLock: TripWorkspaceApi["toggleActivityLock"];
}) {
  if (isSearching && statusSteps.length > 0) {
    return (
      <Shell>
        <SearchProgress steps={statusSteps} />
      </Shell>
    );
  }
  if (!workspace) {
    return (
      <Shell>
        <EmptyState notice={resyncNotice} />
      </Shell>
    );
  }

  const { selectedDates, weatherSummary, slots, pricing } = workspace;
  const nights = nightsBetween(selectedDates.start, selectedDates.end);
  // Forecasts more than 2 weeks out are not reliable, so none is shown.
  const forecast =
    weatherSummary && isWithinForecastHorizon(selectedDates.start) ? weatherSummary : undefined;
  const WeatherIcon = forecast && forecast.rainChancePct >= 40 ? CloudRain : Sun;
  const busy = resyncingSlots.length > 0;

  return (
    <Shell>
      <div className={styles.canvasWrap}>
        <header aria-label="Trip summary" className={styles.header}>
          <div className={styles.headerLeft}>
            <h1 className={styles.heading}>
              {workspace.destinationCity ?? slots.flight.selected.destinationIata} · {formatDateRange(selectedDates.start, selectedDates.end)}
              <span className={styles.headingNights}>{nights} {nights === 1 ? "night" : "nights"}</span>
            </h1>
            <p className={styles.rationale}>{workspace.windowRationale}</p>
          </div>
          <div className={styles.headerBadges}>
            {forecast && (
              <Badge variant="secondary" className={styles.weatherBadge} title={forecast.summary}>
                <WeatherIcon className={styles.weatherBadgeIcon} />
                Around {forecast.avgTempC}°C · {forecast.rainChancePct}% chance of rain
              </Badge>
            )}
          </div>
        </header>

        {workspace.groundTransfer && (
          <div role="note" className={styles.groundNotice}>
            <TrainFront className={styles.groundNoticeIcon} />
            <span>
              {workspace.groundTransfer.destinationCity} has no airport of its own. The nearest is{" "}
              <b>{workspace.groundTransfer.airportCity} ({workspace.groundTransfer.airportIata})</b>, about{" "}
              {workspace.groundTransfer.distanceKm} km away, so you&apos;ll need to catch a train or bus, or rent a car,
              to finish the trip.
            </span>
          </div>
        )}

        {resyncNotice && (
          <div role="status" className={styles.resyncNotice}>
            {busy ? (
              <LoaderCircle className={styles.resyncNoticeIcon} />
            ) : (
              <Info className={styles.resyncNoticeDoneIcon} />
            )}
            {resyncNotice}
          </div>
        )}

        <div className={styles.grid}>
          {SLOT_CARDS.map(({ slot, Card: SlotCardComponent }) => (
            <SlotCardComponent
              key={slot}
              workspace={workspace}
              resyncing={resyncingSlots.includes(slot)}
              busy={busy}
              feedback={swapFeedback?.slot === slot ? swapFeedback.label : null}
              onSwap={(id) => void onSwap(slot, id)}
              onToggleLock={() => onToggleLock(slot)}
              onToggleActivityLock={onToggleActivityLock}
            />
          ))}
        </div>

        <Separator />
        <BudgetSummary workspace={workspace} />
        <CheckoutBar workspace={workspace} />
        <p className={styles.verifiedText}>
          Prices last verified{" "}
          {new Date(pricing.lastVerifiedAt).toLocaleString("en-US", {
            timeZone: "UTC",
            dateStyle: "medium",
            timeStyle: "short",
          })}{" "}
          UTC
        </p>
      </div>
    </Shell>
  );
}
