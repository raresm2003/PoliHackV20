// Intent bar styles: form segments, fields, chips, presets
// One ruled band across the top: serif wordmark, flat segments split by 1px rules,
// constraints as a slash-separated line of text instead of boxed chips.

const eyebrow = "text-[0.7rem] font-semibold tracking-[0.16em] text-muted-foreground uppercase";

export const styles = {
  // Segment
  segmentTrigger:
    "flex min-w-0 flex-col items-start justify-center gap-1 px-3.5 py-3 text-left transition-colors duration-300 ease-out-quint hover:bg-warm/70 focus-visible:bg-warm focus-visible:outline-none aria-expanded:bg-warm aria-expanded:shadow-[inset_0_-2px_0_0_var(--color-primary)]",
  segmentLabel: `flex items-center gap-1.5 ${eyebrow}`,
  segmentLabelIcon: "hidden",
  segmentValueRow: "flex max-w-full items-baseline gap-2",
  segmentValueEmpty: "truncate text-[1.05rem] text-muted-foreground",
  segmentValueFilled: "truncate text-[1.05rem] font-medium",
  segmentBadge:
    "h-auto shrink-0 rounded-none border-0 bg-transparent p-0 text-xs font-semibold tracking-wide text-primary",
  segmentPopover:
    "w-[26rem] rounded-none border border-foreground/15 bg-popover p-6 text-base shadow-[0_24px_48px_-28px_oklch(0.3_0.05_60/0.35)] ring-0 [&_input]:h-10 [&_input]:text-base [&_label]:text-sm [&_textarea]:text-base",

  // FieldLabel
  fieldLabelRow: "flex items-baseline justify-between gap-2",
  fieldLabelHint: "text-sm text-muted-foreground",

  // Stepper
  stepperRow: "flex items-center justify-between",
  stepperLabel: "text-base",
  stepperControls: "flex items-center gap-3",
  stepperValue: "w-8 text-center font-heading text-xl tabular-nums",

  // ToggleGroup shared
  selectedItem:
    "h-9 text-sm transition-colors duration-300 ease-out-quint data-[state=on]:bg-primary data-[state=on]:text-primary-foreground data-[state=on]:hover:bg-primary/90 aria-pressed:bg-primary aria-pressed:text-primary-foreground",

  // LocationFields
  locationOpenHint: "border-l-2 border-primary bg-warm px-4 py-3 text-base text-foreground/80",
  locationInputCol: "flex flex-col gap-1.5",
  locationGrid: "grid grid-cols-2 gap-4",
  originInput: "font-mono uppercase",

  // DateFields
  dateFieldsWrap: "flex flex-col",
  flexiblePanel:
    "flex flex-col gap-4 border-t border-border bg-warm/70 p-5 animate-in fade-in slide-in-from-top-1 duration-500 ease-out-quint",
  flexibleHint: "text-base text-foreground/80",
  flexibleSliderWrap: "flex flex-col gap-3",
  weekendRow: "flex items-center justify-between gap-3",
  weekendLabel: "text-base font-normal",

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

  // IntentBar: one band, sections split by rules, no glass or blur.
  bar: "z-20 flex flex-col border-b border-foreground/15 bg-background",
  form: "flex flex-wrap items-stretch border-b border-border lg:flex-nowrap",
  brand: "flex shrink-0 items-center px-4 py-3 sm:px-6 sm:pr-5 lg:border-r lg:border-border",
  brandIcon: "hidden",
  brandText:
    "font-heading text-[1.6rem] leading-none font-medium tracking-[-0.025em] whitespace-nowrap",
  segmentsBar:
    "order-last flex w-full min-w-0 items-stretch overflow-x-auto border-t border-border [scrollbar-width:none] *:shrink-0 lg:order-none lg:w-auto lg:flex-1 lg:border-t-0 lg:*:shrink",
  segmentSeparator: "h-auto bg-border",
  submitButton:
    "sticky right-0 ml-auto h-auto shrink-0 rounded-none px-6 text-base font-semibold tracking-wide transition-colors duration-300 ease-out-quint",
  controlsRow: "ml-auto flex shrink-0 items-center gap-3 px-3 sm:px-4 lg:ml-0 lg:border-l lg:border-border",
  copilotToggle: "relative rounded-none",
  copilotDot: "absolute top-1.5 right-1.5 size-1.5 bg-primary",
  chipsRow: "flex min-h-11 flex-wrap items-center gap-x-8 gap-y-1 px-4 py-2 sm:px-6",
  chipList:
    "flex min-w-0 flex-1 flex-wrap items-center gap-y-0 [&>li:not(:last-child)]:after:mx-2.5 [&>li:not(:last-child)]:after:text-warm-strong [&>li:not(:last-child)]:after:content-['/']",
  chipError: "text-base text-destructive",
  chipBadge:
    "h-6 max-w-80 gap-1 rounded-none border-0 bg-transparent p-0 text-[0.95rem] font-normal text-foreground/85",
  chipIcon: "hidden",
  chipLabel: "truncate",
  chipRemoveBtn:
    "p-0.5 text-muted-foreground/60 transition-colors duration-300 ease-out-quint hover:text-primary",
  chipRemoveIcon: "size-3.5",
  chipSpacer: "hidden",
  presetsRow:
    "flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 lg:shrink-0 [&_button]:h-8 [&_button]:rounded-none [&_button]:border-0 [&_button]:bg-transparent [&_button]:px-0 [&_button]:text-[0.95rem] [&_button]:font-medium [&_button]:underline [&_button]:decoration-warm-strong [&_button]:decoration-2 [&_button]:underline-offset-[6px] [&_button]:transition-colors [&_button]:duration-300 [&_button:hover]:bg-transparent [&_button:hover]:decoration-primary [&_svg]:hidden",
  presetsLabel: eyebrow,
} as const;

// ModeBadge (sits in the intent bar's controls)
export const modeBadge = {
  badge: `h-auto gap-2 rounded-none border-0 bg-transparent px-0 ${eyebrow}`,
  dot: "size-1.5",
  dotMock: "bg-primary",
  dotLive: "bg-[oklch(0.62_0.08_145)]",
} as const;
