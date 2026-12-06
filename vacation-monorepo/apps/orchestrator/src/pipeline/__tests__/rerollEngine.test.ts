import type { RunAgentInput } from "@ag-ui/core";
import {
  recalculateWorkspacePricing,
  type ActivityOption,
  type FlightOption,
  type StayOption,
  type TripWorkspaceState,
} from "@vacation/contracts";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockGenerateStructured } = vi.hoisted(() => ({
  mockGenerateStructured: vi.fn(),
}));

vi.mock("../../llm/client.js", () => ({
  generateStructured: mockGenerateStructured,
}));

import type { AgUiEmitter } from "../../agui/emitter.js";
import { createOrchestratorApp } from "../../index.js";
import { createSessionStore } from "../../store/sessions.js";
import { createMcpTravelTools } from "../../tools/mcpTools.js";
import type { TravelToolProvider } from "../intentPlanner.js";
import { handleAgentTurn } from "../rerollEngine.js";

function createLockedFlightWorkspace(): TripWorkspaceState {
  const base: TripWorkspaceState = {
    tripId: "trip_reroll_01",
    intent: {
      location: {
        mode: "flexible",
        queries: ["Lisbon"],
        originIata: "OTP",
        maxFlightHours: 6,
      },
      period: {
        mode: "window",
        startDate: "2027-05-10",
        endDate: "2027-05-30",
        tripLengthDays: { min: 3, max: 5 },
        preferWeekends: false,
      },
      party: { adults: 2 },
      budget: {
        currency: "EUR",
        target: 1400,
        hardMax: 1650,
        priority: "balanced",
      },
      activities: {
        tags: ["coast", "food"],
      },
    },
    selectedDates: {
      start: "2027-05-11",
      end: "2027-05-15",
    },
    windowRationale: "May 11-15 pairs low fares with sunny weather.",
    weatherSummary: {
      avgTempC: 22,
      rainChancePct: 8,
      summary: "Sunny and 22°C.",
    },
    slots: {
      flight: {
        selected: {
          id: "flt_locked_0511",
          provider: "duffel_sandbox",
          airlineName: "TAP Air Portugal",
          airlineCode: "TP",
          originIata: "OTP",
          destinationIata: "LIS",
          departureDate: "2027-05-11",
          returnDate: "2027-05-15",
          outboundDepartureTime: "2027-05-11T12:40:00+03:00",
          outboundArrivalTime: "2027-05-11T15:05:00+01:00",
          returnDepartureTime: "2027-05-15T16:10:00+01:00",
          returnArrivalTime: "2027-05-15T22:20:00+03:00",
          stops: 0,
          durationMinutes: 265,
          totalPrice: 400,
          currency: "EUR",
        },
        alternatives: [
          {
            id: "flt_alt_1",
            provider: "duffel_sandbox",
            airlineName: "Duffel Air",
            airlineCode: "ZZ",
            originIata: "OTP",
            destinationIata: "LIS",
            departureDate: "2027-05-11",
            returnDate: "2027-05-15",
            outboundDepartureTime: "2027-05-11T06:00:00+03:00",
            outboundArrivalTime: "2027-05-11T11:30:00+01:00",
            returnDepartureTime: "2027-05-15T12:30:00+01:00",
            returnArrivalTime: "2027-05-15T22:30:00+03:00",
            stops: 1,
            durationMinutes: 360,
            totalPrice: 280,
            currency: "EUR",
            tradeoffArchetype: "value",
            tradeoffLabel: "-€120 · 1 stop",
            priceDelta: -120,
          },
        ],
        locked: true,
      },
      accommodation: {
        selected: {
          id: "stay_old_party",
          provider: "liteapi_sandbox",
          name: "Bairro Alto Hostel",
          neighborhood: "Bairro Alto",
          rating: 7.9,
          reviewCount: 300,
          checkIn: "2027-05-11",
          checkOut: "2027-05-15",
          nightlyPrice: 150,
          totalPrice: 600,
          currency: "EUR",
          amenities: ["Free Wi-Fi"],
          cancellationPolicy: "Free cancellation",
        },
        alternatives: [],
        locked: false,
      },
      activities: {
        items: [
          {
            id: "act_food",
            provider: "geoapify",
            name: "Alfama Food Walk",
            category: "food",
            neighborhood: "Alfama",
            durationHours: 3,
            estimatedPrice: 100,
            currency: "EUR",
            weatherFriendly: "outdoor",
            description: "Food walk.",
            coordinates: { lat: 38.7118, lng: -9.13 },
          },
        ],
        locked: false,
      },
    },
    pricing: {
      flightsTotal: 400,
      stayTotal: 600,
      activitiesTotal: 100,
      grandTotal: 1100,
      currency: "EUR",
      remainingBudget: 300,
      withinHardMax: true,
      lastVerifiedAt: "2026-12-05T14:00:00Z",
    },
    dataSource: "sandbox",
  };

  return recalculateWorkspacePricing(base);
}

function createMockEmitter(): {
  emit: AgUiEmitter;
  events: Array<{ kind: string; payload: unknown }>;
  snapshots: TripWorkspaceState[];
  messages: string[];
  steps: Array<{ event: "start" | "finish"; stepName: string }>;
} {
  const events: Array<{ kind: string; payload: unknown }> = [];
  const snapshots: TripWorkspaceState[] = [];
  const messages: string[] = [];
  const steps: Array<{ event: "start" | "finish"; stepName: string }> = [];

  const emit: AgUiEmitter = {
    runStarted: (threadId, runId) =>
      events.push({ kind: "runStarted", payload: { threadId, runId } }),
    stepStarted: (stepName) => {
      steps.push({ event: "start", stepName });
      events.push({ kind: "stepStarted", payload: stepName });
    },
    stepFinished: (stepName) => {
      steps.push({ event: "finish", stepName });
      events.push({ kind: "stepFinished", payload: stepName });
    },
    stateSnapshot: (workspace) => {
      snapshots.push(workspace);
      events.push({ kind: "stateSnapshot", payload: workspace });
    },
    textMessage: (messageId, text) => {
      messages.push(text);
      events.push({ kind: "textMessage", payload: { messageId, text } });
    },
    runFinished: (threadId, runId) =>
      events.push({ kind: "runFinished", payload: { threadId, runId } }),
    runError: (message) =>
      events.push({ kind: "runError", payload: message }),
  };

  return { emit, events, snapshots, messages, steps };
}

function makeFreshKitchenStays(): StayOption[] {
  return [
    {
      id: "stay_quiet_kitchen_main",
      provider: "liteapi_sandbox",
      name: "Estrela Garden Apartments",
      neighborhood: "Estrela",
      rating: 9.2,
      reviewCount: 410,
      checkIn: "2027-05-11",
      checkOut: "2027-05-15",
      nightlyPrice: 145,
      totalPrice: 580,
      currency: "EUR",
      amenities: ["Kitchen", "Quiet street", "Free Wi-Fi"],
      cancellationPolicy: "Free cancellation",
    },
    {
      id: "stay_quiet_kitchen_value",
      provider: "liteapi_sandbox",
      name: "Campo de Ourique Studio",
      neighborhood: "Campo de Ourique",
      rating: 8.7,
      reviewCount: 220,
      checkIn: "2027-05-11",
      checkOut: "2027-05-15",
      nightlyPrice: 110,
      totalPrice: 440,
      currency: "EUR",
      amenities: ["Kitchenette", "Quiet courtyard"],
      cancellationPolicy: "Free cancellation",
    },
    {
      id: "stay_quiet_kitchen_comfort",
      provider: "liteapi_sandbox",
      name: "Lapa Residence Suites",
      neighborhood: "Lapa",
      rating: 9.5,
      reviewCount: 680,
      checkIn: "2027-05-11",
      checkOut: "2027-05-15",
      nightlyPrice: 195,
      totalPrice: 780,
      currency: "EUR",
      amenities: ["Full kitchen", "Terrace", "Soundproof rooms"],
      cancellationPolicy: "Free cancellation",
    },
    {
      id: "stay_quiet_kitchen_wildcard",
      provider: "liteapi_sandbox",
      name: "Príncipe Real Townhouse",
      neighborhood: "Príncipe Real",
      rating: 9.0,
      reviewCount: 340,
      checkIn: "2027-05-11",
      checkOut: "2027-05-15",
      nightlyPrice: 165,
      totalPrice: 660,
      currency: "EUR",
      amenities: ["Kitchen", "Garden view"],
      cancellationPolicy: "Free cancellation",
    },
  ];
}

describe("rerollEngine handleAgentTurn", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("keeps locked flight unchanged with 0 searchFlights calls and updates accommodation with 3 fresh alternatives", async () => {
    const initialWorkspace = createLockedFlightWorkspace();
    initialWorkspace.destinationCity = "Lisbon";
    initialWorkspace.intent.location.queries = ["sunny coastal city"];
    const sessions = createSessionStore();
    sessions.set(initialWorkspace);

    const freshStays = makeFreshKitchenStays();
    const tools: TravelToolProvider = {
      getPriceWindow: vi.fn(),
      getWeather: vi.fn(),
      searchFlights: vi.fn(),
      searchStays: vi.fn(async () => freshStays),
      searchActivities: vi.fn(),
    };

    // 1st LLM call: classify turn (even if LLM includes "flight" in targetSlots, lock guard filters it out)
    // 2nd LLM call: partial curation for accommodation
    mockGenerateStructured
      .mockResolvedValueOnce({
        action: "partial_reroll",
        targetSlots: ["flight", "accommodation"],
        intentPatch: {
          stayNotes: "quieter stays with a kitchen",
        },
        conversationalReply: "Searching for quieter stays with a kitchen.",
      })
      .mockResolvedValueOnce({
        primaryStayId: "stay_quiet_kitchen_main",
        stayAlternatives: [
          {
            id: "stay_quiet_kitchen_value",
            tradeoffArchetype: "value",
            tradeoffLabel: "Cozy studio · kitchenette",
          },
          {
            id: "stay_quiet_kitchen_comfort",
            tradeoffArchetype: "comfort",
            tradeoffLabel: "Soundproof suite · full kitchen",
          },
          {
            id: "stay_quiet_kitchen_wildcard",
            tradeoffArchetype: "wildcard",
            tradeoffLabel: "Príncipe Real garden townhouse",
          },
        ],
        summary:
          "Updated accommodation to quieter stays with a kitchen while keeping your locked flight.",
      });

    const { emit, snapshots, messages } = createMockEmitter();

    const input: RunAgentInput = {
      threadId: initialWorkspace.tripId,
      runId: "run_reroll_1",
      state: initialWorkspace,
      messages: [
        {
          id: "u1",
          role: "user",
          content: "quieter stays with a kitchen",
        },
      ],
      tools: [],
      context: [],
    };

    await handleAgentTurn({ input, tools, emit, sessions });

    // Locked flight: 0 searchFlights calls, 0 searchActivities calls, searchStays called once
    expect(tools.searchFlights).toHaveBeenCalledTimes(0);
    expect(tools.searchActivities).toHaveBeenCalledTimes(0);
    expect(tools.searchStays).toHaveBeenCalledTimes(1);
    expect(tools.searchStays).toHaveBeenCalledWith(
      expect.objectContaining({
        destination: "Lisbon",
        checkIn: "2027-05-11",
        checkOut: "2027-05-15",
        notes: "quieter stays with a kitchen",
      })
    );

    expect(snapshots).toHaveLength(1);
    const updated = snapshots[0]!;
    expect(updated.destinationCity).toBe("Lisbon");

    // Locked flight is completely unchanged
    expect(updated.slots.flight).toEqual(initialWorkspace.slots.flight);
    expect(updated.slots.activities).toEqual(initialWorkspace.slots.activities);

    // Accommodation updated with 3 fresh alternatives
    expect(updated.slots.accommodation.selected.id).toBe(
      "stay_quiet_kitchen_main"
    );
    expect(updated.slots.accommodation.alternatives).toHaveLength(3);
    expect(
      updated.slots.accommodation.alternatives.map((a) => a.id)
    ).toEqual([
      "stay_quiet_kitchen_value",
      "stay_quiet_kitchen_comfort",
      "stay_quiet_kitchen_wildcard",
    ]);

    // Pricing recalculated: 400 + 580 + 100 = 1080
    expect(updated.pricing.stayTotal).toBe(580);
    expect(updated.pricing.grandTotal).toBe(1080);
    expect(updated.slots.accommodation.alternatives.map((a) => a.priceDelta)).toEqual([
      -140, // 440 - 580
      200, // 780 - 580
      80, // 660 - 580
    ]);
    // The reply describes what actually changed, from the workspace itself.
    expect(messages[0]).toBe(
      "New stay: Estrela Garden Apartments in Estrela, rated 9.2/10, €580 total (−€20).\nTrip total: €1,080 (−€20)."
    );
  });

  it("always replaces the current stay, even when the search returns it again and the LLM re-picks it", async () => {
    const initialWorkspace = createLockedFlightWorkspace();
    const current = initialWorkspace.slots.accommodation.selected;
    const tools: TravelToolProvider = {
      getPriceWindow: vi.fn(),
      getWeather: vi.fn(),
      searchFlights: vi.fn(),
      // Same hotel under a fresh provider ID, plus genuinely new ones.
      searchStays: vi.fn(async () => [
        { ...current, id: "stay_old_party_requoted" },
        ...makeFreshKitchenStays(),
      ]),
      searchActivities: vi.fn(),
    };

    mockGenerateStructured
      // The router files a clear change request as a question...
      .mockResolvedValueOnce({
        action: "answer_question",
        targetSlots: [],
        conversationalReply: "You're staying at Bairro Alto Hostel.",
      })
      // ...and the curator tries to keep the same hotel.
      .mockResolvedValueOnce({ primaryStayId: "stay_old_party_requoted" });

    const { emit, snapshots, messages } = createMockEmitter();
    await handleAgentTurn({
      input: {
        threadId: initialWorkspace.tripId,
        runId: "run_new_stays",
        state: initialWorkspace,
        messages: [{ id: "u1", role: "user", content: "give me new accommodations" }],
        tools: [],
        context: [],
      },
      tools,
      emit,
    });

    expect(tools.searchStays).toHaveBeenCalledTimes(1);
    expect(tools.searchActivities).not.toHaveBeenCalled();
    const curationPrompt = String(mockGenerateStructured.mock.calls[1]?.[0]?.prompt);
    expect(curationPrompt).not.toContain(current.name);

    const updated = snapshots[0]!;
    expect(updated.slots.accommodation.selected.name).not.toBe(current.name);
    expect(
      updated.slots.accommodation.alternatives.map((a) => a.name)
    ).not.toContain(current.name);
    expect(updated.slots.activities).toEqual(initialWorkspace.slots.activities);
    expect(messages[0]).toMatch(/^New stay: /);
  });

  it("replaces the activity list with new ranked picks when asked for other experiences", async () => {
    const initialWorkspace = createLockedFlightWorkspace();
    const current = initialWorkspace.slots.activities.items[0]!;
    const activity = (id: string, name: string, price: number): ActivityOption => ({
      ...current,
      id,
      name,
      estimatedPrice: price,
      weatherFriendly: "indoor",
    });
    const fresh = Array.from({ length: 9 }, (_, i) =>
      activity(`act_new_${i}`, `New Place ${i}`, 10)
    );
    const tools: TravelToolProvider = {
      getPriceWindow: vi.fn(),
      getWeather: vi.fn(),
      searchFlights: vi.fn(),
      searchStays: vi.fn(),
      // The current activity comes back again, under a new provider ID.
      searchActivities: vi.fn(async () => [{ ...current, id: "act_food_v2" }, ...fresh]),
    };

    mockGenerateStructured.mockResolvedValueOnce({
      action: "partial_reroll",
      targetSlots: ["activities"],
      conversationalReply: "Finding other experiences.",
    });

    const { emit, snapshots, messages } = createMockEmitter();
    await handleAgentTurn({
      input: {
        threadId: initialWorkspace.tripId,
        runId: "run_new_activities",
        state: initialWorkspace,
        messages: [{ id: "u1", role: "user", content: "show me other experiences" }],
        tools: [],
        context: [],
      },
      tools,
      emit,
    });

    // Activities need no LLM curation: only the routing call ran.
    expect(mockGenerateStructured).toHaveBeenCalledTimes(1);
    expect(tools.searchStays).not.toHaveBeenCalled();
    const updated = snapshots[0]!;
    const names = updated.slots.activities.items.map((a) => a.name);
    expect(names).toHaveLength(8);
    expect(names).not.toContain(current.name);
    expect(names[0]).toBe("New Place 0");
    expect(updated.pricing.activitiesTotal).toBe(80);
    expect(updated.slots.accommodation).toEqual(initialWorkspace.slots.accommodation);
    expect(messages[0]).toMatch(/^New activities: 8 new picks in your list, led by New Place 0, New Place 1 and New Place 2\./);
  });

  it("says so plainly when there is no other stay to offer", async () => {
    const initialWorkspace = createLockedFlightWorkspace();
    const current = initialWorkspace.slots.accommodation.selected;
    const tools: TravelToolProvider = {
      getPriceWindow: vi.fn(),
      getWeather: vi.fn(),
      searchFlights: vi.fn(),
      searchStays: vi.fn(async () => [current]),
      searchActivities: vi.fn(),
    };

    mockGenerateStructured.mockResolvedValueOnce({
      action: "partial_reroll",
      targetSlots: ["accommodation"],
      conversationalReply: "Looking.",
    });

    const { emit, snapshots, messages } = createMockEmitter();
    await handleAgentTurn({
      input: {
        threadId: initialWorkspace.tripId,
        runId: "run_no_stays",
        state: initialWorkspace,
        messages: [{ id: "u1", role: "user", content: "different hotel please" }],
        tools: [],
        context: [],
      },
      tools,
      emit,
    });

    // No curation call: there was nothing to curate.
    expect(mockGenerateStructured).toHaveBeenCalledTimes(1);
    expect(snapshots[0]!.slots.accommodation.selected.id).toBe(current.id);
    expect(messages[0]).toContain("couldn't find another stay");
    expect(messages[0]).toContain(current.name);
  });

  it.each([
    ["Sibiu", "Alba Iulia"],
    ["Alba Iulia", "Sibiu"],
  ])("keeps trips to %s and %s separate when both fly to SBZ", async (first, second) => {
    const sample = createLockedFlightWorkspace();
    const flight = { ...sample.slots.flight.selected, destinationIata: "SBZ" };
    const activity = sample.slots.activities.items[0]!;
    const tools = createMcpTravelTools({
      connect: async () => ({
        close: async () => {},
        callTool: (async ({ name, arguments: args }: { name: string; arguments: Record<string, unknown> }) => {
          const city = args.cityName;
          const data = name === "search_flights"
            ? [flight]
            : name === "search_stays"
              ? [{ ...sample.slots.accommodation.selected, name: `${city} Hotel` }]
              : [
                  { ...activity, name: `${city} Walk` },
                  { ...activity, id: "museum", name: `${city} Museum`, category: "museum" },
                ];
          return { content: [{ type: "text", text: JSON.stringify({ data }) }] };
        }) as never,
      }),
    });
    const sessions = createSessionStore();

    for (const city of [first, second, first]) {
      const { emit, snapshots } = createMockEmitter();
      const intent = {
        ...sample.intent,
        location: { mode: "exact", queries: [city], originIata: "OTP" },
        period: { mode: "exact", startDate: flight.departureDate, endDate: flight.returnDate },
      };
      mockGenerateStructured
        .mockResolvedValueOnce({
          intent,
          candidateDestinations: [{ city, country: "Romania", iataCode: "SBZ", lat: 46, lng: 24 }],
        })
        .mockResolvedValueOnce({
          primaryFlightId: flight.id,
          flightAlternatives: [],
          primaryStayId: sample.slots.accommodation.selected.id,
          stayAlternatives: [],
          windowRationale: `An itinerary for ${city}.`,
        });
      const tripId = `trip_${city}`;
      await handleAgentTurn({
        input: {
          threadId: tripId,
          runId: `run_${city}`,
          state: { tripId, formIntent: intent },
          messages: [],
          tools: [],
          context: [],
          forwardedProps: { command: { type: "plan" } },
        },
        tools,
        emit,
        sessions,
      });
      expect(snapshots[0]?.destinationCity).toBe(city);
      expect(snapshots[0]?.slots.flight.selected.destinationIata).toBe("SBZ");
      expect(snapshots[0]?.slots.accommodation.selected.name).toBe(`${city} Hotel`);
      expect(snapshots[0]?.slots.activities.items.map((a) => a.name)).toEqual([
        `${city} Walk`,
        `${city} Museum`,
      ]);
      expect(sessions.get(tripId)?.destinationCity).toBe(city);
    }
  });

  it("explains when all requested slots are locked without calling travel APIs", async () => {
    const initialWorkspace = createLockedFlightWorkspace();
    initialWorkspace.slots.accommodation.locked = true;

    const tools: TravelToolProvider = {
      getPriceWindow: vi.fn(),
      getWeather: vi.fn(),
      searchFlights: vi.fn(),
      searchStays: vi.fn(),
      searchActivities: vi.fn(),
    };

    mockGenerateStructured.mockResolvedValueOnce({
      action: "partial_reroll",
      targetSlots: ["accommodation"],
      conversationalReply: "Searching stays.",
    });

    const { emit, snapshots, messages } = createMockEmitter();

    await handleAgentTurn({
      input: {
        threadId: initialWorkspace.tripId,
        runId: "run_locked",
        state: initialWorkspace,
        messages: [{ id: "u1", role: "user", content: "find cheaper hotels" }],
        tools: [],
        context: [],
      },
      tools,
      emit,
    });

    expect(tools.searchFlights).not.toHaveBeenCalled();
    expect(tools.searchStays).not.toHaveBeenCalled();
    expect(snapshots).toHaveLength(0);
    expect(messages[0]).toMatch(/locked/i);
  });

  it("treats a forwardedProps 'plan' command as a fresh search, ignoring the stored workspace and earlier chat", async () => {
    const existing = createLockedFlightWorkspace();
    const sessions = createSessionStore();
    sessions.set(existing);

    const tools: TravelToolProvider = {
      getPriceWindow: vi.fn(),
      getWeather: vi.fn(),
      searchFlights: vi.fn(),
      searchStays: vi.fn(),
      searchActivities: vi.fn(),
    };
    // Stop the run at the first LLM call; only its routing matters here.
    mockGenerateStructured.mockRejectedValueOnce(new Error("stop after routing"));

    const formIntent = {
      location: { mode: "exact", queries: ["Porto"], originIata: "OTP" },
      period: { mode: "exact", startDate: "2027-06-01", endDate: "2027-06-05" },
      party: { adults: 2 },
      budget: { currency: "EUR", hardMax: 1200, priority: "balanced" },
    };
    const { emit } = createMockEmitter();

    await expect(
      handleAgentTurn({
        input: {
          threadId: existing.tripId,
          runId: "run_plan",
          state: { tripId: "trip_fresh_plan", formIntent },
          messages: [{ id: "u1", role: "user", content: "cheaper flights please" }],
          tools: [],
          context: [],
          forwardedProps: { command: { type: "plan" } },
        },
        tools,
        emit,
        sessions,
      })
    ).rejects.toThrow("stop after routing");

    expect(mockGenerateStructured).toHaveBeenCalledTimes(1);
    const call = mockGenerateStructured.mock.calls[0]![0] as { prompt: string; instructions: string };
    // Routed to the intent planner (not the follow-up classifier), with no chat message.
    expect(call.instructions).toMatch(/intent normalization planner/);
    expect(call.prompt).toContain('"Porto"');
    expect(call.prompt).toContain("userMessage: (none provided");
    expect(call.prompt).not.toContain("cheaper flights");
  });

  it("answers questions directly from current workspace without calling travel APIs", async () => {
    const initialWorkspace = createLockedFlightWorkspace();
    const tools: TravelToolProvider = {
      getPriceWindow: vi.fn(),
      getWeather: vi.fn(),
      searchFlights: vi.fn(),
      searchStays: vi.fn(),
      searchActivities: vi.fn(),
    };

    mockGenerateStructured.mockResolvedValueOnce({
      action: "answer_question",
      targetSlots: [],
      conversationalReply:
        "Your current trip total is €1,100 (€400 flight, €600 hotel, €100 food walk) for May 11-15.",
    });

    const { emit, snapshots, messages } = createMockEmitter();

    await handleAgentTurn({
      input: {
        threadId: initialWorkspace.tripId,
        runId: "run_qa",
        state: initialWorkspace,
        messages: [
          { id: "u1", role: "user", content: "What is my current total?" },
        ],
        tools: [],
        context: [],
      },
      tools,
      emit,
    });

    expect(tools.searchFlights).not.toHaveBeenCalled();
    expect(tools.searchStays).not.toHaveBeenCalled();
    expect(tools.searchActivities).not.toHaveBeenCalled();
    expect(snapshots).toHaveLength(0);
    expect(messages[0]).toContain("€1,100");
  });

  it("executes the full pipeline and streams SSE events over POST /ag-ui with CORS for localhost:3000", async () => {
    const sessions = createSessionStore();
    const stays = makeFreshKitchenStays();
    const flight: FlightOption = {
      id: "flt_full_1",
      provider: "duffel_sandbox",
      airlineName: "TAP Air Portugal",
      airlineCode: "TP",
      originIata: "OTP",
      destinationIata: "LIS",
      departureDate: "2027-05-11",
      returnDate: "2027-05-15",
      outboundDepartureTime: "2027-05-11T12:40:00+03:00",
      outboundArrivalTime: "2027-05-11T15:05:00+01:00",
      returnDepartureTime: "2027-05-15T16:10:00+01:00",
      returnArrivalTime: "2027-05-15T22:20:00+03:00",
      stops: 0,
      durationMinutes: 265,
      totalPrice: 380,
      currency: "EUR",
    };
    const activities: ActivityOption[] = [
      {
        id: "act_1",
        provider: "geoapify",
        name: "Alfama Walk",
        category: "food",
        neighborhood: "Alfama",
        durationHours: 3,
        estimatedPrice: 60,
        currency: "EUR",
        weatherFriendly: "outdoor",
        description: "Food walk.",
      },
      {
        id: "act_2",
        provider: "geoapify",
        name: "Sunset Sail",
        category: "coast",
        neighborhood: "Belém",
        durationHours: 2,
        estimatedPrice: 80,
        currency: "EUR",
        weatherFriendly: "outdoor",
        description: "Sail.",
      },
    ];

    const tools: TravelToolProvider = {
      getPriceWindow: vi.fn(async () => [
        { date: "2027-05-11", price: 380, currency: "EUR" },
        { date: "2027-05-15", price: 380, currency: "EUR" },
      ]),
      getWeather: vi.fn(async () => [
        { date: "2027-05-11", avgTempC: 22, rainChancePct: 10 },
      ]),
      searchFlights: vi.fn(async () => [flight]),
      searchStays: vi.fn(async () => stays),
      searchActivities: vi.fn(async () => activities),
    };

    // 1st LLM call: planIntentAndWindows
    // 2nd LLM call: curateWorkspace
    mockGenerateStructured
      .mockResolvedValueOnce({
        intent: {
          location: { mode: "exact", queries: ["Lisbon"], originIata: "OTP" },
          period: {
            mode: "exact",
            startDate: "2027-05-11",
            endDate: "2027-05-15",
          },
          party: { adults: 2 },
          budget: { currency: "EUR", hardMax: 1650, priority: "balanced" },
          activities: { tags: ["food"] },
        },
        candidateDestinations: [
          {
            city: "Lisbon",
            country: "Portugal",
            iataCode: "LIS",
            lat: 38.7223,
            lng: -9.1393,
          },
        ],
      })
      .mockResolvedValueOnce({
        primaryFlightId: "flt_full_1",
        flightAlternatives: [],
        primaryStayId: "stay_quiet_kitchen_main",
        stayAlternatives: [
          {
            id: "stay_quiet_kitchen_value",
            tradeoffArchetype: "value",
            tradeoffLabel: "Studio",
          },
        ],
        primaryActivityIds: ["act_1", "act_2"],
        activityAlternatives: [],
        windowRationale: "Exact May 11-15 Lisbon itinerary fits well under budget.",
      });

    const app = createOrchestratorApp({ sessions, tools });

    const res = await app.request("/ag-ui", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "http://localhost:3000",
        Accept: "text/event-stream",
      },
      body: JSON.stringify({
        threadId: "thread_new_1",
        runId: "run_new_1",
        state: {
          formIntent: {
            location: { mode: "exact", queries: ["Lisbon"], originIata: "OTP" },
            period: {
              mode: "exact",
              startDate: "2027-05-11",
              endDate: "2027-05-15",
            },
            party: { adults: 2 },
            budget: { currency: "EUR", hardMax: 1650, priority: "balanced" },
          },
        },
        messages: [{ id: "m1", role: "user", content: "Plan Lisbon for 2" }],
        tools: [],
        context: [],
      }),
    });

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/event-stream");
    expect(res.headers.get("cache-control")).toBe("no-cache");
    expect(res.headers.get("access-control-allow-origin")).toBe(
      "http://localhost:3000"
    );

    const sseBody = await res.text();
    expect(sseBody).toContain('"type":"RUN_STARTED"');
    expect(sseBody).toContain('"stepName":"intent_planning"');
    expect(sseBody).toContain('"stepName":"tool_search"');
    expect(sseBody).toContain('"stepName":"feasibility_filtering"');
    expect(sseBody).toContain('"stepName":"curation"');
    expect(sseBody).toContain('"type":"STATE_SNAPSHOT"');
    expect(sseBody).toContain('"type":"TEXT_MESSAGE_START"');
    expect(sseBody).toContain('"type":"TEXT_MESSAGE_CONTENT"');
    expect(sseBody).toContain('"type":"TEXT_MESSAGE_END"');
    expect(sseBody).toContain('"type":"RUN_FINISHED"');
    expect(sessions.get("thread_new_1")?.pricing.grandTotal).toBe(1100); // 380 + 580 + 140
  });
});
