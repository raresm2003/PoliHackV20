import {
  TripWorkspaceStateSchema,
  VacationIntentSchema,
  type TripWorkspaceState,
  type VacationIntent,
} from "@vacation/contracts";
import type { RailMessage } from "@/hooks/use-trip-workspace";

// Each trip has its own key so saves and deletions in other tabs cannot replace it.
const TRIP_HISTORY_PREFIX = "caseclosed:trip-history:v1:";

export interface SavedTrip {
  id: string;
  createdAt: string;
  originalIntent: VacationIntent;
  workspace: TripWorkspaceState;
  /** The copilot conversation that belongs to this trip. */
  messages: RailMessage[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isRailMessage(value: unknown): value is RailMessage {
  if (!isRecord(value) || typeof value.id !== "string") return false;
  if (value.role === "user" || value.role === "assistant") return typeof value.content === "string";
  return (
    value.role === "activity" &&
    isRecord(value.activity) &&
    value.activity.role === "activity" &&
    typeof value.activity.id === "string" &&
    typeof value.activity.activityType === "string"
  );
}

/** A trip's saved conversation; trips saved before chats were kept have none. */
function parseMessages(value: unknown): RailMessage[] {
  return Array.isArray(value) && value.every(isRailMessage) ? value : [];
}

function parseSavedTrip(id: string, value: string): SavedTrip | undefined {
  try {
    const record = JSON.parse(value);
    if (record?.id !== id || typeof record.createdAt !== "string" || !Number.isFinite(Date.parse(record.createdAt))) {
      return;
    }
    const originalIntent = VacationIntentSchema.safeParse(record.originalIntent);
    const workspace = TripWorkspaceStateSchema.safeParse(record.workspace);
    if (originalIntent.success && workspace.success) {
      // A bad chat only loses the chat, never the trip.
      return {
        id,
        createdAt: record.createdAt,
        originalIntent: originalIntent.data,
        workspace: workspace.data,
        messages: parseMessages(record.messages),
      };
    }
  } catch {
    // A corrupt record should leave the rest of the history accessible.
  }
}

export function readTripHistory(): SavedTrip[] | null {
  try {
    const storage = window.localStorage;
    const trips: SavedTrip[] = [];
    for (let index = 0; index < storage.length; index++) {
      const key = storage.key(index);
      if (!key?.startsWith(TRIP_HISTORY_PREFIX)) continue;
      const value = storage.getItem(key);
      const trip = value && parseSavedTrip(key.slice(TRIP_HISTORY_PREFIX.length), value);
      if (trip) trips.push(trip);
    }
    return trips.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  } catch {
    return null;
  }
}

/** Saves a new trip; returns its id, or null when it couldn't be saved. */
export function saveTrip(originalIntent: VacationIntent, workspace: TripWorkspaceState): string | null {
  try {
    const storage = window.localStorage;
    const id = crypto.randomUUID();
    const key = TRIP_HISTORY_PREFIX + id;
    if (storage.getItem(key) !== null) return null;
    const trip: SavedTrip = { id, createdAt: new Date().toISOString(), originalIntent, workspace, messages: [] };
    storage.setItem(key, JSON.stringify(trip));
    return id;
  } catch {
    return null;
  }
}

/**
 * Keeps a saved trip in step with the canvas and its conversation. Does
 * nothing if the trip was deleted meanwhile (in this tab or another).
 */
export function updateSavedTrip(id: string, workspace: TripWorkspaceState, messages: RailMessage[]): boolean {
  try {
    const storage = window.localStorage;
    const key = TRIP_HISTORY_PREFIX + id;
    const value = storage.getItem(key);
    const saved = value && parseSavedTrip(id, value);
    if (!saved) return false;
    storage.setItem(key, JSON.stringify({ ...saved, workspace, messages }));
    return true;
  } catch {
    return false;
  }
}

export function deleteSavedTrip(id: string): boolean {
  try {
    window.localStorage.removeItem(TRIP_HISTORY_PREFIX + id);
    return true;
  } catch {
    return false;
  }
}
