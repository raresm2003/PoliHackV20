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
import { LoaderCircle, PanelRightClose, SendHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import type { RailMessage, TripWorkspaceApi } from "@/hooks/use-trip-workspace";
import { USE_MOCK } from "@/lib/env";
import { QUICK_ACTIONS } from "@/lib/mock-copilot";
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
      <span className={styles.thinkingBubble}>
        {[0, 150, 300].map((delay) => (
          <span
            key={delay}
            className={styles.thinkingDot}
            style={{ animationDelay: `${delay}ms` }}
          />
        ))}
        <span className={styles.thinkingText}>Updating your trip…</span>
      </span>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Panel (shared by the docked rail and the drawer)
// ---------------------------------------------------------------------------

type RailTrip = Pick<TripWorkspaceApi, "workspace" | "messages" | "isSearching" | "isRefining" | "sendRefinement">;

function RailPanel({ trip, header }: { trip: RailTrip; header: ReactNode }) {
  const { workspace, messages, isSearching, isRefining, sendRefinement } = trip;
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

      <ScrollArea className={styles.scrollArea}>
        <div className={styles.conversation} aria-live="polite">
          {turns.length === 0 && (
            <p className={styles.conversationEmpty}>
              {workspace
                ? "Tell me what to change, like a different stay or cheaper flights. Locked cards stay as they are."
                : "Plan a trip above, then ask me to change any part of it."}
            </p>
          )}
          {turns.map((turn) => (
            <TurnView key={turn.id} turn={turn} />
          ))}
          {isRefining && <Thinking />}
          <div ref={endRef} />
        </div>
      </ScrollArea>

      <form onSubmit={handleSubmit} className={styles.form}>
        {workspace && (
          <div className={styles.quickActions} aria-label="Suggestions">
            {QUICK_ACTIONS.map(({ label, kind }) => (
              <Button
                key={kind}
                type="button"
                variant="outline"
                size="xs"
                disabled={disabled}
                onClick={() => send(label)}
              >
                {label}
              </Button>
            ))}
          </div>
        )}
        <div className={styles.inputWrap}>
          <Textarea
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={workspace ? "Ask for a change…" : "Plan a trip first…"}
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
    </div>
  );
}

function RailTitle() {
  return <span className={styles.titleText}>Trip Copilot</span>;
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
            Ask for changes to your trip in plain words.
          </SheetDescription>
          <RailPanel
            trip={trip}
            header={
              <div className={styles.mobileHeader}>
                <RailTitle />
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
              <RailTitle />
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
