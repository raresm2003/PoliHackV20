"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAgent, useCopilotKit, type ActivityMessage } from "@copilotkit/react-core/v2";
import {
  SwapRequestSchema,
  SwapResponseSchema,
  TripWorkspaceStateSchema,
  recalculateWorkspacePricing,
  type SlotKey,
  type TripWorkspaceState,
  type VacationIntent,
} from "@vacation/contracts";
import mockTripJson from "@vacation/contracts/fixtures/mock-trip.json";
import mockTripResyncJson from "@vacation/contracts/fixtures/mock-trip-resync.json";
import { AGENT_ID, RESYNC_API_PATH, SWAP_API_PATH, USE_MOCK } from "@/lib/env";
import { EMPTY_INTENT } from "@/lib/intent-draft";
import { planMockRefinement } from "@/lib/mock-copilot";
import {
  formatDateRange,
  instantSwapLabel,
  needsDateResync,
  nightsBetween,
  relabelAlternatives,
  reprice,
  resyncStayToFlight,
  swapSlotOption,
  withActivityLockToggled,
  withLockToggled,
  withSlotLocked,
} from "@/lib/workspace-ops";

export type { SlotKey };

export type StatusStepState = "pending" | "running" | "done";

export interface StatusStep {
  id: string;
  label: string;
  status: StatusStepState;
}

/**
 * One entry in the copilot rail. Activity entries (live mode only) carry
 * agent-rendered UI such as A2UI surfaces and belong to the assistant turn
 * they follow.
 */
export type RailMessage =
  | { id: string; role: "user" | "assistant"; content: string }
  | { id: string; role: "activity"; activity: ActivityMessage };

/** Micro-badge shown on a card after a swap, e.g. "Updated". */
export interface SwapFeedback {
  slot: SlotKey;
  label: string;
}

export interface TripWorkspaceApi {
  workspace: TripWorkspaceState | null;
  intent: VacationIntent;
  canSubmitIntent: boolean;
  isSearching: boolean;
  /** The copilot is working on a refinement message. */
  isRefining: boolean;
  /** Tool activity of the current or last run (search or refinement). */
  statusSteps: StatusStep[];
  resyncNotice: string | null;
  /** Slots being rebuilt after a flight moved the trip dates. */
  resyncingSlots: SlotKey[];
  swapFeedback: SwapFeedback | null;
  /** Conversation shown in the copilot rail. */
  messages: RailMessage[];
  /** Starts a fresh search; the copilot conversation starts over with it. */
  submitIntent(nextIntent: VacationIntent): Promise<TripWorkspaceState | undefined>;
  /** Restores a saved trip together with its own copilot conversation. */
  openWorkspace(workspace: TripWorkspaceState, originalIntent: VacationIntent, messages?: RailMessage[]): boolean;
  swapSlot(slot: SlotKey, alternativeId: string): Promise<void>;
  toggleLock(slot: SlotKey): void;
  /** Pins or unpins one activity; pinned ones survive rerolls and go to checkout. */
  toggleActivityLock(activityId: string): void;
  sendRefinement(message: string): Promise<void>;
}

// Parsed once at module load: a broken fixture fails loudly here, and the
// parse gives the JSON its real types (enums, dates) instead of `string`.
const MOCK_TRIP = TripWorkspaceStateSchema.parse(mockTripJson);
const MOCK_TRIP_RESYNC = TripWorkspaceStateSchema.parse(mockTripResyncJson);

/** The intent the Intent Bar starts with: nothing decided except 1 adult. */
export const DEFAULT_INTENT: VacationIntent = EMPTY_INTENT;

const SEARCH_STEPS = [
  { id: "flights", label: "Scanning 21-day flight calendar..." },
  { id: "weather", label: "Checking Open-Meteo weather windows..." },
  { id: "curate", label: "Curating best trip + 3 trade-off alternatives..." },
] as const;

const STEP_MS = 500; // 3 steps ≈ 1.5s
const REFINE_STEP_MS = 550;
const MOCK_RESYNC_MS = 900;

/** What a date-changing flight swap has to rebuild. */
const RESYNC_SLOTS: SlotKey[] = ["accommodation", "activities"];

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function newId(): string {
  return crypto.randomUUID();
}

/**
 * Plays labelled steps through pending → running → done, one at a time.
 * Returns false as soon as `isCurrent` says a newer action took over.
 */
async function playSteps(
  labels: readonly string[],
  stepMs: number,
  setStatusSteps: (update: StatusStep[] | ((steps: StatusStep[]) => StatusStep[])) => void,
  isCurrent: () => boolean
): Promise<boolean> {
  const ids = labels.map((_, i) => `step-${i}-${newId()}`);
  setStatusSteps(labels.map((label, i) => ({ id: ids[i]!, label, status: "pending" })));
  for (let i = 0; i < labels.length; i++) {
    const mark = (status: StatusStepState) => (steps: StatusStep[]) =>
      steps.map((step) => (step.id === ids[i] ? { ...step, status } : step));
    setStatusSteps(mark("running"));
    await wait(stepMs);
    if (!isCurrent()) return false;
    setStatusSteps(mark("done"));
  }
  return true;
}

/** True when `workspace` is still the untouched mock trip (same picks in every slot). */
function isPristineMockTrip(workspace: TripWorkspaceState): boolean {
  const activityIds = (ws: TripWorkspaceState) => ws.slots.activities.items.map((a) => a.id).join("|");
  return (
    workspace.slots.flight.selected.id === MOCK_TRIP.slots.flight.selected.id &&
    workspace.slots.accommodation.selected.id === MOCK_TRIP.slots.accommodation.selected.id &&
    activityIds(workspace) === activityIds(MOCK_TRIP)
  );
}

/** The resync fixture, carrying over the user's intent and their stay/activity locks. */
function loadResyncFixture(before: TripWorkspaceState): TripWorkspaceState {
  const { slots } = MOCK_TRIP_RESYNC;
  return reprice({
    ...MOCK_TRIP_RESYNC,
    intent: before.intent,
    slots: {
      flight: { ...slots.flight, locked: true },
      accommodation: { ...slots.accommodation, locked: before.slots.accommodation.locked },
      activities: { ...slots.activities, locked: before.slots.activities.locked },
    },
  });
}

function resyncingNotice(workspace: TripWorkspaceState, alternativeId: string): string {
  const flight = workspace.slots.flight.alternatives.find((alt) => alt.id === alternativeId);
  const dates = flight ? ` to ${formatDateRange(flight.departureDate, flight.returnDate)}` : "";
  return `Flight moved${dates}. Re-syncing your stay and activities…`;
}

/** The instant (0-LLM) path: swap in place, then recompute every total and delta. */
function instantSwap(
  workspace: TripWorkspaceState,
  slot: SlotKey,
  alternativeId: string
): { next: TripWorkspaceState; feedback: SwapFeedback } {
  const started = performance.now();
  const next = reprice(swapSlotOption(workspace, slot, alternativeId));
  return { next, feedback: { slot, label: instantSwapLabel(performance.now() - started) } };
}

// ---------------------------------------------------------------------------
// Mock mode: everything runs locally against the contracts fixtures.
// ---------------------------------------------------------------------------

function useMockTripWorkspace(): TripWorkspaceApi {
  const [workspace, setWorkspace] = useState<TripWorkspaceState | null>(null);
  const [intent, setIntent] = useState<VacationIntent>(DEFAULT_INTENT);
  const [isSearching, setIsSearching] = useState(false);
  const [statusSteps, setStatusSteps] = useState<StatusStep[]>([]);
  const [resyncNotice, setResyncNotice] = useState<string | null>(null);
  const [resyncingSlots, setResyncingSlots] = useState<SlotKey[]>([]);
  const [swapFeedback, setSwapFeedback] = useState<SwapFeedback | null>(null);
  const [messages, setMessages] = useState<RailMessage[]>([]);
  const [isRefining, setIsRefining] = useState(false);

  // Latest workspace for async callbacks (kept in step by commit). Each
  // search or resync bumps `generation`, so a stale async step can tell it
  // was superseded and bail out instead of overwriting newer state.
  const workspaceRef = useRef<TripWorkspaceState | null>(null);
  const generation = useRef(0);
  const resyncing = useRef(false);
  const refining = useRef(false);

  const commit = useCallback((next: TripWorkspaceState) => {
    workspaceRef.current = next;
    setWorkspace(next);
  }, []);

  const submitIntent = useCallback(
    async (nextIntent: VacationIntent) => {
      const run = ++generation.current;
      setIntent(nextIntent);
      setIsSearching(true);
      setMessages([]);
      resyncing.current = false;
      setResyncNotice(null);
      setResyncingSlots([]);
      setSwapFeedback(null);
      setStatusSteps(SEARCH_STEPS.map((step) => ({ ...step, status: "pending" })));

      for (let i = 0; i < SEARCH_STEPS.length; i++) {
        setStatusSteps((steps) =>
          steps.map((step, j) => (j === i ? { ...step, status: "running" } : step))
        );
        await wait(STEP_MS);
        if (run !== generation.current) return;
        setStatusSteps((steps) =>
          steps.map((step, j) => (j === i ? { ...step, status: "done" } : step))
        );
      }

      // Price the fixture against the submitted budget so remainingBudget and
      // withinHardMax respond to what the user typed.
      // Each search gets its own trip id, so its conversation stays its own.
      const completed = reprice({ ...MOCK_TRIP, tripId: `trip_${newId()}`, intent: nextIntent });
      commit(completed);
      setIsSearching(false);
      return completed;
    },
    [commit]
  );

  const openWorkspace = useCallback((saved: TripWorkspaceState, originalIntent: VacationIntent, savedMessages?: RailMessage[]) => {
    if (isSearching || resyncing.current || refining.current) return false;
    commit(saved);
    setIntent(originalIntent);
    setMessages(savedMessages ?? []);
    setStatusSteps([]);
    setResyncNotice(null);
    setSwapFeedback(null);
    return true;
  }, [commit, isSearching]);

  const swapSlot = useCallback(
    async (slot: SlotKey, alternativeId: string) => {
      const current = workspaceRef.current;
      if (!current || current.slots[slot].locked || resyncing.current) return;
      const request = SwapRequestSchema.parse({ slot, alternativeId });

      if (!needsDateResync(current, request.slot, request.alternativeId)) {
        const { next, feedback } = instantSwap(current, request.slot, request.alternativeId);
        commit(next);
        setResyncNotice(null);
        setSwapFeedback(feedback);
        return;
      }

      // Ripple effect: select and pin the new flight right away, then rebuild
      // the stay and activities for the new dates.
      const run = ++generation.current;
      const usesFixture =
        request.alternativeId === MOCK_TRIP_RESYNC.slots.flight.selected.id && isPristineMockTrip(current);
      const swapped = withSlotLocked(swapSlotOption(current, "flight", request.alternativeId), "flight", true);
      // The stay follows the new flight dates at once, so totals never lag.
      const { state: movedState, notice: movedNotice } = resyncStayToFlight(swapped);
      const moved = reprice(movedState);
      commit(moved);
      resyncing.current = true;
      setSwapFeedback(null);
      setResyncingSlots(RESYNC_SLOTS);
      setResyncNotice(resyncingNotice(current, request.alternativeId));

      await wait(MOCK_RESYNC_MS);
      if (run !== generation.current) return;
      resyncing.current = false;
      // Locks may have been toggled while waiting; read them from the latest state.
      const latest = workspaceRef.current ?? moved;

      if (usesFixture) {
        const next = loadResyncFixture(latest);
        commit(next);
        setResyncNotice(
          `Your flight now runs ${formatDateRange(next.selectedDates.start, next.selectedDates.end)}, so ${next.slots.accommodation.selected.name} moved to match.`
        );
      } else {
        // No fixture for this combination: the stay already moved deterministically.
        setResyncNotice(movedNotice);
      }
      setResyncingSlots([]);
    },
    [commit]
  );

  const toggleLock = useCallback(
    (slot: SlotKey) => {
      const current = workspaceRef.current;
      if (current) commit(withLockToggled(current, slot));
    },
    [commit]
  );

  const toggleActivityLock = useCallback(
    (activityId: string) => {
      const current = workspaceRef.current;
      if (current) commit(withActivityLockToggled(current, activityId));
    },
    [commit]
  );

  const sendRefinement = useCallback(
    async (message: string) => {
      const text = message.trim();
      if (!text || refining.current) return;
      const reply = (content: string) =>
        setMessages((prev) => [...prev, { id: newId(), role: "assistant", content }]);
      setMessages((prev) => [...prev, { id: newId(), role: "user", content: text }]);

      const start = workspaceRef.current;
      if (!start) {
        reply("Plan a trip first, then I can change any part of it.");
        return;
      }
      if (resyncing.current) {
        reply("One moment: I'm still moving your stay to the new flight dates. Ask again once it's done.");
        return;
      }

      // A new search or resync bumps `generation` and cancels this re-roll.
      // Instant swaps and lock toggles don't: the plan is redone below
      // against the latest workspace so it still respects every pin.
      const run = generation.current;
      refining.current = true;
      setIsRefining(true);
      setSwapFeedback(null);
      try {
        const finished = await playSteps(
          planMockRefinement(start, text).steps,
          REFINE_STEP_MS,
          setStatusSteps,
          () => run === generation.current
        );
        const latest = workspaceRef.current;
        if (!finished || !latest) return;
        const plan = planMockRefinement(latest, text);
        if (plan.next) {
          commit(plan.next);
          setResyncNotice(null);
        }
        reply(plan.reply);
      } finally {
        refining.current = false;
        setIsRefining(false);
      }
    },
    [commit]
  );

  return {
    workspace,
    intent,
    canSubmitIntent: true,
    isSearching,
    isRefining,
    statusSteps,
    resyncNotice,
    resyncingSlots,
    swapFeedback,
    messages,
    submitIntent,
    openWorkspace,
    swapSlot,
    toggleLock,
    toggleActivityLock,
    sendRefinement,
  };
}

// ---------------------------------------------------------------------------
// Live mode: the orchestrator agent owns the state, reached over AG-UI through
// the CopilotKit runtime at /api/copilotkit (proxied to the orchestrator's
// POST /ag-ui).
//
// Contract with apps/orchestrator (src/pipeline/rerollEngine.ts):
// - agent.state IS the TripWorkspaceState: the orchestrator's STATE_SNAPSHOT
//   replaces it with the workspace, and a refine run sends it back, local
//   swaps and locks included.
// - "Find Best Trip" runs with state `{ tripId, formIntent }` and
//   forwardedProps.command `{ type: "plan" }`: a fresh search from the form.
// - A chat message runs with forwardedProps.command `{ type: "refine" }`; the
//   orchestrator classifies it (re-roll, new search or answer).
// - Progress arrives as AG-UI STEP_STARTED / STEP_FINISHED events.
// - Same-date swaps are applied here (no LLM). A date-changing flight swap
//   goes through POST /api/swap, then POST /api/resync rebuilds the stay.
// ---------------------------------------------------------------------------

/** Labels for the orchestrator's AG-UI step names. */
const LIVE_STEP_LABELS: Record<string, string> = {
  intent_planning: "Reading your trip and picking travel windows...",
  tool_search: "Searching flights, stays and activities...",
  feasibility_filtering: "Filtering by budget, dates and flight time...",
  curation: "Curating best trip + 3 trade-off alternatives...",
};

/** The steps a full search goes through, shown as pending before they start. */
const LIVE_PLAN_STEPS = ["intent_planning", "tool_search", "feasibility_filtering", "curation"];

function liveStepLabel(stepName: string): string {
  return LIVE_STEP_LABELS[stepName] ?? `${stepName.replaceAll("_", " ")}...`;
}

function withStepStatus(steps: StatusStep[], stepName: string, status: StatusStepState): StatusStep[] {
  if (!steps.some((step) => step.id === stepName)) {
    return [...steps, { id: stepName, label: liveStepLabel(stepName), status }];
  }
  return steps.map((step) => (step.id === stepName ? { ...step, status } : step));
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function postJson(path: string, body: unknown): Promise<unknown> {
  const response = await fetch(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const data: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(
      typeof data === "object" && data !== null && "error" in data ? String(data.error) : `HTTP ${response.status}`
    );
  }
  return data;
}

async function postSwap(workspace: TripWorkspaceState, slot: SlotKey, alternativeId: string) {
  const request = SwapRequestSchema.parse({ slot, alternativeId });
  return SwapResponseSchema.parse(await postJson(SWAP_API_PATH, { ...request, workspace }));
}

async function postResync(workspace: TripWorkspaceState): Promise<TripWorkspaceState> {
  const data = await postJson(RESYNC_API_PATH, { workspace });
  return TripWorkspaceStateSchema.parse(
    typeof data === "object" && data !== null && "workspace" in data ? data.workspace : undefined
  );
}

/** Copies the lock flags of `from` onto `to` (the user may toggle them mid-request). */
function withLocksFrom(to: TripWorkspaceState, from: TripWorkspaceState): TripWorkspaceState {
  return (Object.keys(to.slots) as SlotKey[]).reduce(
    (state, slot) => withSlotLocked(state, slot, from.slots[slot].locked),
    to
  );
}

/** Turns saved rail messages back into the agent's conversation. */
function toAgentMessages(messages: RailMessage[]) {
  return messages.map((message) =>
    message.role === "activity" ? message.activity : { id: message.id, role: message.role, content: message.content }
  );
}

function useLiveTripWorkspace(): TripWorkspaceApi {
  const { agent, isReady } = useAgent({ agentId: AGENT_ID });
  const { copilotkit } = useCopilotKit();
  const [intent, setIntent] = useState<VacationIntent>(DEFAULT_INTENT);
  const [statusSteps, setStatusSteps] = useState<StatusStep[]>([]);
  const [resyncingSlots, setResyncingSlots] = useState<SlotKey[]>([]);
  const [swapFeedback, setSwapFeedback] = useState<SwapFeedback | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [startupWorkspace, setStartupWorkspace] = useState<TripWorkspaceState | null>(null);
  const canSubmitIntent = isReady && resyncingSlots.length === 0;

  const workspace = useMemo(() => {
    const parsed = TripWorkspaceStateSchema.safeParse(agent.state);
    return parsed.success ? relabelAlternatives(recalculateWorkspacePricing(parsed.data)) : startupWorkspace;
  }, [agent.state, startupWorkspace]);

  // Latest workspace for async callbacks that outlive the render they began in.
  const workspaceRef = useRef(workspace);
  useEffect(() => {
    workspaceRef.current = workspace;
  }, [workspace]);

  // Step progress and run errors come from the AG-UI event stream.
  useEffect(() => {
    const { unsubscribe } = agent.subscribe({
      onStepStartedEvent: ({ event }) => {
        setStatusSteps((steps) => withStepStatus(steps, event.stepName, "running"));
      },
      onStepFinishedEvent: ({ event }) => {
        setStatusSteps((steps) => withStepStatus(steps, event.stepName, "done"));
      },
      onRunErrorEvent: ({ event }) => {
        setNotice(`The trip agent hit an error: ${event.message}`);
      },
    });
    return unsubscribe;
  }, [agent]);

  // Text turns plus activity messages (A2UI surfaces and other agent UI).
  // Tool-call-only assistant messages and tool results have no text to show.
  const messages = useMemo<RailMessage[]>(
    () =>
      agent.messages.flatMap((message): RailMessage[] => {
        if (message.role === "activity") return [{ id: message.id, role: "activity", activity: message }];
        if (
          (message.role === "user" || message.role === "assistant") &&
          typeof message.content === "string" &&
          message.content.length > 0
        ) {
          return [{ id: message.id, role: message.role, content: message.content }];
        }
        return [];
      }),
    [agent.messages]
  );

  /** What the current agent run is for, so the UI knows which spinner to show. */
  const [runKind, setRunKind] = useState<"plan" | "refine" | null>(null);
  const runAgent = useCallback(
    async (kind: "plan" | "refine") => {
      setRunKind(kind);
      try {
        await copilotkit.runAgent({ agent, forwardedProps: { command: { type: kind } } });
        return true;
      } catch (error) {
        setNotice(`The trip agent hit an error: ${errorMessage(error)}`);
        return false;
      } finally {
        setRunKind((current) => (current === kind ? null : current));
      }
    },
    [agent, copilotkit]
  );

  const setSharedWorkspace = useCallback(
    (next: TripWorkspaceState) => {
      if (!isReady) setStartupWorkspace(next);
      workspaceRef.current = next;
      agent.setState(next);
    },
    [agent, isReady]
  );

  useEffect(() => {
    // History can be opened before the runtime replaces its temporary agent.
    if (isReady && startupWorkspace && !agent.state?.tripId) {
      workspaceRef.current = startupWorkspace;
      agent.setState(startupWorkspace);
    }
  }, [agent, isReady, startupWorkspace]);

  const submitIntent = useCallback(
    async (nextIntent: VacationIntent) => {
      if (agent.isRunning || !canSubmitIntent) return;
      setIntent(nextIntent);
      setStartupWorkspace(null);
      setNotice(null);
      setSwapFeedback(null);
      setResyncingSlots([]);
      setStatusSteps(
        LIVE_PLAN_STEPS.map((id) => ({ id, label: liveStepLabel(id), status: "pending" as const }))
      );
      // A new trip id keeps this search apart from the thread's earlier trip,
      // and its conversation starts empty.
      const tripId = `trip_${newId()}`;
      agent.setMessages([]);
      agent.setState({ tripId, formIntent: nextIntent });
      let completed: TripWorkspaceState | undefined;
      const { unsubscribe } = agent.subscribe({
        onRunFinishedEvent: (result) => {
          if (result.input.state?.tripId !== tripId || result.event.runId !== result.input.runId) return;
          completed = undefined;
          if (result.outcome !== "success" || result.pendingToolCallIds.length > 0) return;
          const parsed = TripWorkspaceStateSchema.safeParse(result.state);
          if (parsed.success && parsed.data.tripId === tripId) {
            completed = relabelAlternatives(recalculateWorkspacePricing(parsed.data));
          }
        },
        onRunErrorEvent: ({ input }) => {
          if (input.state?.tripId === tripId) completed = undefined;
        },
      });
      try {
        if (await runAgent("plan")) return completed;
      } finally {
        unsubscribe();
      }
    },
    [agent, canSubmitIntent, runAgent]
  );

  const openWorkspace = useCallback((saved: TripWorkspaceState, originalIntent: VacationIntent, savedMessages?: RailMessage[]) => {
    if (agent.isRunning || resyncingSlots.length > 0) return false;
    if (isReady) setStartupWorkspace(null);
    setSharedWorkspace(saved);
    agent.setMessages(toAgentMessages(savedMessages ?? []));
    setIntent(originalIntent);
    setStatusSteps([]);
    setNotice(null);
    setSwapFeedback(null);
    return true;
  }, [agent, isReady, resyncingSlots.length, setSharedWorkspace]);

  const swapSlot = useCallback(
    async (slot: SlotKey, alternativeId: string) => {
      if (!workspace || workspace.slots[slot].locked || resyncingSlots.length > 0 || agent.isRunning) return;

      if (!needsDateResync(workspace, slot, alternativeId)) {
        const { next, feedback } = instantSwap(workspace, slot, alternativeId);
        setSharedWorkspace(next);
        setNotice(null);
        setSwapFeedback(feedback);
        return;
      }

      setSwapFeedback(null);
      setResyncingSlots(RESYNC_SLOTS);
      setNotice(resyncingNotice(workspace, alternativeId));
      try {
        // The orchestrator moves the dates and pins the new flight.
        const result = await postSwap(workspace, slot, alternativeId);
        const swapped = withSlotLocked(
          reprice(withLocksFrom(result.workspace, workspaceRef.current ?? workspace)),
          "flight",
          true
        );
        // Move the stay to the new dates at its nightly rate right away, so the
        // stay length and every total follow the flight before the (slow)
        // orchestrator resync answers.
        const moved = reprice(resyncStayToFlight(swapped).state);
        setSharedWorkspace(moved);
        if (!result.requiresDateResync) {
          setNotice(null);
          return;
        }
        setNotice(result.resyncReason ?? "Your flight dates changed. Re-syncing your stay…");
        let resynced: TripWorkspaceState;
        try {
          resynced = await postResync(swapped);
        } catch (error) {
          // The stay already follows the flight at its nightly rate; only the
          // fresh search for the new dates failed.
          const stay = moved.slots.accommodation.selected;
          setNotice(
            `Your flight moved, so ${stay.name} now runs ${nightsBetween(stay.checkIn, stay.checkOut)} nights at its usual nightly rate (couldn't refresh stays: ${errorMessage(error)}).`
          );
          return;
        }
        const latest = workspaceRef.current ?? resynced;
        setSharedWorkspace(reprice(withLocksFrom(resynced, latest)));
        setNotice(
          `Your flight now runs ${formatDateRange(resynced.selectedDates.start, resynced.selectedDates.end)}, so your stay moved to ${resynced.slots.accommodation.selected.name}.`
        );
      } catch (error) {
        setNotice(`Couldn't swap the flight: ${errorMessage(error)}`);
      } finally {
        setResyncingSlots([]);
      }
    },
    [agent, resyncingSlots.length, setSharedWorkspace, workspace]
  );

  const toggleLock = useCallback(
    (slot: SlotKey) => {
      // Local state only: agent.state goes to the orchestrator on the next run.
      const current = workspaceRef.current;
      if (current) setSharedWorkspace(withLockToggled(current, slot));
    },
    [setSharedWorkspace]
  );

  const toggleActivityLock = useCallback(
    (activityId: string) => {
      const current = workspaceRef.current;
      if (current) setSharedWorkspace(withActivityLockToggled(current, activityId));
    },
    [setSharedWorkspace]
  );

  const sendRefinement = useCallback(
    async (message: string) => {
      const text = message.trim();
      if (!text || agent.isRunning || resyncingSlots.length > 0) return;
      setSwapFeedback(null);
      setStatusSteps([]);
      agent.addMessage({ id: newId(), role: "user", content: text });
      await runAgent("refine");
    },
    [agent, resyncingSlots.length, runAgent]
  );

  return {
    workspace,
    intent,
    canSubmitIntent,
    isSearching: agent.isRunning && runKind === "plan",
    isRefining: agent.isRunning && runKind === "refine",
    statusSteps,
    resyncNotice: notice,
    resyncingSlots,
    swapFeedback,
    messages,
    submitIntent,
    openWorkspace,
    swapSlot,
    toggleLock,
    toggleActivityLock,
    sendRefinement,
  };
}

// NEXT_PUBLIC_USE_MOCK is inlined at build time, so this choice is fixed for
// the bundle and the hook order never changes between renders.
const useTripWorkspaceImpl = USE_MOCK ? useMockTripWorkspace : useLiveTripWorkspace;

export function useTripWorkspace(): TripWorkspaceApi {
  return useTripWorkspaceImpl();
}
