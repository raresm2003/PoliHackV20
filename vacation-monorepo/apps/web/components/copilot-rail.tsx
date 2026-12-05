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
import { styles } from "@/styles/copilot-rail.styles";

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
    <section aria-label="Pinned context" className={styles.pinnedSection}>
      <h3 className={styles.pinnedHeading}>Pinned context</h3>
      {pinned.length === 0 ? (
        <p className={styles.pinnedEmpty}>
          {workspace
            ? "Nothing pinned. Lock a card on the canvas and I'll keep it while I re-plan the rest."
            : "Plan a trip, then lock the cards you want me to keep."}
        </p>
      ) : (
        <ul className={styles.pinnedList}>
          {pinned.map((slot) => (
            <li key={slot} className={styles.pinnedItem}>
              <Badge
                className={styles.pinnedBadge}
                title={workspace ? pinnedItemName(workspace, slot) : undefined}
              >
                <Pin className={styles.pinnedIcon} />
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
    return <CircleCheck className={styles.stepIconDone} />;
  }
  if (status === "running") {
    return (
      <span className={styles.stepIconRunningWrap}>
        <span className={styles.stepIconRunningPing} />
        <LoaderCircle className={styles.stepIconRunningSpinner} />
      </span>
    );
  }
  return <Circle className={styles.stepIconPending} />;
}

function ToolActivity({ steps, active }: { steps: StatusStep[]; active: boolean }) {
  const done = steps.filter((step) => step.status === "done").length;
  const running = active && steps.some((step) => step.status !== "done");

  return (
    <section aria-label="Live tool activity" className={styles.activitySection}>
      <div className={styles.activityHeader}>
        <h3 className={styles.activityHeading}>
          <Wrench className={styles.activityHeadingIcon} />
          Live tool activity
        </h3>
        {steps.length > 0 && (
          <span className={cn(styles.activityCounter, running ? styles.activityCounterActive : styles.activityCounterIdle)}>
            {running && <span className={styles.activityPulse} />}
            {running ? "Running" : "Done"} · {done}/{steps.length}
          </span>
        )}
      </div>

      {steps.length === 0 ? (
        <p className={styles.activityEmpty}>Tool calls show up here while I work.</p>
      ) : (
        <ol className={styles.activityList} aria-live="polite">
          {steps.map((step, i) => (
            <li
              key={step.id}
              data-status={step.status}
              className={styles.activityStep}
              style={{ animationDelay: `${i * 40}ms`, animationFillMode: "backwards" }}
            >
              {i < steps.length - 1 && (
                <span
                  aria-hidden
                  className={cn(
                    styles.activityConnector,
                    step.status === "done" ? styles.activityConnectorDone : styles.activityConnectorPending
                  )}
                />
              )}
              <StepIcon status={step.status} />
              <span
                className={cn(
                  styles.stepLabelBase,
                  step.status === "pending" && styles.stepLabelPending,
                  step.status === "running" && styles.stepLabelRunning,
                  step.status === "done" && styles.stepLabelDone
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
      <p className={styles.activityFallback}>
        Can&apos;t display this {activity.activityType} update here.
      </p>
    )
  );
}

function AssistantAvatar() {
  return (
    <span className={styles.assistantAvatar}>
      <Bot className={styles.assistantAvatarIcon} />
    </span>
  );
}

function TurnView({ turn }: { turn: Turn }) {
  if (turn.kind === "user") {
    return (
      <div className={styles.userBubble}>
        {turn.content}
      </div>
    );
  }
  return (
    <div className={styles.assistantRow}>
      <AssistantAvatar />
      <div className={styles.assistantParts}>
        {turn.parts.map((part) =>
          part.role === "activity" ? (
            <div key={part.id} className={styles.activityBubble} data-activity={part.activity.activityType}>
              {USE_MOCK ? null : <LiveActivity activity={part.activity} />}
            </div>
          ) : (
            <div key={part.id} className={styles.textBubble}>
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
    <div className={styles.thinkingRow} role="status">
      <AssistantAvatar />
      <span className={styles.thinkingBubble}>
        {[0, 150, 300].map((delay) => (
          <span
            key={delay}
            className={styles.thinkingDot}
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
    <div className={styles.panel}>
      {header}
      <Separator />
      <PinnedContext workspace={workspace} />
      <Separator />
      <ToolActivity steps={statusSteps} active={busy} />
      <Separator />

      <ScrollArea className={styles.scrollArea}>
        <div className={styles.conversation} aria-live="polite">
          {turns.length === 0 && (
            <p className={styles.conversationEmpty}>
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
      <form onSubmit={handleSubmit} className={styles.form}>
        <div className={styles.quickActions} aria-label="Quick actions">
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
        <div className={styles.inputWrap}>
          <Textarea
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={workspace ? "Refine the trip… (Enter to send)" : "Plan a trip first…"}
            disabled={!workspace}
            aria-label="Message the trip copilot"
            rows={2}
            className={styles.textarea}
          />
          <Button
            type="submit"
            size="icon-sm"
            disabled={disabled || !draft.trim()}
            className={styles.sendButton}
            aria-label="Send"
          >
            {isRefining ? <LoaderCircle className="animate-spin" /> : <SendHorizontal />}
          </Button>
        </div>
      </form>
      <p className={styles.footer}>
        Sandbox prices (Duffel / LiteAPI) · Weather by Open-Meteo (CC BY 4.0)
      </p>
    </div>
  );
}

function RailTitle({ isRefining }: { isRefining: boolean }) {
  return (
    <div className={styles.titleRow}>
      <Bot className={styles.titleIcon} />
      <span className={styles.titleText}>Trip Copilot</span>
      <Badge variant="outline" className={styles.titleBadge}>
        {USE_MOCK ? "Mock" : "AG-UI"}
      </Badge>
      {isRefining && <LoaderCircle className={styles.titleSpinner} aria-label="Working" />}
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
        <SheetContent side="right" className={styles.mobileSheet}>
          <SheetTitle className="sr-only">Trip Copilot</SheetTitle>
          <SheetDescription className="sr-only">
            Steer the trip in plain words. Pinned cards stay untouched.
          </SheetDescription>
          <RailPanel
            trip={trip}
            header={
              <div className={styles.mobileHeader}>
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
      className={cn(styles.desktopAside, rail.open ? styles.desktopAsideOpen : styles.desktopAsideClosed)}
    >
      <div className={styles.desktopInner}>
        <RailPanel
          trip={trip}
          header={
            <div className={styles.desktopHeader}>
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
