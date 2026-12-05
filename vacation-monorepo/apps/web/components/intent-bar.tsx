"use client";

import { useId, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { format, parseISO, startOfToday } from "date-fns";
import {
  CalendarDays,
  LoaderCircle,
  MapPin,
  Minus,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  Search,
  Sparkles,
  Ticket,
  Users,
  Wallet,
  X,
  type LucideIcon,
} from "lucide-react";
import type { DateRange } from "react-day-picker";
import type { BudgetPriority, LocationIntent, VacationIntent } from "@vacation/contracts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Separator } from "@/components/ui/separator";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ModeBadge } from "@/components/trip/mode-badge";
import {
  DEMO_PRESETS,
  QUICK_TAGS,
  budgetFieldsSwapped,
  buildIntent,
  clampTripLength,
  describeIntent,
  draftFromIntent,
  effectivePeriodMode,
  isFlexibleRange,
  isValidIata,
  maxTripLength,
  rangeDays,
  removeConstraint,
  type ChipGroup,
  type IntentDraft,
} from "@/lib/intent-draft";
import { formatMoney } from "@/lib/workspace-ops";
import { cn } from "@/lib/utils";

type UpdateDraft = (patch: Partial<IntentDraft>) => void;

/** Make the chosen option in a toggle group obvious (the preset only tints it). */
const SELECTED_ITEM =
  "data-[state=on]:bg-primary data-[state=on]:text-primary-foreground data-[state=on]:hover:bg-primary/90 aria-pressed:bg-primary aria-pressed:text-primary-foreground";

const toIso = (date: Date) => format(date, "yyyy-MM-dd");
const shortDay = (iso: string) => format(parseISO(iso), "MMM d");

// ---------------------------------------------------------------------------
// Building blocks
// ---------------------------------------------------------------------------

/** One clickable segment of the bar that opens a compact popover. */
function Segment({
  icon: Icon,
  label,
  value,
  empty,
  badge,
  className,
  contentClassName,
  children,
}: {
  icon: LucideIcon;
  label: string;
  value: string;
  empty: boolean;
  badge?: string;
  className?: string;
  contentClassName?: string;
  children: ReactNode;
}) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={cn(
            "flex min-w-0 flex-col items-start gap-0.5 rounded-lg px-3 py-1.5 text-left transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none aria-expanded:bg-muted",
            className
          )}
        >
          <span className="flex items-center gap-1 text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
            <Icon className="size-3" />
            {label}
          </span>
          <span className="flex max-w-full items-center gap-1.5">
            <span className={cn("truncate text-sm", empty ? "text-muted-foreground" : "font-medium")}>{value}</span>
            {badge && (
              <Badge className="shrink-0 bg-primary/10 px-1.5 text-[10px] text-primary">{badge}</Badge>
            )}
          </span>
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className={cn("w-80", contentClassName)}>
        {children}
      </PopoverContent>
    </Popover>
  );
}

function FieldLabel({ htmlFor, children, hint }: { htmlFor?: string; children: ReactNode; hint?: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-2">
      <Label htmlFor={htmlFor} className="text-xs">
        {children}
      </Label>
      {hint && <span className="text-[11px] text-muted-foreground">{hint}</span>}
    </div>
  );
}

function Stepper({
  label,
  value,
  min,
  max,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (value: number) => void;
}) {
  return (
    <div className="flex items-center justify-between">
      <span className="text-sm">{label}</span>
      <div className="flex items-center gap-2">
        <Button
          type="button"
          variant="outline"
          size="icon-sm"
          onClick={() => onChange(value - 1)}
          disabled={value <= min}
          aria-label={`Fewer ${label.toLowerCase()}`}
        >
          <Minus />
        </Button>
        <span className="w-5 text-center text-sm tabular-nums" aria-live="polite">
          {value}
        </span>
        <Button
          type="button"
          variant="outline"
          size="icon-sm"
          onClick={() => onChange(value + 1)}
          disabled={value >= max}
          aria-label={`More ${label.toLowerCase()}`}
        >
          <Plus />
        </Button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Popovers
// ---------------------------------------------------------------------------

const LOCATION_MODES: Array<{ value: LocationIntent["mode"]; label: string; placeholder: string }> = [
  { value: "exact", label: "Exact place", placeholder: "Lisbon, Portugal" },
  { value: "flexible", label: "Flexible vibe", placeholder: "Sunny coast with great food" },
  { value: "open", label: "Surprise me", placeholder: "" },
];

function LocationFields({ draft, update }: { draft: IntentDraft; update: UpdateDraft }) {
  const id = useId();
  const mode = LOCATION_MODES.find((m) => m.value === draft.locationMode) ?? LOCATION_MODES[1]!;
  const originInvalid = draft.originIata.trim() !== "" && !isValidIata(draft.originIata);

  return (
    <div className="flex flex-col gap-3">
      <ToggleGroup
        type="single"
        variant="outline"
        size="sm"
        spacing={0}
        value={draft.locationMode}
        onValueChange={(value) => value && update({ locationMode: value as LocationIntent["mode"] })}
        className="w-full"
      >
        {LOCATION_MODES.map((m) => (
          <ToggleGroupItem key={m.value} value={m.value} className={cn("flex-1", SELECTED_ITEM)}>
            {m.label}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>

      {draft.locationMode === "open" ? (
        <p className="rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground">
          We&apos;ll pick the destination that best fits your dates, budget and activities.
        </p>
      ) : (
        <div className="flex flex-col gap-1.5">
          <FieldLabel htmlFor={`${id}-q`}>{mode.value === "exact" ? "Destination" : "Describe the vibe"}</FieldLabel>
          <Input
            id={`${id}-q`}
            value={draft.locationQuery}
            onChange={(e) => update({ locationQuery: e.target.value })}
            placeholder={mode.placeholder}
            autoFocus
          />
        </div>
      )}

      <div className="grid grid-cols-2 gap-3">
        <div className="flex flex-col gap-1.5">
          <FieldLabel htmlFor={`${id}-from`} hint={originInvalid ? "3 letters" : undefined}>
            From (airport)
          </FieldLabel>
          <Input
            id={`${id}-from`}
            value={draft.originIata}
            onChange={(e) => update({ originIata: e.target.value.toUpperCase() })}
            placeholder="OTP"
            maxLength={3}
            aria-invalid={originInvalid}
            className="font-mono uppercase"
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <FieldLabel htmlFor={`${id}-hours`}>Max flight (h)</FieldLabel>
          <Input
            id={`${id}-hours`}
            type="number"
            inputMode="decimal"
            min={1}
            value={draft.maxFlightHours}
            onChange={(e) => update({ maxFlightHours: e.target.value })}
            placeholder="Any"
          />
        </div>
      </div>
    </div>
  );
}

function DateFields({ draft, update }: { draft: IntentDraft; update: UpdateDraft }) {
  const id = useId();
  const days = rangeDays(draft);
  const flexible = isFlexibleRange(draft);
  const mode = effectivePeriodMode(draft);
  const [minLength, maxLength] = clampTripLength(draft);

  const selected: DateRange | undefined = draft.startDate
    ? { from: parseISO(draft.startDate), to: draft.endDate ? parseISO(draft.endDate) : undefined }
    : undefined;

  return (
    <div className="flex flex-col">
      <Calendar
        mode="range"
        numberOfMonths={2}
        selected={selected}
        defaultMonth={selected?.from}
        disabled={{ before: startOfToday() }}
        onSelect={(range) =>
          update({
            startDate: range?.from ? toIso(range.from) : null,
            endDate: range?.to ? toIso(range.to) : null,
          })
        }
      />

      {flexible && days !== null && (
        <div className="flex flex-col gap-3 border-t border-primary/20 bg-primary/5 p-3 animate-in fade-in slide-in-from-top-1">
          <p className="text-xs text-muted-foreground">
            That&apos;s a <b className="text-foreground">{days}-day</b> range. Use all of it, or let us find the best
            shorter trip inside it?
          </p>
          <ToggleGroup
            type="single"
            variant="outline"
            size="sm"
            spacing={0}
            value={mode}
            onValueChange={(value) => value && update({ periodMode: value as "exact" | "window" })}
            className="w-full"
          >
            <ToggleGroupItem value="exact" className={cn("flex-1", SELECTED_ITEM)}>
              Full range
            </ToggleGroupItem>
            <ToggleGroupItem value="window" className={cn("flex-[2]", SELECTED_ITEM)}>
              Find best shorter trip inside range
            </ToggleGroupItem>
          </ToggleGroup>

          {mode === "window" && (
            <>
              <div className="flex flex-col gap-2">
                <FieldLabel hint={`up to ${maxTripLength(draft)}`}>
                  Trip length · {minLength === maxLength ? `${minLength} days` : `${minLength}–${maxLength} days`}
                </FieldLabel>
                <Slider
                  value={[minLength, maxLength]}
                  onValueChange={(value) => update({ tripLength: [value[0] ?? minLength, value[1] ?? maxLength] })}
                  min={1}
                  max={maxTripLength(draft)}
                  step={1}
                  aria-label="Trip length in days"
                />
              </div>
              <div className="flex items-center justify-between gap-3">
                <Label htmlFor={`${id}-weekends`} className="text-sm font-normal">
                  Prefer trips that include a weekend
                </Label>
                <Switch
                  id={`${id}-weekends`}
                  checked={draft.preferWeekends}
                  onCheckedChange={(checked) => update({ preferWeekends: checked })}
                />
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

function PartyFields({ draft, update }: { draft: IntentDraft; update: UpdateDraft }) {
  const id = useId();
  const setChildren = (count: number) =>
    update({ childAges: Array.from({ length: count }, (_, i) => draft.childAges[i] ?? "") });

  return (
    <div className="flex flex-col gap-3">
      <Stepper label="Adults" value={draft.adults} min={1} max={9} onChange={(adults) => update({ adults })} />
      <Stepper label="Children" value={draft.childAges.length} min={0} max={6} onChange={setChildren} />
      {draft.childAges.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <FieldLabel hint="optional">Ages</FieldLabel>
          <div className="grid grid-cols-6 gap-1.5">
            {draft.childAges.map((age, i) => (
              <Input
                key={i}
                type="number"
                inputMode="numeric"
                min={0}
                max={17}
                value={age}
                onChange={(e) =>
                  update({ childAges: draft.childAges.map((a, j) => (j === i ? e.target.value : a)) })
                }
                placeholder="?"
                aria-label={`Age of child ${i + 1}`}
                className="px-1 text-center"
              />
            ))}
          </div>
        </div>
      )}
      <Separator />
      <div className="flex flex-col gap-1.5">
        <FieldLabel htmlFor={`${id}-notes`}>Accessibility & notes</FieldLabel>
        <Textarea
          id={`${id}-notes`}
          value={draft.notes}
          onChange={(e) => update({ notes: e.target.value })}
          placeholder="Step-free access, ground-floor room, travelling with a dog…"
          rows={2}
          className="resize-none"
        />
      </div>
    </div>
  );
}

const PRIORITIES: Array<{ value: BudgetPriority; label: string }> = [
  { value: "cheapest", label: "Cheapest" },
  { value: "balanced", label: "Balanced" },
  { value: "comfort", label: "Comfort" },
];

function BudgetFields({ draft, update }: { draft: IntentDraft; update: UpdateDraft }) {
  const id = useId();
  const swapped = budgetFieldsSwapped(draft);

  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-2 gap-3">
        <div className="flex flex-col gap-1.5">
          <FieldLabel htmlFor={`${id}-target`}>Target ({draft.currency})</FieldLabel>
          <Input
            id={`${id}-target`}
            type="number"
            inputMode="numeric"
            min={0}
            step={50}
            value={draft.target}
            onChange={(e) => update({ target: e.target.value })}
            placeholder="Any"
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <FieldLabel htmlFor={`${id}-max`}>Hard max ({draft.currency})</FieldLabel>
          <Input
            id={`${id}-max`}
            type="number"
            inputMode="numeric"
            min={0}
            step={50}
            value={draft.hardMax}
            onChange={(e) => update({ hardMax: e.target.value })}
            placeholder="No cap"
          />
        </div>
      </div>
      {swapped && (
        <p className="text-xs text-muted-foreground">
          The cap is below the target, so we&apos;ll use the higher number as the cap.
        </p>
      )}
      <div className="flex flex-col gap-1.5">
        <FieldLabel>Priority</FieldLabel>
        <ToggleGroup
          type="single"
          variant="outline"
          size="sm"
          spacing={0}
          value={draft.priority}
          onValueChange={(value) => value && update({ priority: value as BudgetPriority })}
          className="w-full"
        >
          {PRIORITIES.map((p) => (
            <ToggleGroupItem key={p.value} value={p.value} className={cn("flex-1", SELECTED_ITEM)}>
              {p.label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>
    </div>
  );
}

function ActivityFields({ draft, update }: { draft: IntentDraft; update: UpdateDraft }) {
  const id = useId();
  // Keep tags that came from a preset or the agent selectable too.
  const tags = [...new Set([...QUICK_TAGS, ...draft.tags])];

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1.5">
        <FieldLabel>Quick tags</FieldLabel>
        <ToggleGroup
          type="multiple"
          variant="outline"
          size="sm"
          value={draft.tags}
          onValueChange={(value) => update({ tags: value })}
          className="flex-wrap justify-start"
        >
          {tags.map((tag) => (
            <ToggleGroupItem key={tag} value={tag} className={cn("capitalize", SELECTED_ITEM)}>
              {tag}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>
      <div className="flex flex-col gap-1.5">
        <FieldLabel htmlFor={`${id}-free`}>Anything else?</FieldLabel>
        <Input
          id={`${id}-free`}
          value={draft.freeText}
          onChange={(e) => update({ freeText: e.target.value })}
          placeholder="A cooking class, a day without museums…"
        />
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Summaries shown on the bar segments
// ---------------------------------------------------------------------------

function summarize(intent: VacationIntent | null, draft: IntentDraft) {
  const location = !intent || intent.location.mode === "open" ? "Anywhere" : (intent.location.queries?.join(", ") ?? "Anywhere");

  const dates = draft.startDate
    ? draft.endDate
      ? `${shortDay(draft.startDate)} – ${shortDay(draft.endDate)}`
      : `From ${shortDay(draft.startDate)}`
    : "Any time";
  const [minLength, maxLength] = clampTripLength(draft);
  const datesBadge = isFlexibleRange(draft)
    ? effectivePeriodMode(draft) === "window"
      ? `Best ${minLength === maxLength ? minLength : `${minLength}–${maxLength}`}d`
      : "Full range"
    : undefined;

  const kids = draft.childAges.length;
  const party = `${draft.adults} adult${draft.adults === 1 ? "" : "s"}${kids ? `, ${kids} ${kids === 1 ? "child" : "children"}` : ""}`;

  const budget = intent?.budget;
  const budgetText =
    budget?.target !== undefined || budget?.hardMax !== undefined
      ? [
          budget.target !== undefined ? formatMoney(budget.target, budget.currency) : null,
          budget.hardMax !== undefined ? `max ${formatMoney(budget.hardMax, budget.currency)}` : null,
        ]
          .filter(Boolean)
          .join(" · ")
      : "Any budget";

  const activityCount = draft.tags.length + (draft.freeText.trim() ? 1 : 0);
  const activities =
    activityCount === 0 ? "Anything" : draft.tags.length > 0 ? draft.tags.slice(0, 2).join(", ") + (activityCount > 2 ? ` +${activityCount - 2}` : "") : "Custom";

  return {
    location,
    dates,
    datesBadge,
    party,
    budget: budgetText,
    budgetEmpty: budgetText === "Any budget",
    activities,
  };
}

const CHIP_ICONS: Record<ChipGroup, LucideIcon> = {
  location: MapPin,
  dates: CalendarDays,
  party: Users,
  budget: Wallet,
  activities: Ticket,
};

// ---------------------------------------------------------------------------
// The bar
// ---------------------------------------------------------------------------

export function IntentBar({
  intent,
  isSearching,
  onSubmit,
  copilotOpen,
  copilotBusy,
  onToggleCopilot,
}: {
  intent: VacationIntent;
  isSearching: boolean;
  onSubmit: (intent: VacationIntent) => void;
  copilotOpen: boolean;
  /** Shows activity on the toggle while the copilot works out of view. */
  copilotBusy: boolean;
  onToggleCopilot: () => void;
}) {
  const [draft, setDraft] = useState(() => draftFromIntent(intent));

  // When the intent changes from outside (a preset, or the agent extracting
  // constraints in live mode), show it in the bar.
  const [shownIntent, setShownIntent] = useState(intent);
  if (intent !== shownIntent) {
    setShownIntent(intent);
    setDraft(draftFromIntent(intent));
  }

  const update: UpdateDraft = (patch) => setDraft((current) => ({ ...current, ...patch }));
  const built = useMemo(() => buildIntent(draft), [draft]);
  const builtIntent = built.ok ? built.intent : null;
  const chips = useMemo(() => (builtIntent ? describeIntent(builtIntent) : []), [builtIntent]);
  const summary = summarize(builtIntent, draft);

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (built.ok && !isSearching) onSubmit(built.intent);
  }

  function runPreset(preset: (typeof DEMO_PRESETS)[number]) {
    setDraft(draftFromIntent(preset.intent));
    onSubmit(preset.intent);
  }

  return (
    <header className="flex flex-col gap-2 border-b bg-background px-5 pt-3 pb-2.5">
      <form onSubmit={handleSubmit} className="flex flex-wrap items-center gap-x-3 gap-y-2 lg:flex-nowrap">
        <div className="flex shrink-0 items-center gap-2 pr-1">
          <Sparkles className="size-5 text-primary" />
          <span className="font-heading text-base font-semibold">Trip Workspace</span>
        </div>

        {/* Below lg the segments get their own row and scroll sideways. */}
        <div className="order-last flex w-full min-w-0 items-center overflow-x-auto rounded-xl border bg-background p-1 shadow-xs [scrollbar-width:none] *:shrink-0 lg:order-none lg:w-auto lg:flex-1 lg:*:shrink">
          <Segment icon={MapPin} label="Where" value={summary.location} empty={summary.location === "Anywhere"} className="max-w-56 min-w-32">
            <LocationFields draft={draft} update={update} />
          </Segment>
          <Separator orientation="vertical" className="h-8" />
          <Segment
            icon={CalendarDays}
            label="When"
            value={summary.dates}
            empty={!draft.startDate}
            badge={summary.datesBadge}
            contentClassName="w-auto p-0"
          >
            <DateFields draft={draft} update={update} />
          </Segment>
          <Separator orientation="vertical" className="h-8" />
          <Segment icon={Users} label="Who" value={summary.party} empty={false}>
            <PartyFields draft={draft} update={update} />
          </Segment>
          <Separator orientation="vertical" className="h-8" />
          <Segment icon={Wallet} label="Budget" value={summary.budget} empty={summary.budgetEmpty}>
            <BudgetFields draft={draft} update={update} />
          </Segment>
          <Separator orientation="vertical" className="h-8" />
          <Segment
            icon={Ticket}
            label="Activities"
            value={summary.activities}
            empty={summary.activities === "Anything"}
            className="max-w-48"
            contentClassName="w-96"
          >
            <ActivityFields draft={draft} update={update} />
          </Segment>

          <Button type="submit" size="lg" disabled={isSearching || !built.ok} className="sticky right-0 ml-auto shrink-0">
            {isSearching ? <LoaderCircle className="animate-spin" /> : <Search />}
            {isSearching ? "Searching…" : "Find Best Trip"}
          </Button>
        </div>

        <div className="ml-auto flex shrink-0 items-center gap-2 lg:ml-0">
          <ModeBadge />
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant={copilotOpen ? "secondary" : "outline"}
                size="icon"
                className="relative"
                onClick={onToggleCopilot}
                aria-pressed={copilotOpen}
                aria-label={copilotOpen ? "Hide copilot" : "Show copilot"}
              >
                {copilotOpen ? <PanelRightClose /> : <PanelRightOpen />}
                {copilotBusy && !copilotOpen && (
                  <span className="absolute -top-0.5 -right-0.5 size-2.5 animate-pulse rounded-full border-2 border-background bg-primary" />
                )}
              </Button>
            </TooltipTrigger>
            <TooltipContent>{copilotOpen ? "Hide copilot" : "Show copilot"}</TooltipContent>
          </Tooltip>
        </div>
      </form>

      <div className="flex min-h-7 flex-wrap items-center gap-x-3 gap-y-1.5">
        <ul className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5" aria-label="What the agent understands">
          {!built.ok && <li className="text-sm text-destructive">{built.error}</li>}
          {chips.map((chip) => {
            const Icon = CHIP_ICONS[chip.group];
            return (
              <li key={chip.id}>
                <Badge variant="secondary" className="h-6 max-w-72 gap-1 pr-1 pl-2 font-normal">
                  <Icon className="size-3 text-muted-foreground" />
                  <span className="truncate">{chip.label}</span>
                  {chip.removable ? (
                    <button
                      type="button"
                      onClick={() => setDraft((current) => removeConstraint(current, chip.id))}
                      className="rounded-full p-0.5 text-muted-foreground hover:bg-foreground/10 hover:text-foreground"
                      aria-label={`Remove ${chip.label}`}
                    >
                      <X className="size-3" />
                    </button>
                  ) : (
                    <span className="w-1" />
                  )}
                </Badge>
              </li>
            );
          })}
        </ul>

        <div className="flex min-w-0 flex-wrap items-center gap-1.5 lg:shrink-0">
          <span className="text-xs text-muted-foreground">Try:</span>
          {DEMO_PRESETS.map((preset) => (
            <Button
              key={preset.id}
              type="button"
              variant="outline"
              size="xs"
              disabled={isSearching}
              onClick={() => runPreset(preset)}
            >
              <Sparkles />
              {preset.label}
            </Button>
          ))}
        </div>
      </div>
    </header>
  );
}
