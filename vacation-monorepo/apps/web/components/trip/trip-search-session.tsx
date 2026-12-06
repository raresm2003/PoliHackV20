"use client";

import { createContext, useContext, useRef, useState, type ReactNode } from "react";

export const FREE_TRIP_SEARCHES = 5;

interface SearchSession {
  consumed: number;
  paid: boolean;
  pending: boolean;
}

interface SearchSessionApi extends SearchSession {
  attemptSearch(generate: () => Promise<boolean>): Promise<"pending" | "payment-required" | "finished">;
  confirmPayment(): void;
}

const SearchSessionContext = createContext<SearchSessionApi | null>(null);

export function TripSearchSessionProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<SearchSession>({ consumed: 0, paid: false, pending: false });
  const current = useRef(session);

  function update(next: SearchSession) {
    current.current = next;
    setSession(next);
  }

  async function attemptSearch(generate: () => Promise<boolean>) {
    const before = current.current;
    if (before.pending) return "pending" as const;
    if (!before.paid && before.consumed >= FREE_TRIP_SEARCHES) return "payment-required" as const;

    // Reserve synchronously so submissions in the same render cannot both start.
    update({ ...before, pending: true });
    let completed = false;
    try {
      completed = await generate();
    } finally {
      const latest = current.current;
      update({ ...latest, pending: false, consumed: latest.consumed + Number(completed && !before.paid) });
    }
    return "finished" as const;
  }

  function confirmPayment() {
    update({ ...current.current, paid: true });
  }

  return (
    <SearchSessionContext.Provider value={{ ...session, attemptSearch, confirmPayment }}>
      {children}
    </SearchSessionContext.Provider>
  );
}

export function useTripSearchSession() {
  const session = useContext(SearchSessionContext);
  if (!session) throw new Error("Trip search requires TripSearchSessionProvider.");
  return session;
}
