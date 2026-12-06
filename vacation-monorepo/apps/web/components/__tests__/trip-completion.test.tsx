import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TripWorkspaceStateSchema } from "@vacation/contracts";
import mockTripJson from "@vacation/contracts/fixtures/mock-trip.json";
import { TooltipProvider } from "@/components/ui/tooltip";
import { TripShell } from "@/components/trip/trip-shell";
import { TripSearchSessionProvider } from "@/components/trip/trip-search-session";
import { readTripHistory } from "@/lib/trip-history";

const { agent, runAgent, subscribers } = vi.hoisted(() => {
  type RunInput = { runId: string; state: { tripId?: string } };
  type Subscriber = {
    onStepStartedEvent?: (params: { event: { stepName: string } }) => void;
    onStepFinishedEvent?: (params: { event: { stepName: string } }) => void;
    onRunFinishedEvent?: (params: {
      outcome: "success" | "cancelled";
      input: RunInput;
      event: { runId: string };
      state: { tripId?: string };
      pendingToolCallIds: string[];
    }) => void;
    onRunErrorEvent?: (params: { event: { message: string }; input: RunInput }) => void;
  };
  const subscribers = new Set<Subscriber>();
  const agent = {
    isRunning: false,
    state: {} as { tripId?: string },
    messages: [],
    setState(state: { tripId?: string }) { agent.state = state; },
    setMessages() {},
    subscribe(subscriber: Subscriber) {
      subscribers.add(subscriber);
      return { unsubscribe: () => subscribers.delete(subscriber) };
    },
  };
  return { agent, runAgent: vi.fn(), subscribers };
});

vi.mock("@/lib/env", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/env")>(),
  USE_MOCK: false,
}));

vi.mock("@copilotkit/react-core/v2", () => ({
  useAgent: () => ({ agent, isReady: true }),
  useCopilotKit: () => ({ copilotkit: { runAgent } }),
  useRenderActivityMessage: () => ({ renderActivityMessage: () => null, findRenderer: () => null }),
}));

const fixture = TripWorkspaceStateSchema.parse(mockTripJson);
let endRun: () => void;
let runInput: { runId: string; state: { tripId?: string } };

function renderTrip() {
  return render(
    <TripSearchSessionProvider>
      <TooltipProvider>
        <TripShell />
      </TooltipProvider>
    </TripSearchSessionProvider>,
  );
}

function submitPreset() {
  fireEvent.click(screen.getByRole("button", { name: /Sunny coast & food/ }));
}

function snapshot(tripId = agent.state.tripId) {
  agent.setState({ ...fixture, tripId });
}

async function finish(outcome: "success" | "cancelled", repeats = 1, eventRunId = runInput.runId) {
  await act(async () => {
    for (let index = 0; index < repeats; index++) {
      subscribers.forEach((subscriber) => subscriber.onRunFinishedEvent?.({
        outcome,
        input: runInput,
        event: { runId: eventRunId },
        state: agent.state,
        pendingToolCallIds: [],
      }));
    }
    endRun();
  });
}

beforeEach(() => {
  localStorage.clear();
  agent.state = {};
  agent.isRunning = false;
  runAgent.mockReset().mockImplementation(() => new Promise<void>((resolve) => {
    agent.isRunning = true;
    runInput = { runId: crypto.randomUUID(), state: agent.state };
    endRun = () => {
      agent.isRunning = false;
      resolve();
    };
  }));
});

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

describe("trip generation completion", () => {
  it("reserves one request and counts a completed workspace once despite tool events and duplicate finishes", async () => {
    renderTrip();
    expect(screen.getByText("5 free searches left")).toBeVisible();
    act(() => {
      submitPreset();
      submitPreset();
    });
    expect(runAgent).toHaveBeenCalledTimes(1);
    act(() => {
      subscribers.forEach((subscriber) => {
        subscriber.onStepStartedEvent?.({ event: { stepName: "tool_search" } });
        subscriber.onStepFinishedEvent?.({ event: { stepName: "tool_search" } });
      });
      const { tripId } = agent.state;
      const albaTrip = {
        ...fixture,
        tripId,
        destinationCity: "Alba Iulia",
        slots: {
          ...fixture.slots,
          flight: {
            ...fixture.slots.flight,
            selected: { ...fixture.slots.flight.selected, destinationIata: "SBZ" },
          },
        },
      };
      agent.setState(albaTrip);
    });
    expect(readTripHistory()).toEqual([]);
    expect(screen.getByText("5 free searches left")).toBeVisible();
    await finish("success", 2);
    expect(readTripHistory()).toMatchObject([{ workspace: { destinationCity: "Alba Iulia" } }]);
    expect(screen.getByText("4 free searches left")).toBeVisible();
    expect(screen.getByRole("heading", { name: /Alba Iulia/ })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Trip history" }));
    const history = screen.getByRole("dialog", { name: "Trip history" });
    fireEvent.click(within(history).getByRole("button", { name: /^Alba Iulia/ }));
    expect(screen.getByRole("heading", { name: /Alba Iulia/ })).toBeVisible();
    expect(runAgent).toHaveBeenCalledTimes(1);
    expect(screen.getByText("4 free searches left")).toBeVisible();
  });

  it("does not save or charge failed, cancelled, incomplete or stale results", async () => {
    renderTrip();
    submitPreset();
    await act(async () => {
      snapshot();
      subscribers.forEach((subscriber) => subscriber.onRunErrorEvent?.({ event: { message: "mock failure" }, input: runInput }));
      endRun();
    });
    submitPreset();
    snapshot();
    await finish("cancelled");
    submitPreset();
    await finish("success");
    submitPreset();
    snapshot("trip_stale");
    await finish("success");
    submitPreset();
    snapshot();
    await finish("success", 1, "run_stale");
    expect(runAgent).toHaveBeenCalledTimes(5);
    expect(readTripHistory()).toEqual([]);
    expect(screen.getByText("5 free searches left")).toBeVisible();
  });

  it("blocks generation before the sixth request, then unlocks for this page session", async () => {
    const page = renderTrip();
    for (let search = 0; search < 5; search++) {
      submitPreset();
      snapshot();
      await finish("success");
    }

    fireEvent.click(screen.getByRole("button", { name: "Find Best Trip" }));
    const paywall = await screen.findByRole("dialog", { name: "Unlock more trip searches" });
    expect(runAgent).toHaveBeenCalledTimes(5);
    expect(within(paywall).getByText(/€4.99 service fee/)).toBeVisible();
    fireEvent.click(within(paywall).getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("heading", { name: /LIS/ })).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: "Trip history" }));
    const history = screen.getByRole("dialog", { name: "Trip history" });
    expect(within(history).getAllByRole("button", { name: /^LIS/ })).toHaveLength(5);
    fireEvent.click(within(history).getAllByRole("button", { name: /^LIS/ })[0]!);
    expect(runAgent).toHaveBeenCalledTimes(5);

    submitPreset();
    fireEvent.click(await screen.findByRole("button", { name: /Simulate payment/ }));
    expect(screen.getByText("Unlimited searches")).toBeVisible();
    submitPreset();
    snapshot();
    await finish("success");
    expect(runAgent).toHaveBeenCalledTimes(6);
    expect(readTripHistory()).toHaveLength(6);

    page.unmount();
    agent.state = {};
    renderTrip();
    expect(screen.getByText("5 free searches left")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Trip history" }));
    const reopenedHistory = screen.getByRole("dialog", { name: "Trip history" });
    expect(within(reopenedHistory).getAllByRole("button", { name: /^LIS/ })).toHaveLength(6);
    fireEvent.click(within(reopenedHistory).getAllByRole("button", { name: /^Delete LIS/ })[0]!);
    expect(readTripHistory()).toHaveLength(5);
  });

  it("leaves a completed trip accessible when browser storage is full and ignores corrupt records", async () => {
    localStorage.setItem("caseclosed:trip-history:v1:corrupt", "{broken");
    renderTrip();
    submitPreset();
    snapshot();
    await finish("success");
    expect(readTripHistory()).toHaveLength(1);

    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    submitPreset();
    snapshot();
    await finish("success");
    expect(readTripHistory()).toHaveLength(1);
    expect(screen.getByText(/couldn't be saved to browser history/)).toBeVisible();
    expect(screen.getByRole("heading", { name: /LIS/ })).toBeVisible();
    expect(screen.getByText("3 free searches left")).toBeVisible();
  });
});
