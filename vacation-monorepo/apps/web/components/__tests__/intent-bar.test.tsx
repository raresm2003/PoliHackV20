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
    await user.click(within(picker).getByRole("radio", { name: /exact dates/i }));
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

  it("searches any time by default, sending only a trip length", async () => {
    const { onSubmit, user } = renderBar();

    await user.click(screen.getByRole("button", { name: /find best trip/i }));

    const { period } = submitted(onSubmit);
    expect(period.mode).toBe("anytime");
    expect(period.startDate).toBeUndefined();
    expect(period.endDate).toBeUndefined();
    expect(period.tripLengthDays).toEqual({ min: 3, max: 5 });
  });

  it("turns a month range into a window over whole months", async () => {
    const { onSubmit, user } = renderBar();

    await user.click(screen.getByRole("button", { name: /when/i }));
    const picker = await screen.findByRole("dialog");
    await user.click(within(picker).getByRole("radio", { name: /flexible months/i }));
    // Picked backwards on purpose: the range is put in order.
    await user.click(within(picker).getByRole("button", { name: "May 2027" }));
    await user.click(within(picker).getByRole("button", { name: "April 2027" }));
    expect(within(picker).getByRole("button", { name: "April 2027" })).toHaveAttribute("aria-pressed", "true");
    expect(within(picker).getByText(/trip length/i)).toBeInTheDocument();

    await user.keyboard("{Escape}");
    expect(screen.getByRole("button", { name: /when/i })).toHaveTextContent("Apr – May 2027");
    await user.click(screen.getByRole("button", { name: /find best trip/i }));

    const { period } = submitted(onSubmit);
    expect(period.mode).toBe("window");
    expect(period.startDate).toBe("2027-04-01");
    expect(period.endDate).toBe("2027-05-31");
    expect(period.tripLengthDays).toBeDefined();
  });

  it("starts the current month's window today", async () => {
    vi.setSystemTime(new Date("2027-03-15T10:00:00Z"));
    const { onSubmit, user } = renderBar();

    await user.click(screen.getByRole("button", { name: /when/i }));
    const picker = await screen.findByRole("dialog");
    await user.click(within(picker).getByRole("radio", { name: /flexible months/i }));
    await user.click(within(picker).getByRole("button", { name: "March 2027" }));
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", { name: /find best trip/i }));

    const { period } = submitted(onSubmit);
    expect(period.startDate).toBe("2027-03-15");
    expect(period.endDate).toBe("2027-03-31");
  });

  it("sends the departure city as typed instead of an airport code", async () => {
    const { onSubmit, user } = renderBar();

    await user.click(screen.getByRole("button", { name: /^from/i }));
    await user.type(await screen.findByLabelText(/leaving from/i), "Cluj-Napoca");
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", { name: /find best trip/i }));

    const { location } = submitted(onSubmit);
    expect(location.originQuery).toBe("Cluj-Napoca");
    expect(location.originIata).toBeUndefined();
    expect(location.maxFlightHours).toBeUndefined();
  });
});
