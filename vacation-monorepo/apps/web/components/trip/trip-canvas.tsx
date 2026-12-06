"use client";

import type { ReactNode } from "react";
import { Circle, CircleCheck, CloudRain, Database, Info, LoaderCircle, Sun } from "lucide-react";
import { isWithinForecastHorizon, type TripWorkspaceState } from "@vacation/contracts";
import { ActivitiesCard } from "@/components/activities-card";
import { FlightCard } from "@/components/flight-card";
import type { SlotCardProps } from "@/components/slot-card";
import { StayCard } from "@/components/stay-card";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import type { SlotKey, StatusStep, TripWorkspaceApi } from "@/hooks/use-trip-workspace";
import { formatDateRange, formatMoney, nightsBetween } from "@/lib/workspace-ops";
import { cn } from "@/lib/utils";
import { tripCanvas as styles } from "@/styles/trip.styles";

function BudgetSummary({ workspace }: { workspace: TripWorkspaceState }) {
  const { pricing, intent } = workspace;
  const { target, hardMax } = intent.budget;
  const scale = Math.max(hardMax ?? 0, target ?? 0, pricing.grandTotal) || 1;
  const pct = (value: number) => `${Math.min(100, (value / scale) * 100)}%`;
  const money = (value: number) => formatMoney(value, pricing.currency);

  return (
    <Card>
      <CardContent className={styles.budgetContent}>
        <div className={styles.budgetTop}>
          <div className={styles.budgetBreakdown}>
            <span>Flights <b className={styles.budgetValue}>{money(pricing.flightsTotal)}</b></span>
            <span>Stay <b className={styles.budgetValue}>{money(pricing.stayTotal)}</b></span>
            <span>Activities <b className={styles.budgetValue}>{money(pricing.activitiesTotal)}</b></span>
          </div>
          <div className={styles.budgetTotalWrap}>
            {pricing.remainingBudget !== undefined && (
              <span className={cn(styles.budgetRemaining, pricing.remainingBudget < 0 ? styles.budgetRemainingOver : styles.budgetRemainingUnder)}>
                {pricing.remainingBudget < 0
                  ? `${money(-pricing.remainingBudget)} over target`
                  : `${money(pricing.remainingBudget)} under target`}
              </span>
            )}
            <span className={styles.budgetTotal} data-testid="grand-total">
              {money(pricing.grandTotal)}
            </span>
          </div>
        </div>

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
          <span>{target !== undefined ? `Target ${money(target)}` : "No target"}</span>
          {hardMax !== undefined && (
            <span className={cn(!pricing.withinHardMax && styles.budgetHardMaxOver)}>
              {pricing.withinHardMax ? "Hard max" : "Over hard max"} {money(hardMax)}
            </span>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

function SearchProgress({ steps }: { steps: StatusStep[] }) {
  return (
    <Card className={styles.searchCard}>
      <CardHeader>
        <CardTitle>Planning your trip</CardTitle>
        <CardDescription>Checking every date in your window.</CardDescription>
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
        Describe the trip in the bar above and press <b>Find Best Trip</b>. You&apos;ll get the best pick plus three
        trade-offs for every part of it.
      </p>
    </div>
  );
}

function Shell({ children }: { children: ReactNode }) {
  return (
    <main className={styles.shell}>{children}</main>
  );
}

const DATA_SOURCE: Record<TripWorkspaceState["dataSource"], { label: string; hint: string }> = {
  live: { label: "Live Data", hint: "Real fares and rates from Duffel and LiteAPI" },
  sandbox: { label: "Sandbox Data", hint: "Prices from the Duffel and LiteAPI sandboxes, not bookable fares" },
  mock: { label: "Mock Data", hint: "Made-up demo data" },
};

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
}: Pick<
  TripWorkspaceApi,
  "workspace" | "isSearching" | "statusSteps" | "resyncNotice" | "resyncingSlots" | "swapFeedback"
> & {
  onSwap: TripWorkspaceApi["swapSlot"];
  onToggleLock: TripWorkspaceApi["toggleLock"];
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
              <span className={styles.headingNights}>{nights} nights</span>
            </h1>
            <p className={styles.rationale}>{workspace.windowRationale}</p>
          </div>
          <div className={styles.headerBadges}>
            <Badge variant="outline" className={styles.dataBadge} title={DATA_SOURCE[workspace.dataSource].hint}>
              <Database className={styles.dataBadgeIcon} />
              {DATA_SOURCE[workspace.dataSource].label}
            </Badge>
            {forecast && (
              <Badge variant="secondary" className={styles.weatherBadge} title={forecast.summary}>
                <WeatherIcon className={styles.weatherBadgeIcon} />
                {forecast.avgTempC}°C · {forecast.rainChancePct}% rain
              </Badge>
            )}
          </div>
        </header>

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
            />
          ))}
        </div>

        <Separator />
        <BudgetSummary workspace={workspace} />
        <p className={styles.verifiedText}>
          {{ live: "Live prices", sandbox: "Sandbox prices", mock: "Mock data" }[workspace.dataSource]} · last verified{" "}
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
