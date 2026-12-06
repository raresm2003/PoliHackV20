import {
  TripWorkspaceStateSchema,
  VacationIntentSchema,
  type TripWorkspaceState,
  type VacationIntent,
} from "@vacation/contracts";

// Each trip has its own key so saves and deletions in other tabs cannot replace it.
const TRIP_HISTORY_PREFIX = "caseclosed:trip-history:v1:";

export interface SavedTrip {
  id: string;
  createdAt: string;
  originalIntent: VacationIntent;
  workspace: TripWorkspaceState;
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
      return { id, createdAt: record.createdAt, originalIntent: originalIntent.data, workspace: workspace.data };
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

export function saveTrip(originalIntent: VacationIntent, workspace: TripWorkspaceState): boolean {
  try {
    const storage = window.localStorage;
    const id = crypto.randomUUID();
    const key = TRIP_HISTORY_PREFIX + id;
    if (storage.getItem(key) !== null) return false;
    const trip: SavedTrip = { id, createdAt: new Date().toISOString(), originalIntent, workspace };
    storage.setItem(key, JSON.stringify(trip));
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
