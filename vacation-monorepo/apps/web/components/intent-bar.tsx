"use client";

import Image from "next/image";
import { useId, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { format, parseISO, startOfToday } from "date-fns";
import {
  CalendarDays,
  LoaderCircle,
  MapPin,
  Minus,
  PanelRightClose,
  PanelRightOpen,
  PlaneTakeoff,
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
import {
  DEMO_PRESETS,
  QUICK_TAGS,
  budgetFieldsSwapped,
  buildIntent,
  clampTripLength,
  describeIntent,
  draftFromIntent,
  effectivePeriodMode,
  formatMonthRange,
  isFlexibleRange,
  maxTripLength,
  monthWindow,
  rangeDays,
  removeConstraint,
  upcomingMonths,
  type ChipGroup,
  type DateMode,
  type IntentDraft,
} from "@/lib/intent-draft";
import { formatMoney } from "@/lib/workspace-ops";
import { cn } from "@/lib/utils";
import { styles } from "@/styles/intent-bar.styles";

type UpdateDraft = (patch: Partial<IntentDraft>) => void;

const SELECTED_ITEM = styles.selectedItem;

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
          className={cn(styles.segmentTrigger, className)}
        >
          <span className={styles.segmentLabel}>
            <Icon className={styles.segmentLabelIcon} />
            {label}
          </span>
          <span className={styles.segmentValueRow}>
            <span className={empty ? styles.segmentValueEmpty : styles.segmentValueFilled}>{value}</span>
            {badge && (
              <Badge className={styles.segmentBadge}>{badge}</Badge>
            )}
          </span>
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className={cn(styles.segmentPopover, contentClassName)}>
        {children}
      </PopoverContent>
    </Popover>
  );
}

function FieldLabel({ htmlFor, children, hint }: { htmlFor?: string; children: ReactNode; hint?: ReactNode }) {
  return (
    <div className={styles.fieldLabelRow}>
      <Label htmlFor={htmlFor} className="text-xs">
        {children}
      </Label>
      {hint && <span className={styles.fieldLabelHint}>{hint}</span>}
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
    <div className={styles.stepperRow}>
      <span className={styles.stepperLabel}>{label}</span>
      <div className={styles.stepperControls}>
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
        <span className={styles.stepperValue} aria-live="polite">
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
        <p className={styles.locationOpenHint}>
          We&apos;ll pick the destination that best fits your dates, budget and activities.
        </p>
      ) : (
        <div className={styles.locationInputCol}>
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
    </div>
  );
}

function OriginFields({ draft, update }: { draft: IntentDraft; update: UpdateDraft }) {
  const id = useId();
  return (
    <div className={styles.locationInputCol}>
      <FieldLabel htmlFor={`${id}-from`}>Leaving from</FieldLabel>
      <Input
        id={`${id}-from`}
        value={draft.originQuery}
        onChange={(e) => update({ originQuery: e.target.value })}
        placeholder="Bucharest, Romania"
        autoFocus
      />
      <p className={styles.fieldHelp}>We&apos;ll fly from the main airport serving this city.</p>
    </div>
  );
}

const DATE_MODES: Array<{ value: DateMode; label: string }> = [
  { value: "dates", label: "Exact dates" },
  { value: "months", label: "Flexible months" },
  { value: "anytime", label: "Any time" },
];

/** Trip-length slider and weekend switch, for every search that picks the dates. */
function TripLengthFields({ draft, update }: { draft: IntentDraft; update: UpdateDraft }) {
  const id = useId();
  const [minLength, maxLength] = clampTripLength(draft);
  const cap = maxTripLength(draft);

  return (
    <>
      <div className={styles.flexibleSliderWrap}>
        <FieldLabel hint={`up to ${cap}`}>
          Trip length · {minLength === maxLength ? `${minLength} days` : `${minLength}–${maxLength} days`}
        </FieldLabel>
        <Slider
          value={[minLength, maxLength]}
          onValueChange={(value) => update({ tripLength: [value[0] ?? minLength, value[1] ?? maxLength] })}
          min={1}
          max={cap}
          step={1}
          aria-label="Trip length in days"
        />
      </div>
      <div className={styles.weekendRow}>
        <Label htmlFor={`${id}-weekends`} className={styles.weekendLabel}>
          Prefer trips that include a weekend
        </Label>
        <Switch
          id={`${id}-weekends`}
          checked={draft.preferWeekends}
          onCheckedChange={(checked) => update({ preferWeekends: checked })}
        />
      </div>
    </>
  );
}

function CalendarFields({ draft, update }: { draft: IntentDraft; update: UpdateDraft }) {
  const days = rangeDays(draft);
  const flexible = isFlexibleRange(draft);
  const mode = effectivePeriodMode(draft);

  const selected: DateRange | undefined = draft.startDate
    ? { from: parseISO(draft.startDate), to: draft.endDate ? parseISO(draft.endDate) : undefined }
    : undefined;

  return (
    <>
      <Calendar
        mode="range"
        numberOfMonths={2}
        selected={selected}
        defaultMonth={selected?.from}
        disabled={{ before: startOfToday() }}
        className={styles.calendar}
        onSelect={(range) =>
          update({
            startDate: range?.from ? toIso(range.from) : null,
            endDate: range?.to ? toIso(range.to) : null,
          })
        }
      />

      {flexible && days !== null && (
        <div className={styles.flexiblePanel}>
          <p className={styles.flexibleHint}>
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

          {mode === "window" && <TripLengthFields draft={draft} update={update} />}
        </div>
      )}
    </>
  );
}

function MonthFields({ draft, update }: { draft: IntentDraft; update: UpdateDraft }) {
  const months = upcomingMonths();
  const window = monthWindow(draft);
  const [first, last] = window ? [window.startDate.slice(0, 7), window.endDate.slice(0, 7)] : [null, null];

  // The first click starts a range, the second closes it (in either direction).
  function pick(month: string) {
    if (!draft.startMonth || draft.endMonth) update({ startMonth: month, endMonth: null });
    else if (month < draft.startMonth) update({ startMonth: month, endMonth: draft.startMonth });
    else update({ endMonth: month });
  }

  return (
    <div className={styles.datePanel}>
      <div className={styles.monthGrid} role="group" aria-label="Months to travel in">
        {months.map((month) => {
          const date = parseISO(`${month}-01`);
          const inRange = first !== null && last !== null && month >= first && month <= last;
          const edge = month === first || month === last;
          return (
            <button
              key={month}
              type="button"
              onClick={() => pick(month)}
              aria-pressed={inRange}
              aria-label={format(date, "MMMM yyyy")}
              className={cn(styles.monthButton, inRange && styles.monthButtonInRange, edge && styles.monthButtonEdge)}
            >
              {format(date, "MMM")}
              <span className={styles.monthYear}>{format(date, "yyyy")}</span>
            </button>
          );
        })}
      </div>
      <p className={styles.fieldHelp}>
        {window
          ? `We'll find the best trip between ${shortDay(window.startDate)} and ${shortDay(window.endDate)}.`
          : "Pick a month, or a first and last month."}
      </p>
      <Separator />
      <TripLengthFields draft={draft} update={update} />
    </div>
  );
}

function DateFields({ draft, update }: { draft: IntentDraft; update: UpdateDraft }) {
  return (
    <div className={styles.dateFieldsWrap}>
      <div className={styles.dateModeRow}>
        <ToggleGroup
          type="single"
          variant="outline"
          size="sm"
          spacing={0}
          value={draft.dateMode}
          onValueChange={(value) => value && update({ dateMode: value as DateMode })}
          className="w-full"
          aria-label="How flexible are your dates?"
        >
          {DATE_MODES.map((m) => (
            <ToggleGroupItem key={m.value} value={m.value} className={cn("flex-1", SELECTED_ITEM)}>
              {m.label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>

      {draft.dateMode === "dates" && <CalendarFields draft={draft} update={update} />}
      {draft.dateMode === "months" && <MonthFields draft={draft} update={update} />}
      {draft.dateMode === "anytime" && (
        <div className={styles.datePanel}>
          <p className={styles.locationOpenHint}>
            No dates needed: we&apos;ll pick the best time in the next 12 months for where you&apos;re going.
          </p>
          <TripLengthFields draft={draft} update={update} />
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
    <div className={styles.partyWrap}>
      <Stepper label="Adults" value={draft.adults} min={1} max={9} onChange={(adults) => update({ adults })} />
      <Stepper label="Children" value={draft.childAges.length} min={0} max={6} onChange={setChildren} />
      {draft.childAges.length > 0 && (
        <div className={styles.locationInputCol}>
          <FieldLabel hint="optional">Ages</FieldLabel>
          <div className={styles.agesGrid}>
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
                className={styles.ageInput}
              />
            ))}
          </div>
        </div>
      )}
      <Separator />
      <div className={styles.notesWrap}>
        <FieldLabel htmlFor={`${id}-notes`}>Accessibility & notes</FieldLabel>
        <Textarea
          id={`${id}-notes`}
          value={draft.notes}
          onChange={(e) => update({ notes: e.target.value })}
          placeholder="Step-free access, ground-floor room, travelling with a dog…"
          rows={2}
          className={styles.notesTextarea}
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
    <div className={styles.budgetWrap}>
      <div className={styles.budgetGrid}>
        <div className={styles.budgetCol}>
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
        <div className={styles.budgetCol}>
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
        <p className={styles.swappedHint}>
          The cap is below the target, so we&apos;ll use the higher number as the cap.
        </p>
      )}
      <div className={styles.priorityCol}>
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
    <div className={styles.activityWrap}>
      <div className={styles.tagsCol}>
        <FieldLabel>Quick tags</FieldLabel>
        <ToggleGroup
          type="multiple"
          variant="outline"
          size="sm"
          value={draft.tags}
          onValueChange={(value) => update({ tags: value })}
          className={styles.tagsGroup}
        >
          {tags.map((tag) => (
            <ToggleGroupItem key={tag} value={tag} className={cn(styles.tagItem, SELECTED_ITEM)}>
              {tag}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>
      <div className={styles.freeTextCol}>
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
  const origin = draft.originQuery.trim() || "Your city";

  const periodMode = effectivePeriodMode(draft);
  const [minLength, maxLength] = clampTripLength(draft);
  const length = minLength === maxLength ? `${minLength}` : `${minLength}–${maxLength}`;
  let dates = "Any time";
  let datesBadge: string | undefined = periodMode === "anytime" ? `${length}d trip` : undefined;
  if (draft.dateMode === "months" && draft.startMonth) {
    const [first, last] = [draft.startMonth, draft.endMonth ?? draft.startMonth].sort();
    dates = formatMonthRange(first!, last!);
    datesBadge = `${length}d trip`;
  } else if (draft.dateMode === "dates" && draft.startDate) {
    dates = draft.endDate ? `${shortDay(draft.startDate)} – ${shortDay(draft.endDate)}` : `From ${shortDay(draft.startDate)}`;
    if (isFlexibleRange(draft)) datesBadge = periodMode === "window" ? `Best ${length}d` : "Full range";
  }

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
    origin,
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
  searchDisabled = false,
  onSubmit,
  copilotOpen,
  copilotBusy,
  onToggleCopilot,
  historyControl,
  searchAllowance,
}: {
  intent: VacationIntent;
  isSearching: boolean;
  searchDisabled?: boolean;
  onSubmit: (intent: VacationIntent) => void;
  copilotOpen: boolean;
  /** Shows activity on the toggle while the copilot works out of view. */
  copilotBusy: boolean;
  onToggleCopilot: () => void;
  historyControl?: ReactNode;
  searchAllowance?: string;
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
    if (built.ok && !isSearching && !searchDisabled) onSubmit(built.intent);
  }

  function runPreset(preset: (typeof DEMO_PRESETS)[number]) {
    setDraft(draftFromIntent(preset.intent));
    onSubmit(preset.intent);
  }

  return (
    <header className={styles.bar}>
      <form onSubmit={handleSubmit} className={styles.form}>
        <div className={styles.brand}>
          <Image src="/logo-mark.png" alt="" width={36} height={36} className={styles.brandIcon} preload />
          <span className={styles.brandText}>
            Case<span className={styles.brandAccent}>Closed</span>
          </span>
        </div>

        <div className={styles.segmentsBar}>
          <Segment
            icon={PlaneTakeoff}
            label="From"
            value={summary.origin}
            empty={!draft.originQuery.trim()}
            className="max-w-44 min-w-28"
            contentClassName="w-80"
          >
            <OriginFields draft={draft} update={update} />
          </Segment>
          <Separator orientation="vertical" className={styles.segmentSeparator} />
          <Segment icon={MapPin} label="Where" value={summary.location} empty={summary.location === "Anywhere"} className="max-w-56 min-w-32">
            <LocationFields draft={draft} update={update} />
          </Segment>
          <Separator orientation="vertical" className={styles.segmentSeparator} />
          <Segment
            icon={CalendarDays}
            label="When"
            value={summary.dates}
            empty={summary.dates === "Any time"}
            badge={summary.datesBadge}
            contentClassName="w-auto p-0"
          >
            <DateFields draft={draft} update={update} />
          </Segment>
          <Separator orientation="vertical" className={styles.segmentSeparator} />
          <Segment icon={Users} label="Who" value={summary.party} empty={false}>
            <PartyFields draft={draft} update={update} />
          </Segment>
          <Separator orientation="vertical" className={styles.segmentSeparator} />
          <Segment icon={Wallet} label="Budget" value={summary.budget} empty={summary.budgetEmpty}>
            <BudgetFields draft={draft} update={update} />
          </Segment>
          <Separator orientation="vertical" className={styles.segmentSeparator} />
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

          <Button type="submit" size="lg" disabled={isSearching || searchDisabled || !built.ok} className={styles.submitButton}>
            {isSearching ? <LoaderCircle className="animate-spin" /> : <Search />}
            {isSearching ? "Searching…" : "Find Best Trip"}
          </Button>
        </div>

        <div className={styles.controlsRow}>
          {historyControl}
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant={copilotOpen ? "secondary" : "outline"}
                size="icon"
                className={styles.copilotToggle}
                onClick={onToggleCopilot}
                aria-pressed={copilotOpen}
                aria-label={copilotOpen ? "Hide copilot" : "Show copilot"}
              >
                {copilotOpen ? <PanelRightClose /> : <PanelRightOpen />}
                {copilotBusy && !copilotOpen && (
                  <span className={styles.copilotDot} />
                )}
              </Button>
            </TooltipTrigger>
            <TooltipContent>{copilotOpen ? "Hide copilot" : "Show copilot"}</TooltipContent>
          </Tooltip>
        </div>
      </form>

      <div className={styles.chipsRow}>
        <ul className={styles.chipList} aria-label="What the agent understands">
          {!built.ok && <li className={styles.chipError}>{built.error}</li>}
          {chips.map((chip) => {
            const Icon = CHIP_ICONS[chip.group];
            return (
              <li key={chip.id}>
                <Badge variant="secondary" className={styles.chipBadge}>
                  <Icon className={styles.chipIcon} />
                  <span className={styles.chipLabel}>{chip.label}</span>
                  {chip.removable ? (
                    <button
                      type="button"
                      onClick={() => setDraft((current) => removeConstraint(current, chip.id))}
                      className={styles.chipRemoveBtn}
                      aria-label={`Remove ${chip.label}`}
                    >
                      <X className={styles.chipRemoveIcon} />
                    </button>
                  ) : (
                    <span className={styles.chipSpacer} />
                  )}
                </Badge>
              </li>
            );
          })}
        </ul>

        {searchAllowance && (
          <span role="status" className="shrink-0 text-xs font-medium text-muted-foreground">{searchAllowance}</span>
        )}
        <div className={styles.presetsRow}>
          <span className={styles.presetsLabel}>Try:</span>
          {DEMO_PRESETS.map((preset) => (
            <Button
              key={preset.id}
              type="button"
              variant="outline"
              size="xs"
              disabled={isSearching || searchDisabled}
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
