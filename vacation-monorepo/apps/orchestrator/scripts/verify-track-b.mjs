import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  TripWorkspaceStateSchema,
  recalculateWorkspacePricing,
} from "@vacation/contracts";

const BASE_URL = (
  process.env.ORCHESTRATOR_URL || "http://localhost:4000"
).replace(/\/+$/, "");
const ORIGIN = "http://localhost:3000";

function round2(n) {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

async function parseSseEvents(response) {
  const body = await response.text();
  const blocks = body.split(/\r?\n\r?\n/);
  const events = [];

  for (const block of blocks) {
    const dataLines = block
      .split(/\r?\n/)
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trimStart());

    if (dataLines.length === 0) continue;
    const raw = dataLines.join("\n");
    if (!raw || raw === "[DONE]") continue;
    events.push(JSON.parse(raw));
  }

  return events;
}

function assertSseOrderingAndSnapshot(events) {
  const runError = events.find((e) => e.type === "RUN_ERROR");
  assert.equal(
    runError,
    undefined,
    `Unexpected RUN_ERROR event: ${runError?.message ?? ""}`
  );

  const runStartedIdx = events.findIndex((e) => e.type === "RUN_STARTED");
  const snapshotIdx = events.findIndex((e) => e.type === "STATE_SNAPSHOT");
  const runFinishedIdx = events.findIndex((e) => e.type === "RUN_FINISHED");

  assert.ok(runStartedIdx >= 0, "Missing RUN_STARTED event");
  assert.ok(snapshotIdx >= 0, "Missing STATE_SNAPSHOT event");
  assert.ok(runFinishedIdx >= 0, "Missing RUN_FINISHED event");
  assert.ok(
    runStartedIdx < snapshotIdx && snapshotIdx < runFinishedIdx,
    `Invalid SSE event order: RUN_STARTED(${runStartedIdx}) -> STATE_SNAPSHOT(${snapshotIdx}) -> RUN_FINISHED(${runFinishedIdx})`
  );

  const snapshotEvent = events[snapshotIdx];
  return TripWorkspaceStateSchema.parse(snapshotEvent.snapshot);
}

const results = [];
let workspace;

async function runStep(name, fn) {
  const started = performance.now();
  try {
    const detail = await fn();
    results.push({
      step: name,
      status: "PASS",
      latencyMs: Math.round(performance.now() - started),
      detail: detail ?? "OK",
    });
  } catch (error) {
    results.push({
      step: name,
      status: "FAIL",
      latencyMs: Math.round(performance.now() - started),
      detail: error instanceof Error ? error.message : String(error),
    });
  }
}

await runStep("1. GET /health + CORS", async () => {
  const res = await fetch(`${BASE_URL}/health`, {
    method: "GET",
    headers: { Origin: ORIGIN },
  });
  assert.equal(res.status, 200, `Expected 200, got ${res.status}`);
  assert.equal(
    res.headers.get("access-control-allow-origin"),
    ORIGIN,
    `Expected Access-Control-Allow-Origin=${ORIGIN}`
  );
  const body = await res.json();
  assert.equal(body.ok, true);
  return "200 OK with CORS header";
});

await runStep("2. POST /ag-ui 21-day window search", async () => {
  const threadId = `verify_trip_${randomUUID().slice(0, 8)}`;
  const res = await fetch(`${BASE_URL}/ag-ui`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "text/event-stream",
      Origin: ORIGIN,
    },
    body: JSON.stringify({
      threadId,
      runId: `run_${randomUUID().slice(0, 8)}`,
      state: {
        formIntent: {
          location: {
            mode: "flexible",
            queries: ["sunny coastal city with great food"],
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
      },
      messages: [
        {
          id: "msg_1",
          role: "user",
          content: "Plan a sunny coastal trip with great food for 2 adults.",
        },
      ],
      tools: [],
      context: [],
    }),
  });

  assert.equal(res.status, 200, `Expected 200, got ${res.status}`);
  const events = await parseSseEvents(res);
  workspace = assertSseOrderingAndSnapshot(events);

  const recalculated = recalculateWorkspacePricing(workspace);
  assert.equal(
    workspace.pricing.flightsTotal,
    recalculated.pricing.flightsTotal,
    "flightsTotal mismatch"
  );
  assert.equal(
    workspace.pricing.stayTotal,
    recalculated.pricing.stayTotal,
    "stayTotal mismatch"
  );
  assert.equal(
    workspace.pricing.activitiesTotal,
    recalculated.pricing.activitiesTotal,
    "activitiesTotal mismatch"
  );
  assert.equal(
    workspace.pricing.grandTotal,
    round2(
      workspace.pricing.flightsTotal +
        workspace.pricing.stayTotal +
        workspace.pricing.activitiesTotal
    ),
    "grandTotal sum mismatch"
  );

  return `tripId=${workspace.tripId} dates=${workspace.selectedDates.start}..${workspace.selectedDates.end}`;
});

await runStep("3. POST /api/swap accommodation (<100ms)", async () => {
  assert.ok(workspace, "Requires workspace from step 2");
  const stayAlt = workspace.slots.accommodation.alternatives[0];
  assert.ok(stayAlt, "Expected at least 1 accommodation alternative");

  const beforeGrandTotal = workspace.pricing.grandTotal;
  const expectedDelta = stayAlt.priceDelta;

  const swapStarted = performance.now();
  const res = await fetch(`${BASE_URL}/api/swap`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: ORIGIN },
    body: JSON.stringify({
      tripId: workspace.tripId,
      slot: "accommodation",
      alternativeId: stayAlt.id,
    }),
  });
  const swapLatencyMs = performance.now() - swapStarted;

  assert.equal(res.status, 200, `Expected 200, got ${res.status}`);
  assert.ok(
    swapLatencyMs < 100,
    `Expected swap latency < 100ms, got ${Math.round(swapLatencyMs)}ms`
  );

  const payload = await res.json();
  assert.equal(payload.requiresDateResync, false);
  workspace = TripWorkspaceStateSchema.parse(payload.workspace);

  assert.equal(
    workspace.pricing.grandTotal,
    round2(beforeGrandTotal + expectedDelta),
    `Expected grandTotal ${round2(beforeGrandTotal + expectedDelta)}, got ${workspace.pricing.grandTotal}`
  );

  return `delta=${expectedDelta} in ${Math.round(swapLatencyMs)}ms`;
});

await runStep("4. POST /api/swap shifted flight + POST /api/resync", async () => {
  assert.ok(workspace, "Requires workspace from step 3");
  const shiftedAlt = workspace.slots.flight.alternatives.find(
    (alt) =>
      alt.departureDate !== workspace.selectedDates.start ||
      alt.returnDate !== workspace.selectedDates.end
  );
  assert.ok(
    shiftedAlt,
    "Expected at least 1 shifted-date flight alternative in flight.alternatives"
  );

  const swapRes = await fetch(`${BASE_URL}/api/swap`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: ORIGIN },
    body: JSON.stringify({
      tripId: workspace.tripId,
      slot: "flight",
      alternativeId: shiftedAlt.id,
    }),
  });
  assert.equal(swapRes.status, 200, `Expected 200 on flight swap, got ${swapRes.status}`);
  const swapData = await swapRes.json();
  assert.equal(swapData.requiresDateResync, true);
  assert.equal(swapData.workspace.slots.flight.locked, true);

  const resyncRes = await fetch(`${BASE_URL}/api/resync`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: ORIGIN },
    body: JSON.stringify({ tripId: workspace.tripId }),
  });
  assert.equal(
    resyncRes.status,
    200,
    `Expected 200 on resync, got ${resyncRes.status}`
  );
  const resyncData = await resyncRes.json();
  workspace = TripWorkspaceStateSchema.parse(resyncData.workspace);

  assert.equal(
    workspace.slots.accommodation.selected.checkIn,
    workspace.slots.flight.selected.departureDate
  );
  assert.equal(
    workspace.slots.accommodation.selected.checkOut,
    workspace.slots.flight.selected.returnDate
  );

  return `resynced stay to ${workspace.selectedDates.start}..${workspace.selectedDates.end}`;
});

await runStep("5. POST /ag-ui reroll quieter stays with kitchen", async () => {
  assert.ok(workspace, "Requires workspace from step 4");
  const lockedFlightId = workspace.slots.flight.selected.id;

  const res = await fetch(`${BASE_URL}/ag-ui`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "text/event-stream",
      Origin: ORIGIN,
    },
    body: JSON.stringify({
      threadId: workspace.tripId,
      runId: `run_${randomUUID().slice(0, 8)}`,
      state: workspace,
      messages: [
        {
          id: "msg_2",
          role: "user",
          content: "Find quieter stays with a kitchen",
        },
      ],
      tools: [],
      context: [],
    }),
  });

  assert.equal(res.status, 200, `Expected 200, got ${res.status}`);
  const events = await parseSseEvents(res);
  const updated = assertSseOrderingAndSnapshot(events);

  assert.equal(
    updated.slots.flight.selected.id,
    lockedFlightId,
    "Locked flight selected.id must not change during stay reroll"
  );
  workspace = updated;
  return `flight preserved (${lockedFlightId})`;
});

await runStep("6. POST /ag-ui hardMax=100 over-budget fallback", async () => {
  const threadId = `verify_overbudget_${randomUUID().slice(0, 8)}`;
  const res = await fetch(`${BASE_URL}/ag-ui`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "text/event-stream",
      Origin: ORIGIN,
    },
    body: JSON.stringify({
      threadId,
      runId: `run_${randomUUID().slice(0, 8)}`,
      state: {
        formIntent: {
          location: {
            mode: "flexible",
            queries: ["Lisbon"],
            originIata: "OTP",
          },
          period: {
            mode: "window",
            startDate: "2027-06-01",
            endDate: "2027-06-21",
            tripLengthDays: { min: 3, max: 5 },
            preferWeekends: false,
          },
          party: { adults: 2 },
          budget: {
            currency: "EUR",
            target: 80,
            hardMax: 100,
            priority: "cheapest",
          },
        },
      },
      messages: [
        {
          id: "msg_ob",
          role: "user",
          content: "Plan a trip to Lisbon under 100 EUR total.",
        },
      ],
      tools: [],
      context: [],
    }),
  });

  assert.equal(res.status, 200, `Expected 200, got ${res.status}`);
  const events = await parseSseEvents(res);
  const overBudgetWorkspace = assertSseOrderingAndSnapshot(events);
  assert.equal(
    overBudgetWorkspace.pricing.withinHardMax,
    false,
    "Expected withinHardMax === false when hardMax=100"
  );

  return `grandTotal=${overBudgetWorkspace.pricing.grandTotal}, withinHardMax=false`;
});

console.log("\nTrack B End-to-End Verification\n");
console.table(results);

const failedCount = results.filter((r) => r.status === "FAIL").length;
if (failedCount > 0) {
  console.error(`\n${failedCount}/${results.length} checks failed.`);
  process.exitCode = 1;
} else {
  console.log(`\nAll ${results.length}/${results.length} checks passed.`);
}
