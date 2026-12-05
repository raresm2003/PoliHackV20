import type { TripWorkspaceState } from "@vacation/contracts";

export interface SessionStore {
  get(tripId: string): TripWorkspaceState | undefined;
  set(workspace: TripWorkspaceState): TripWorkspaceState;
  has(tripId: string): boolean;
  delete(tripId: string): boolean;
  list(): TripWorkspaceState[];
  clear(): void;
}

export function createSessionStore(): SessionStore {
  const store = new Map<string, TripWorkspaceState>();

  return {
    get(tripId: string): TripWorkspaceState | undefined {
      return store.get(tripId);
    },
    set(workspace: TripWorkspaceState): TripWorkspaceState {
      store.set(workspace.tripId, workspace);
      return workspace;
    },
    has(tripId: string): boolean {
      return store.has(tripId);
    },
    delete(tripId: string): boolean {
      return store.delete(tripId);
    },
    list(): TripWorkspaceState[] {
      return [...store.values()];
    },
    clear(): void {
      store.clear();
    },
  };
}

export const defaultSessionStore = createSessionStore();

export function getTripSession(
  tripId: string
): TripWorkspaceState | undefined {
  return defaultSessionStore.get(tripId);
}

export function saveTripSession(
  workspace: TripWorkspaceState
): TripWorkspaceState {
  return defaultSessionStore.set(workspace);
}

export function deleteTripSession(tripId: string): boolean {
  return defaultSessionStore.delete(tripId);
}

export function clearTripSessions(): void {
  defaultSessionStore.clear();
}
