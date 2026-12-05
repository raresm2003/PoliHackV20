"use client";

import type { ReactNode } from "react";
import { Circle, CircleCheck, CloudRain, Database, Info, LoaderCircle, Sun } from "lucide-react";
import type { TripWorkspaceState } from "@vacation/contracts";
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

function BudgetSummary({ workspace }: { workspace: TripWorkspaceState }) {
  const { pricing, intent } = workspace;
  const { target, hardMax } = intent.budget;
  const scale = Math.max(hardMax ?? 0, target ?? 0, pricing.grandTotal) || 1;
  const pct = (value: number) => `${Math.min(100, (value / scale) * 100)}%`;
  const money = (value: number) => formatMoney(value, pricing.currency);

  return (
    <Card>
      <CardContent className="flex flex-col gap-4">
        <div className="flex flex-wrap items-baseline justify-between gap-4">
          <div className="flex items-baseline gap-6 text-sm text-muted-foreground">
            <span>Flights <b className="text-foreground tabular-nums">{money(pricing.flightsTotal)}</b></span>
            <span>Stay <b className="text-foreground tabular-nums">{money(pricing.stayTotal)}</b></span>
            <span>Activities <b className="text-foreground tabular-nums">{money(pricing.activitiesTotal)}</b></span>
          </div>
          <div className="flex items-baseline gap-3">
            {pricing.remainingBudget !== undefined && (
              <span className={cn("text-sm", pricing.remainingBudget < 0 ? "text-destructive" : "text-muted-foreground")}>
                {pricing.remainingBudget < 0
                  ? `${money(-pricing.remainingBudget)} over target`
                  : `${money(pricing.remainingBudget)} under target`}
              </span>
            )}
            <span className="text-2xl font-semibold tabular-nums" data-testid="grand-total">
              {money(pricing.grandTotal)}
            </span>
          </div>
        </div>

        <div className="relative h-2 rounded-full bg-muted">
          <div
            className={cn("h-full rounded-full transition-[width]", pricing.withinHardMax ? "bg-primary" : "bg-destructive")}
            style={{ width: pct(pricing.grandTotal) }}
          />
          {target !== undefined && (
            <span className="absolute -top-1 h-4 w-0.5 rounded bg-foreground/60" style={{ left: pct(target) }} />
          )}
        </div>
        <div className="flex justify-between text-xs text-muted-foreground">
          <span>{target !== undefined ? `Target ${money(target)}` : "No target"}</span>
          {hardMax !== undefined && (
            <span className={cn(!pricing.withinHardMax && "font-medium text-destructive")}>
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
    <Card className="mx-auto mt-16 w-full max-w-md">
      <CardHeader>
        <CardTitle>Planning your trip</CardTitle>
        <CardDescription>Checking every date in your window.</CardDescription>
      </CardHeader>
      <CardContent>
        <ol className="flex flex-col gap-3">
          {steps.map((step) => (
            <li
              key={step.id}
              className={cn("flex items-center gap-2.5 text-sm", step.status === "pending" && "text-muted-foreground")}
            >
              {step.status === "done" ? (
                <CircleCheck className="size-4 text-primary" />
              ) : step.status === "running" ? (
                <LoaderCircle className="size-4 animate-spin" />
              ) : (
                <Circle className="size-4" />
              )}
              {step.label}
            </li>
          ))}
        </ol>
      </CardContent>
    </Card>
  );
}

function EmptyState() {
  return (
    <div className="mx-auto mt-24 flex max-w-sm flex-col items-center gap-2 text-center">
      <Sun className="size-8 text-primary" />
      <h2 className="font-heading text-lg font-semibold">Where should we go?</h2>
      <p className="text-sm text-muted-foreground">
        Describe the trip in the bar above and press <b>Find Best Trip</b>. You&apos;ll get the best pick plus three
        trade-offs for every part of it.
      </p>
    </div>
  );
}

function Shell({ children }: { children: ReactNode }) {
  return (
    <main className="@container min-h-0 min-w-0 flex-1 overflow-y-auto bg-muted/30 px-4 py-5 sm:px-6">{children}</main>
  );
}

const DATA_SOURCE: Record<TripWorkspaceState["dataSource"], { label: string; hint: string }> = {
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
        <EmptyState />
      </Shell>
    );
  }

  const { selectedDates, weatherSummary, slots, pricing } = workspace;
  const nights = nightsBetween(selectedDates.start, selectedDates.end);
  const WeatherIcon = weatherSummary.rainChancePct >= 40 ? CloudRain : Sun;
  const busy = resyncingSlots.length > 0;

  return (
    <Shell>
      <div className="mx-auto flex max-w-6xl flex-col gap-5">
        <header aria-label="Trip summary" className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex flex-col gap-1">
            <h1 className="font-heading text-2xl font-semibold">
              {slots.flight.selected.destinationIata} · {formatDateRange(selectedDates.start, selectedDates.end)}
              <span className="ml-2 text-base font-normal text-muted-foreground">{nights} nights</span>
            </h1>
            <p className="max-w-2xl text-sm text-muted-foreground">{workspace.windowRationale}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="outline" className="h-auto gap-1.5 px-2.5 py-1 text-sm" title={DATA_SOURCE[workspace.dataSource].hint}>
              <Database className="size-4" />
              {DATA_SOURCE[workspace.dataSource].label}
            </Badge>
            <Badge variant="secondary" className="h-auto gap-1.5 px-2.5 py-1 text-sm">
              <WeatherIcon className="size-4" />
              {weatherSummary.avgTempC}°C · {weatherSummary.rainChancePct}% rain
            </Badge>
          </div>
        </header>

        {resyncNotice && (
          <div
            role="status"
            className="flex items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-sm"
          >
            {busy ? (
              <LoaderCircle className="size-4 shrink-0 animate-spin text-amber-600" />
            ) : (
              <Info className="size-4 shrink-0 text-amber-600" />
            )}
            {resyncNotice}
          </div>
        )}

        {/* Sized by the canvas, not the viewport: the copilot rail takes 380px when open. */}
        <div className="grid grid-cols-1 items-start gap-5 @2xl:grid-cols-2 @4xl:grid-cols-3">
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
        <p className="text-xs text-muted-foreground">
          {workspace.dataSource === "mock" ? "Mock data" : "Sandbox prices"} · last verified{" "}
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
