const label = "text-xs font-medium text-muted-foreground";

export const styles = {
  // Segment
  segmentTrigger:
    "flex min-w-0 flex-col items-start justify-center gap-1 rounded-md px-4 py-3 text-left transition-colors hover:bg-secondary focus-visible:bg-secondary [--focus-offset:-3px] aria-expanded:bg-secondary aria-expanded:shadow-[inset_0_-2px_0_var(--gold-dark)]",
  segmentLabel: `flex items-center gap-1.5 ${label}`,
  segmentLabelIcon: "hidden",
  segmentValueRow: "flex max-w-full items-baseline gap-2",
  segmentValueEmpty: "truncate text-sm text-muted-foreground",
  segmentValueFilled: "truncate text-sm font-medium text-foreground",
  segmentBadge:
    "h-auto shrink-0 rounded-none border-0 bg-transparent p-0 text-xs font-semibold text-gold-dark",
  segmentPopover:
    "w-[26rem] rounded-xl border border-border bg-popover p-6 text-sm shadow-surface ring-0 [&_input]:h-10 [&_input]:text-base [&_label]:text-sm [&_textarea]:text-base",

  // FieldLabel
  fieldLabelRow: "flex items-baseline justify-between gap-2",
  fieldLabelHint: "text-xs text-muted-foreground",
  fieldHelp: "text-sm text-muted-foreground",

  // Stepper
  stepperRow: "flex items-center justify-between",
  stepperLabel: "text-sm",
  stepperControls: "flex items-center gap-3",
  stepperValue: "w-8 text-center text-base font-semibold tabular-nums",

  // ToggleGroup shared
  selectedItem:
    "h-auto min-h-9 min-w-0 bg-card py-1 text-center text-sm leading-tight whitespace-normal text-foreground transition-colors data-[state=on]:bg-secondary data-[state=on]:shadow-[inset_0_-2px_0_var(--gold-dark)] aria-pressed:bg-secondary",

  // LocationFields
  locationOpenHint: "rounded-md border-l-2 border-gold bg-secondary px-4 py-3 text-sm text-foreground",
  locationInputCol: "flex flex-col gap-1.5",

  // DateFields
  dateFieldsWrap: "flex w-[28rem] max-w-[calc(100vw-2rem)] flex-col",
  dateModeRow: "border-b border-border p-4",
  datePanel: "flex flex-col gap-4 p-4",
  calendar: "mx-auto",
  monthGrid: "grid grid-cols-4 gap-2",
  monthButton:
    "flex flex-col items-center rounded-md border border-border bg-card px-2 py-2 text-sm leading-tight transition-colors hover:bg-secondary [--focus-offset:-1px]",
  monthButtonInRange: "bg-secondary",
  monthButtonEdge: "font-semibold shadow-[inset_0_-2px_0_var(--gold-dark)]",
  monthYear: "text-xs font-normal text-muted-foreground",
  flexiblePanel:
    "flex flex-col gap-4 border-t border-border bg-secondary p-4",
  flexibleHint: "text-sm text-foreground",
  flexibleSliderWrap: "flex flex-col gap-3",
  weekendRow: "flex items-center justify-between gap-3",
  weekendLabel: "text-sm font-normal",

  // PartyFields
  partyWrap: "flex flex-col gap-4",
  agesGrid: "grid grid-cols-6 gap-1.5",
  ageInput: "px-1 text-center",
  notesWrap: "flex flex-col gap-1.5",
  notesTextarea: "resize-none",

  // BudgetFields
  budgetWrap: "flex flex-col gap-4",
  budgetGrid: "grid grid-cols-2 gap-4",
  budgetCol: "flex flex-col gap-1.5",
  swappedHint: "text-sm text-muted-foreground",
  priorityCol: "flex flex-col gap-1.5",

  // ActivityFields
  activityWrap: "flex flex-col gap-4",
  tagsCol: "flex flex-col gap-1.5",
  tagsGroup: "flex-wrap justify-start",
  tagItem: "capitalize",
  freeTextCol: "flex flex-col gap-1.5",

  // Intent bar
  bar: "z-20 flex flex-col border-b border-border bg-background",
  form: "flex flex-wrap items-stretch border-b border-border lg:flex-nowrap",
  brand: "flex shrink-0 items-center gap-2.5 px-4 py-3 sm:px-6 sm:pr-5 lg:border-r lg:border-border",
  brandIcon: "size-9 shrink-0 rounded-lg",
  brandText:
    "text-xl leading-tight font-semibold tracking-tight whitespace-nowrap text-foreground",
  brandAccent: "text-gold-dark",
  segmentsBar:
    "order-last flex w-full min-w-0 items-stretch overflow-x-auto border-t border-border [scrollbar-width:none] *:shrink-0 lg:order-none lg:w-auto lg:flex-1 lg:border-t-0 lg:*:shrink",
  segmentSeparator: "h-auto bg-border",
  submitButton:
    "sticky right-0 my-2 mr-3 ml-auto h-10 shrink-0 self-center rounded-full px-4 text-sm font-semibold transition-colors",
  controlsRow: "ml-auto flex shrink-0 items-center gap-3 px-3 sm:px-4 lg:ml-0 lg:border-l lg:border-border",
  copilotToggle: "relative rounded-full",
  copilotDot: "absolute top-1.5 right-1.5 size-1.5 rounded-full bg-gold-dark",
  chipsRow: "flex min-h-11 flex-wrap items-center gap-x-8 gap-y-2 bg-secondary px-4 py-2 sm:px-6",
  chipList:
    "flex min-w-0 flex-1 flex-wrap items-center gap-y-0 [&>li:not(:last-child)]:after:mx-2 [&>li:not(:last-child)]:after:text-muted-foreground [&>li:not(:last-child)]:after:content-['/']",
  chipError: "text-sm text-destructive",
  chipBadge:
    "h-6 max-w-80 gap-1 rounded-none border-0 bg-transparent p-0 text-sm font-normal text-foreground",
  chipIcon: "hidden",
  chipLabel: "truncate",
  chipRemoveBtn:
    "rounded-sm p-0.5 text-muted-foreground transition-colors hover:text-primary [--focus-offset:-1px]",
  chipRemoveIcon: "size-3.5",
  chipSpacer: "hidden",
  presetsRow:
    "flex min-w-0 flex-wrap items-center gap-2 lg:shrink-0 [&_button]:h-8 [&_button]:px-3 [&_button]:text-xs [&_svg]:hidden",
  presetsLabel: label,
} as const;

// ModeBadge (sits in the intent bar's controls)
export const modeBadge = {
  badge: `h-auto gap-2 rounded-none border-0 bg-transparent px-0 ${label}`,
  dot: "size-1.5 rounded-full",
  dotMock: "bg-muted-foreground",
  dotLive: "bg-success",
} as const;
