"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import { useAgent, useCopilotKit, type ActivityMessage } from "@copilotkit/react-core/v2";
import {
  SwapRequestSchema,
  SwapResponseSchema,
  TripWorkspaceStateSchema,
  VacationIntentSchema,
  recalculateWorkspacePricing,
  type SlotKey,
  type TripWorkspaceState,
  type VacationIntent,
} from "@vacation/contracts";
import mockTripJson from "@vacation/contracts/fixtures/mock-trip.json";
import mockTripResyncJson from "@vacation/contracts/fixtures/mock-trip-resync.json";
import { AGENT_ID, SWAP_API_PATH, TRIP_ID_HEADER, USE_MOCK } from "@/lib/env";
import { EMPTY_INTENT } from "@/lib/intent-draft";
import { planMockRefinement } from "@/lib/mock-copilot";
import {
  formatDateRange,
  instantSwapLabel,
  needsDateResync,
  relabelAlternatives,
  reprice,
  resyncStayToFlight,
  swapSlotOption,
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

/** Micro-badge shown on a card after a swap, e.g. "Instant swap (0ms · no LLM)". */
export interface SwapFeedback {
  slot: SlotKey;
  label: string;
}

export interface TripWorkspaceApi {
  workspace: TripWorkspaceState | null;
  intent: VacationIntent;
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
  submitIntent(nextIntent: VacationIntent): Promise<void>;
  swapSlot(slot: SlotKey, alternativeId: string): Promise<void>;
  toggleLock(slot: SlotKey): void;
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
  return (Object.keys(MOCK_TRIP.slots) as SlotKey[]).every(
    (slot) => workspace.slots[slot].selected.id === MOCK_TRIP.slots[slot].selected.id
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
      commit(reprice({ ...MOCK_TRIP, intent: nextIntent }));
      setIsSearching(false);
    },
    [commit]
  );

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
      const moved = withSlotLocked(reprice(swapSlotOption(current, "flight", request.alternativeId)), "flight", true);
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
        // No fixture for this combination: move the stay dates deterministically.
        const { state, notice } = resyncStayToFlight(latest);
        commit(reprice(state));
        setResyncNotice(notice);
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

  const sendRefinement = useCallback(
    async (message: string) => {
      const text = message.trim();
      if (!text || refining.current) return;
      const reply = (content: string) =>
        setMessages((prev) => [...prev, { id: newId(), role: "assistant", content }]);
      setMessages((prev) => [...prev, { id: newId(), role: "user", content: text }]);

      const start = workspaceRef.current;
      if (!start) {
        reply("Plan a trip first: fill in the bar above and press Find Best Trip, then I can re-roll parts of it.");
        return;
      }
      if (resyncing.current) {
        reply("Give me a second: I'm still re-syncing your stay to the new flight dates. Ask again once it's done.");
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
    isSearching,
    isRefining,
    statusSteps,
    resyncNotice,
    resyncingSlots,
    swapFeedback,
    messages,
    submitIntent,
    swapSlot,
    toggleLock,
    sendRefinement,
  };
}

// ---------------------------------------------------------------------------
// Live mode: the orchestrator agent owns the state, reached over AG-UI through
// the CopilotKit runtime at /api/copilotkit.
//
// Shared state contract (agent.state):
//   { intent, workspace, statusSteps, resyncNotice }
// One-off commands travel in forwardedProps.command:
//   { type: "plan" } | { type: "resync", reason } | { type: "refine" }
// Same-date swaps are applied here (no LLM); date-changing flight swaps go
// through POST /api/swap, which returns a SwapResponse.
// ---------------------------------------------------------------------------

interface AgentSharedState {
  intent?: unknown;
  workspace?: unknown;
  statusSteps?: unknown;
  resyncNotice?: unknown;
}

function isStatusStep(value: unknown): value is StatusStep {
  if (typeof value !== "object" || value === null) return false;
  const step = value as Record<string, unknown>;
  return (
    typeof step.id === "string" &&
    typeof step.label === "string" &&
    (step.status === "pending" || step.status === "running" || step.status === "done")
  );
}

async function postSwap(tripId: string, slot: SlotKey, alternativeId: string) {
  const response = await fetch(SWAP_API_PATH, {
    method: "POST",
    headers: { "content-type": "application/json", [TRIP_ID_HEADER]: tripId },
    body: JSON.stringify(SwapRequestSchema.parse({ slot, alternativeId })),
  });
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const message =
      typeof body === "object" && body !== null && "error" in body ? String(body.error) : `HTTP ${response.status}`;
    throw new Error(message);
  }
  return SwapResponseSchema.parse(body);
}

function useLiveTripWorkspace(): TripWorkspaceApi {
  const { agent } = useAgent({ agentId: AGENT_ID });
  const { copilotkit } = useCopilotKit();
  const shared = (agent.state ?? {}) as AgentSharedState;
  const [resyncingSlots, setResyncingSlots] = useState<SlotKey[]>([]);
  const [swapFeedback, setSwapFeedback] = useState<SwapFeedback | null>(null);
  const [localNotice, setLocalNotice] = useState<string | null>(null);

  const workspace = useMemo(() => {
    const parsed = TripWorkspaceStateSchema.safeParse(shared.workspace);
    return parsed.success ? relabelAlternatives(recalculateWorkspacePricing(parsed.data)) : null;
  }, [shared.workspace]);

  const intent = useMemo(() => {
    const parsed = VacationIntentSchema.safeParse(shared.intent);
    return parsed.success ? parsed.data : DEFAULT_INTENT;
  }, [shared.intent]);

  const statusSteps = useMemo(
    () => (Array.isArray(shared.statusSteps) ? shared.statusSteps.filter(isStatusStep) : []),
    [shared.statusSteps]
  );

  const sharedNotice = typeof shared.resyncNotice === "string" ? shared.resyncNotice : null;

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
  const [runKind, setRunKind] = useState<"plan" | "refine" | "resync" | null>(null);
  const runAgent = useCallback(
    async (kind: "plan" | "refine" | "resync", command: Record<string, unknown>) => {
      setRunKind(kind);
      try {
        await copilotkit.runAgent({ agent, forwardedProps: { command: { type: kind, ...command } } });
      } finally {
        setRunKind((current) => (current === kind ? null : current));
      }
    },
    [agent, copilotkit]
  );

  const setSharedWorkspace = useCallback(
    (next: TripWorkspaceState) => agent.setState({ ...(agent.state ?? {}), workspace: next }),
    [agent]
  );

  const submitIntent = useCallback(
    async (nextIntent: VacationIntent) => {
      setLocalNotice(null);
      setSwapFeedback(null);
      agent.setState({
        ...(agent.state ?? {}),
        intent: nextIntent,
        workspace: null,
        statusSteps: [],
        resyncNotice: null,
      });
      await runAgent("plan", {});
    },
    [agent, runAgent]
  );

  const swapSlot = useCallback(
    async (slot: SlotKey, alternativeId: string) => {
      if (!workspace || workspace.slots[slot].locked || resyncingSlots.length > 0) return;

      if (!needsDateResync(workspace, slot, alternativeId)) {
        const { next, feedback } = instantSwap(workspace, slot, alternativeId);
        setSharedWorkspace(next);
        setLocalNotice(null);
        setSwapFeedback(feedback);
        return;
      }

      setSwapFeedback(null);
      setResyncingSlots(RESYNC_SLOTS);
      setLocalNotice(resyncingNotice(workspace, alternativeId));
      try {
        const result = await postSwap(workspace.tripId, slot, alternativeId);
        setSharedWorkspace(withSlotLocked(reprice(result.workspace), "flight", true));
        if (result.requiresDateResync) {
          const reason = result.resyncReason ?? "Your flight dates changed.";
          setLocalNotice(reason);
          await runAgent("resync", { reason });
          // Once the agent has reported on the resync, its notice replaces ours.
          if (typeof (agent.state as AgentSharedState | undefined)?.resyncNotice === "string") {
            setLocalNotice(null);
          }
        } else {
          setLocalNotice(null);
        }
      } catch (error) {
        setLocalNotice(`Couldn't swap the flight: ${error instanceof Error ? error.message : String(error)}`);
      } finally {
        setResyncingSlots([]);
      }
    },
    [agent, resyncingSlots.length, runAgent, setSharedWorkspace, workspace]
  );

  const toggleLock = useCallback(
    (slot: SlotKey) => {
      // Local state only: the agent reads locks on its next run.
      if (workspace) setSharedWorkspace(withLockToggled(workspace, slot));
    },
    [setSharedWorkspace, workspace]
  );

  const sendRefinement = useCallback(
    async (message: string) => {
      const text = message.trim();
      if (!text || agent.isRunning) return;
      agent.addMessage({ id: newId(), role: "user", content: text });
      await runAgent("refine", {});
    },
    [agent, runAgent]
  );

  return {
    workspace,
    intent,
    isSearching: agent.isRunning && runKind === "plan",
    isRefining: agent.isRunning && runKind === "refine",
    statusSteps,
    resyncNotice: localNotice ?? sharedNotice,
    resyncingSlots,
    swapFeedback,
    messages,
    submitIntent,
    swapSlot,
    toggleLock,
    sendRefinement,
  };
}

// NEXT_PUBLIC_USE_MOCK is inlined at build time, so this choice is fixed for
// the bundle and the hook order never changes between renders.
const useTripWorkspaceImpl = USE_MOCK ? useMockTripWorkspace : useLiveTripWorkspace;

export function useTripWorkspace(): TripWorkspaceApi {
  return useTripWorkspaceImpl();
}
