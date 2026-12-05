"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { useRenderActivityMessage, type ActivityMessage } from "@copilotkit/react-core/v2";
import {
  Bot,
  Circle,
  CircleCheck,
  CloudRain,
  LoaderCircle,
  PanelRightClose,
  Pin,
  PiggyBank,
  SendHorizontal,
  Sparkles,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import type { TripWorkspaceState } from "@vacation/contracts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import type { RailMessage, SlotKey, StatusStep, TripWorkspaceApi } from "@/hooks/use-trip-workspace";
import { USE_MOCK } from "@/lib/env";
import { QUICK_ACTIONS, type RefinementKind } from "@/lib/mock-copilot";
import { cn } from "@/lib/utils";

// ---------------------------------------------------------------------------
// Open/closed state: a docked rail on lg+ (open by default), a drawer below
// (closed by default). Each keeps its own state, so resizing across the
// breakpoint never pops the drawer open over the canvas.
// ---------------------------------------------------------------------------

const DESKTOP_QUERY = "(min-width: 1024px)";

function subscribeDesktop(onChange: () => void) {
  const query = window.matchMedia(DESKTOP_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

/** True on lg+ viewports. The server render assumes desktop. */
function useIsDesktop(): boolean {
  return useSyncExternalStore(
    subscribeDesktop,
    () => window.matchMedia(DESKTOP_QUERY).matches,
    () => true
  );
}

export interface CopilotRailState {
  isDesktop: boolean;
  open: boolean;
  setOpen(open: boolean): void;
  toggle(): void;
}

export function useCopilotRail(): CopilotRailState {
  const isDesktop = useIsDesktop();
  const [desktopOpen, setDesktopOpen] = useState(true);
  const [mobileOpen, setMobileOpen] = useState(false);
  const open = isDesktop ? desktopOpen : mobileOpen;
  const setOpen = useCallback(
    (next: boolean) => (isDesktop ? setDesktopOpen(next) : setMobileOpen(next)),
    [isDesktop]
  );
  const toggle = useCallback(() => setOpen(!open), [open, setOpen]);
  return { isDesktop, open, setOpen, toggle };
}

// ---------------------------------------------------------------------------
// Pinned context
// ---------------------------------------------------------------------------

const SLOT_LABELS: Record<SlotKey, string> = {
  flight: "Flight",
  accommodation: "Stay",
  activities: "Activities",
};

function pinnedItemName(workspace: TripWorkspaceState, slot: SlotKey): string {
  const { flight, accommodation, activities } = workspace.slots;
  if (slot === "flight") return `${flight.selected.airlineName} ${flight.selected.originIata} → ${flight.selected.destinationIata}`;
  if (slot === "accommodation") return accommodation.selected.name;
  return activities.selected.name;
}

function PinnedContext({ workspace }: { workspace: TripWorkspaceState | null }) {
  const pinned = workspace
    ? (Object.keys(SLOT_LABELS) as SlotKey[]).filter((slot) => workspace.slots[slot].locked)
    : [];

  return (
    <section aria-label="Pinned context" className="flex flex-col gap-1.5 px-4 py-3">
      <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">Pinned context</h3>
      {pinned.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          {workspace
            ? "Nothing pinned. Lock a card on the canvas and I'll keep it while I re-plan the rest."
            : "Plan a trip, then lock the cards you want me to keep."}
        </p>
      ) : (
        <ul className="flex flex-wrap gap-1.5">
          {pinned.map((slot) => (
            <li key={slot} className="animate-in duration-200 fade-in-0 zoom-in-95">
              <Badge
                className="h-auto gap-1 py-1 whitespace-normal"
                title={workspace ? pinnedItemName(workspace, slot) : undefined}
              >
                <Pin className="size-3" />
                Pinned: {SLOT_LABELS[slot]} · will stay untouched
              </Badge>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Live tool activity
// ---------------------------------------------------------------------------

function StepIcon({ status }: { status: StatusStep["status"] }) {
  if (status === "done") {
    return <CircleCheck className="size-4 text-emerald-600 animate-in duration-300 zoom-in-50" />;
  }
  if (status === "running") {
    return (
      <span className="relative flex size-4 items-center justify-center">
        <span className="absolute inset-0 animate-ping rounded-full bg-primary/30" />
        <LoaderCircle className="relative size-4 animate-spin text-primary" />
      </span>
    );
  }
  return <Circle className="size-4 text-muted-foreground/50" />;
}

function ToolActivity({ steps, active }: { steps: StatusStep[]; active: boolean }) {
  const done = steps.filter((step) => step.status === "done").length;
  const running = active && steps.some((step) => step.status !== "done");

  return (
    <section aria-label="Live tool activity" className="flex flex-col gap-2 px-4 py-3">
      <div className="flex items-center justify-between">
        <h3 className="flex items-center gap-1.5 text-xs font-medium tracking-wide text-muted-foreground uppercase">
          <Wrench className="size-3" />
          Live tool activity
        </h3>
        {steps.length > 0 && (
          <span className={cn("flex items-center gap-1.5 text-xs", running ? "text-primary" : "text-muted-foreground")}>
            {running && <span className="size-1.5 animate-pulse rounded-full bg-primary" />}
            {running ? "Running" : "Done"} · {done}/{steps.length}
          </span>
        )}
      </div>

      {steps.length === 0 ? (
        <p className="text-xs text-muted-foreground">Tool calls show up here while I work.</p>
      ) : (
        <ol className="flex flex-col" aria-live="polite">
          {steps.map((step, i) => (
            <li
              key={step.id}
              data-status={step.status}
              className="relative flex gap-2.5 pb-2 animate-in duration-300 fade-in-0 slide-in-from-left-1 last:pb-0"
              style={{ animationDelay: `${i * 40}ms`, animationFillMode: "backwards" }}
            >
              {i < steps.length - 1 && (
                <span
                  aria-hidden
                  className={cn(
                    "absolute top-5 bottom-0 left-[7.5px] w-px transition-colors duration-300",
                    step.status === "done" ? "bg-emerald-600/40" : "bg-border"
                  )}
                />
              )}
              <StepIcon status={step.status} />
              <span
                className={cn(
                  "text-sm leading-4 transition-colors duration-300",
                  step.status === "pending" && "text-muted-foreground",
                  step.status === "running" && "font-medium text-foreground",
                  step.status === "done" && "text-muted-foreground"
                )}
              >
                {step.label}
                <span className="sr-only"> ({step.status})</span>
              </span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Conversation
// ---------------------------------------------------------------------------

type Turn =
  | { kind: "user"; id: string; content: string }
  | { kind: "assistant"; id: string; parts: Exclude<RailMessage, { role: "user" }>[] };

/** Consecutive assistant text and activity messages form one assistant turn. */
function groupTurns(messages: RailMessage[]): Turn[] {
  const turns: Turn[] = [];
  for (const message of messages) {
    if (message.role === "user") {
      turns.push({ kind: "user", id: message.id, content: message.content });
      continue;
    }
    const last = turns.at(-1);
    if (last?.kind === "assistant") last.parts.push(message);
    else turns.push({ kind: "assistant", id: message.id, parts: [message] });
  }
  return turns;
}

/**
 * Renders an activity message (an A2UI surface, for example) with the
 * renderers registered on the CopilotKit provider. Activity messages only
 * exist in live mode, where the provider is mounted.
 */
function LiveActivity({ activity }: { activity: ActivityMessage }) {
  const { renderActivityMessage } = useRenderActivityMessage();
  const rendered = renderActivityMessage(activity);
  return (
    rendered ?? (
      <p className="text-xs text-muted-foreground italic">
        Can&apos;t display this {activity.activityType} update here.
      </p>
    )
  );
}

function AssistantAvatar() {
  return (
    <span className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
      <Bot className="size-3.5" />
    </span>
  );
}

function TurnView({ turn }: { turn: Turn }) {
  if (turn.kind === "user") {
    return (
      <div className="max-w-[85%] self-end rounded-2xl rounded-br-md bg-primary px-3 py-2 text-sm whitespace-pre-wrap text-primary-foreground animate-in duration-200 fade-in-0 slide-in-from-bottom-1">
        {turn.content}
      </div>
    );
  }
  return (
    <div className="flex gap-2 self-stretch animate-in duration-300 fade-in-0 slide-in-from-bottom-1">
      <AssistantAvatar />
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        {turn.parts.map((part) =>
          part.role === "activity" ? (
            <div key={part.id} className="min-w-0 overflow-x-auto rounded-xl border bg-background p-2" data-activity={part.activity.activityType}>
              {USE_MOCK ? null : <LiveActivity activity={part.activity} />}
            </div>
          ) : (
            <div key={part.id} className="w-fit max-w-full rounded-2xl rounded-tl-md bg-muted px-3 py-2 text-sm whitespace-pre-wrap">
              {part.content}
            </div>
          )
        )}
      </div>
    </div>
  );
}

function Thinking() {
  return (
    <div className="flex items-center gap-2" role="status">
      <AssistantAvatar />
      <span className="flex items-center gap-1 rounded-2xl rounded-tl-md bg-muted px-3 py-2.5">
        {[0, 150, 300].map((delay) => (
          <span
            key={delay}
            className="size-1.5 animate-bounce rounded-full bg-muted-foreground/60"
            style={{ animationDelay: `${delay}ms` }}
          />
        ))}
        <span className="sr-only">Copilot is working…</span>
      </span>
    </div>
  );
}

const QUICK_ACTION_ICONS: Record<RefinementKind, LucideIcon> = {
  stay: Sparkles,
  trim: PiggyBank,
  indoor: CloudRain,
};

// ---------------------------------------------------------------------------
// Panel (shared by the docked rail and the drawer)
// ---------------------------------------------------------------------------

type RailTrip = Pick<
  TripWorkspaceApi,
  "workspace" | "messages" | "statusSteps" | "isSearching" | "isRefining" | "sendRefinement"
>;

function RailPanel({ trip, header }: { trip: RailTrip; header: ReactNode }) {
  const { workspace, messages, statusSteps, isSearching, isRefining, sendRefinement } = trip;
  const [draft, setDraft] = useState("");
  const endRef = useRef<HTMLDivElement>(null);
  const busy = isSearching || isRefining;
  const disabled = !workspace || busy;
  const turns = groupTurns(messages);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "nearest" });
  }, [messages.length, isRefining]);

  function send(text: string) {
    const message = text.trim();
    if (!message || disabled) return;
    setDraft("");
    void sendRefinement(message);
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    send(draft);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      send(draft);
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      {header}
      <Separator />
      <PinnedContext workspace={workspace} />
      <Separator />
      <ToolActivity steps={statusSteps} active={busy} />
      <Separator />

      <ScrollArea className="min-h-0 flex-1">
        <div className="flex flex-col gap-3 p-4" aria-live="polite">
          {turns.length === 0 && (
            <p className="text-sm text-muted-foreground">
              Ask for changes in plain words. Pinned cards stay exactly as they are; I only re-roll the rest.
            </p>
          )}
          {turns.map((turn) => (
            <TurnView key={turn.id} turn={turn} />
          ))}
          {isRefining && <Thinking />}
          <div ref={endRef} />
        </div>
      </ScrollArea>

      <Separator />
      <form onSubmit={handleSubmit} className="flex flex-col gap-2 px-3 pt-3">
        <div className="flex flex-wrap gap-1.5" aria-label="Quick actions">
          {QUICK_ACTIONS.map(({ label, kind }) => {
            const Icon = QUICK_ACTION_ICONS[kind];
            return (
              <Button
                key={kind}
                type="button"
                variant="outline"
                size="xs"
                disabled={disabled}
                onClick={() => send(label)}
              >
                <Icon />
                {label}
              </Button>
            );
          })}
        </div>
        <div className="relative">
          <Textarea
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={workspace ? "Refine the trip… (Enter to send)" : "Plan a trip first…"}
            disabled={!workspace}
            aria-label="Message the trip copilot"
            rows={2}
            className="min-h-16 resize-none pr-11"
          />
          <Button
            type="submit"
            size="icon-sm"
            disabled={disabled || !draft.trim()}
            className="absolute right-2 bottom-2"
            aria-label="Send"
          >
            {isRefining ? <LoaderCircle className="animate-spin" /> : <SendHorizontal />}
          </Button>
        </div>
      </form>
      <p className="px-4 pt-2 pb-3 text-[11px] text-muted-foreground">
        Sandbox prices (Duffel / LiteAPI) · Weather by Open-Meteo (CC BY 4.0)
      </p>
    </div>
  );
}

function RailTitle({ isRefining }: { isRefining: boolean }) {
  return (
    <div className="flex min-w-0 items-center gap-2">
      <Bot className="size-4 shrink-0 text-primary" />
      <span className="font-medium">Trip Copilot</span>
      <Badge variant="outline" className="font-normal text-muted-foreground">
        {USE_MOCK ? "Mock" : "AG-UI"}
      </Badge>
      {isRefining && <LoaderCircle className="size-3.5 animate-spin text-primary" aria-label="Working" />}
    </div>
  );
}

// ---------------------------------------------------------------------------
// The rail
// ---------------------------------------------------------------------------

export function CopilotRail({ trip, rail }: { trip: RailTrip; rail: CopilotRailState }) {
  if (!rail.isDesktop) {
    return (
      <Sheet open={rail.open} onOpenChange={rail.setOpen}>
        <SheetContent
          side="right"
          className="gap-0 p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-[380px]"
        >
          <SheetTitle className="sr-only">Trip Copilot</SheetTitle>
          <SheetDescription className="sr-only">
            Steer the trip in plain words. Pinned cards stay untouched.
          </SheetDescription>
          <RailPanel
            trip={trip}
            header={
              <div className="flex h-14 items-center pr-12 pl-4">
                <RailTitle isRefining={trip.isRefining} />
              </div>
            }
          />
        </SheetContent>
      </Sheet>
    );
  }

  return (
    <aside
      aria-label="Trip Copilot"
      inert={!rail.open}
      className={cn(
        "shrink-0 overflow-hidden border-l bg-background transition-[width] duration-300 ease-in-out motion-reduce:transition-none",
        rail.open ? "w-[380px]" : "w-0 border-l-0"
      )}
    >
      <div className="h-full w-[380px]">
        <RailPanel
          trip={trip}
          header={
            <div className="flex h-14 items-center justify-between gap-2 pr-2 pl-4">
              <RailTitle isRefining={trip.isRefining} />
              <Button variant="ghost" size="icon-sm" onClick={() => rail.setOpen(false)} aria-label="Collapse copilot">
                <PanelRightClose />
              </Button>
            </div>
          }
        />
      </div>
    </aside>
  );
}
