import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { VacationIntentSchema, type VacationIntent } from "@vacation/contracts";
import { IntentBar } from "@/components/intent-bar";
import { TooltipProvider } from "@/components/ui/tooltip";
import { EMPTY_INTENT } from "@/lib/intent-draft";

function renderBar() {
  const onSubmit = vi.fn<(intent: VacationIntent) => void>();
  render(
    <TooltipProvider>
      <IntentBar
        intent={EMPTY_INTENT}
        isSearching={false}
        onSubmit={onSubmit}
        copilotOpen
        copilotBusy={false}
        onToggleCopilot={() => {}}
      />
    </TooltipProvider>
  );
  return { onSubmit, user: userEvent.setup() };
}

const submitted = (onSubmit: ReturnType<typeof renderBar>["onSubmit"]) => {
  expect(onSubmit).toHaveBeenCalledTimes(1);
  return onSubmit.mock.calls[0]![0];
};

beforeEach(() => {
  // Freeze only the clock, so the calendar opens on a known month while
  // user-event's own timers keep running.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2027-03-01T10:00:00Z"));
});

afterEach(() => {
  vi.useRealTimers();
});

describe("IntentBar", () => {
  it("submits a valid intent with no location and no budget", async () => {
    const { onSubmit, user } = renderBar();

    await user.click(screen.getByRole("button", { name: /find best trip/i }));

    const intent = submitted(onSubmit);
    expect(VacationIntentSchema.safeParse(intent).success).toBe(true);
    expect(intent.location.mode).toBe("open");
    expect(intent.location.queries ?? []).toEqual([]);
    expect(intent.budget.target).toBeUndefined();
    expect(intent.budget.hardMax).toBeUndefined();
    expect(intent.party.adults).toBeGreaterThanOrEqual(1);
  });

  it("turns a 14-day range into a window search with a trip-length slider", async () => {
    const { onSubmit, user } = renderBar();

    await user.click(screen.getByRole("button", { name: /when/i }));
    const picker = await screen.findByRole("dialog");
    expect(within(picker).queryByText(/trip length/i)).not.toBeInTheDocument();

    await user.click(within(picker).getByRole("button", { name: /March 10th, 2027/ }));
    await user.click(within(picker).getByRole("button", { name: /March 24th, 2027/ }));

    // The flexible-range panel appears with "window" chosen and the slider shown.
    expect(within(picker).getByText(/14-day/)).toBeInTheDocument();
    expect(within(picker).getByText(/trip length/i)).toBeInTheDocument();
    expect(within(picker).getAllByRole("slider")).toHaveLength(2);
    expect(within(picker).getByRole("radio", { name: /find best shorter trip/i })).toBeChecked();

    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", { name: /find best trip/i }));

    const { period } = submitted(onSubmit);
    expect(period.mode).toBe("window");
    expect(period.startDate).toBe("2027-03-10");
    expect(period.endDate).toBe("2027-03-24");
    expect(period.tripLengthDays).toBeDefined();
    expect(period.tripLengthDays!.max).toBeLessThan(14);
  });
});
