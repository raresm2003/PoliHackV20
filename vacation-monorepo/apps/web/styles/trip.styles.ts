// Trip page styles: slot cards, swap tray, trip canvas
// Editorial and flat: serif headlines, 1px rules instead of boxes, warm caramel accent.
// The three slots are rows of one ruled ledger: title on the left, details and
// price on the right, alternatives side by side underneath. Rows never stretch
// to match each other, so there is no dead space inside them.

export const slotCard = {
  // On wide canvases the card is a 2-column grid: header | content; the swap tray
  // (the only child without a data-slot) spans both columns.
  card: "group/slot relative grid grid-cols-1 gap-x-0 gap-y-4 rounded-none bg-transparent pt-6 pb-0 shadow-none ring-0 [--card-spacing:--spacing(6)] transition-colors duration-500 ease-out-quint hover:bg-warm/45 @3xl:grid-cols-[minmax(0,0.95fr)_minmax(0,1.05fr)] *:not-data-[slot]:col-span-full",
  cardLocked: "bg-warm/70 shadow-[inset_3px_0_0_0_var(--color-primary)] hover:bg-warm/70",
  description:
    "flex flex-wrap items-center gap-2 text-[0.7rem] font-semibold tracking-[0.18em] text-muted-foreground uppercase",
  descriptionIcon: "hidden",
  lockedBadge:
    "h-auto gap-1.5 rounded-none border-0 bg-transparent p-0 text-[0.7rem] font-semibold tracking-[0.18em] text-primary uppercase before:content-['·'] [&>svg]:hidden",
  title: "font-heading text-[2rem] leading-[1.08] font-medium tracking-[-0.015em] text-balance",
  lockButton: "",
  // Content: detail lines on the left, the price pinned top-right beside them.
  content:
    "flex flex-col gap-2 @3xl:grid @3xl:grid-cols-[minmax(0,1fr)_auto] @3xl:content-start @3xl:gap-x-8 @3xl:gap-y-2",
  feedback:
    "flex w-fit items-center gap-2 border-l-2 border-primary bg-warm px-3 py-1.5 text-sm font-medium text-accent-foreground animate-in fade-in slide-in-from-left-1 duration-500 ease-out-quint",
  feedbackIcon: "hidden",
  resyncOverlay:
    "absolute inset-0 z-10 flex items-center justify-center bg-background/85 animate-in fade-in duration-500",
  resyncBadge:
    "flex items-center gap-2 border border-foreground/15 bg-background px-4 py-2 text-sm font-medium",
  resyncSpinner: "size-4 animate-spin text-primary",
} as const;

export const swapTray = {
  root: "border-t border-border",
  trigger:
    "flex w-full items-center justify-between px-6 py-4 text-[0.75rem] font-semibold tracking-[0.16em] text-foreground/80 uppercase transition-colors duration-300 ease-out-quint hover:bg-warm/70 hover:text-foreground focus-visible:bg-warm focus-visible:outline-none",
  triggerLabel: "flex items-center gap-2",
  triggerIcon: "hidden",
  chevron: "size-4 text-muted-foreground transition-transform duration-500 ease-out-quint",
  chevronOpen: "rotate-180",
  // Alternatives sit side by side under the row on wide canvases.
  list: "flex flex-col divide-y divide-border border-t border-border animate-in fade-in slide-in-from-top-1 duration-500 ease-out-quint @3xl:grid @3xl:grid-cols-3 @3xl:divide-x @3xl:divide-y-0",
  item: "flex flex-col gap-2.5 px-6 py-5 transition-colors duration-300 ease-out-quint hover:bg-warm/50",
  badges: "flex flex-wrap items-center gap-x-4 gap-y-1",
  archetypeBadge:
    "h-auto gap-2 rounded-none border-0 bg-transparent p-0 text-[0.7rem] font-semibold tracking-[0.16em] uppercase before:size-1.5 before:content-['']",
  deltaBadge:
    "h-auto rounded-none border-0 bg-transparent p-0 font-heading text-lg font-medium tabular-nums",
  deltaNegative: "text-primary",
  deltaPositive: "text-foreground/70",
  datesBadge: "h-auto rounded-none bg-warm px-2 py-0.5 text-xs text-accent-foreground",
  tradeoffPill: "w-fit max-w-full font-heading text-lg leading-snug text-foreground/85 italic",
  detailRow: "flex items-end justify-between gap-4",
  detailText: "flex min-w-0 flex-col gap-0.5",
  detailTitle: "truncate text-base font-semibold",
  detailSub: "truncate text-sm text-muted-foreground",
  detailPrice: "shrink-0 font-heading text-2xl font-medium tracking-tight tabular-nums",
  disabledWrap:
    "w-full focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
  swapButton: "h-9 w-full rounded-none text-sm font-semibold tracking-wide",
} as const;

/** Trade-off labels: a small square marker instead of a tinted pill. */
export const archetype = {
  value: "text-primary before:bg-primary",
  comfort: "text-foreground before:bg-foreground",
  wildcard: "text-accent-foreground before:border before:border-accent-foreground",
} as const;

// Price: below the details on narrow canvases, top-right of the row on wide ones.
const slotPrice =
  "pt-2 font-heading text-[2.75rem] leading-none font-medium tracking-[-0.02em] tabular-nums @3xl:col-start-2 @3xl:row-span-2 @3xl:row-start-1 @3xl:pt-0 @3xl:text-right";

export const flightCard = {
  detail: "flex items-center gap-1.5 text-lg text-foreground/75",
  price: slotPrice,
} as const;

export const stayCard = {
  detail: "flex items-center gap-1.5 text-lg text-foreground/75",
  price: slotPrice,
} as const;

export const activitiesCard = {
  weatherLine:
    "flex w-fit items-center gap-2 text-sm font-medium tracking-wide text-muted-foreground",
  weatherIcon: "size-4 shrink-0 text-primary",
  description: "line-clamp-3 text-lg leading-relaxed text-foreground/75",
  price: slotPrice,
} as const;

export const tripCanvas = {
  // Shell: transparent so the white-to-cream page fade shows through.
  shell:
    "@container min-h-0 min-w-0 flex-1 overflow-y-auto px-6 py-7 sm:px-10",

  // BudgetSummary: an open band under a heavy rule, not a card.
  budgetContent: "flex flex-col gap-4 border-t-2 border-foreground px-0 pt-5",
  budgetTop: "flex flex-wrap items-end justify-between gap-x-10 gap-y-4",
  budgetBreakdown:
    "flex flex-wrap items-baseline gap-x-10 gap-y-2 text-sm font-medium tracking-[0.12em] text-muted-foreground uppercase",
  budgetValue:
    "ml-2 font-heading text-2xl font-medium tracking-normal text-foreground normal-case tabular-nums",
  budgetTotalWrap: "flex items-baseline gap-5",
  budgetRemaining: "text-base",
  budgetRemainingOver: "text-destructive",
  budgetRemainingUnder: "text-muted-foreground",
  budgetTotal:
    "font-heading text-6xl leading-none font-medium tracking-[-0.025em] tabular-nums",
  budgetBar: "relative h-1 bg-warm-strong/50",
  budgetBarFillOk: "h-full bg-primary transition-[width] duration-700 ease-out-quint",
  budgetBarFillOver: "h-full bg-destructive transition-[width] duration-700 ease-out-quint",
  budgetTargetMark: "absolute -top-2 h-5 w-px bg-foreground",
  budgetFooter: "flex justify-between text-sm tracking-wide text-muted-foreground",
  budgetHardMaxOver: "font-medium text-destructive",

  // SearchProgress: an open list near the top, no floating card.
  searchCard:
    "w-full max-w-3xl gap-6 rounded-none bg-transparent py-0 shadow-none ring-0 [--card-spacing:--spacing(0)] [&_[data-slot=card-description]]:text-lg [&_[data-slot=card-title]]:font-heading [&_[data-slot=card-title]]:text-5xl [&_[data-slot=card-title]]:font-medium [&_[data-slot=card-title]]:tracking-[-0.02em]",
  searchList: "flex flex-col divide-y divide-border border-y border-border",
  searchStep: "flex items-center gap-4 py-4 text-xl",
  searchStepPending: "text-muted-foreground",
  searchStepDoneIcon: "size-5 text-primary",
  searchStepRunningIcon: "size-5 animate-spin text-primary",
  searchStepPendingIcon: "size-5 text-warm-strong",

  // EmptyState: a big left-aligned headline, no icon, no centered void.
  empty: "flex w-full flex-col items-start gap-8 border-b border-foreground/15 pt-8 pb-12 text-left",
  emptyIcon: "hidden",
  emptyHeading:
    "font-heading text-[clamp(3.5rem,11cqi,9rem)] leading-[0.95] font-medium tracking-[-0.035em] text-balance",
  emptyText:
    "max-w-[48ch] text-2xl leading-relaxed text-foreground/75 [&_b]:font-semibold [&_b]:text-primary",

  // TripCanvas
  // The Separator and the budget Card are direct children: hide the first, unbox the second.
  canvasWrap:
    "flex w-full flex-col gap-8 *:data-[slot=card]:rounded-none *:data-[slot=card]:bg-transparent *:data-[slot=card]:py-0 *:data-[slot=card]:shadow-none *:data-[slot=card]:ring-0 *:data-[slot=separator]:hidden",
  header:
    "grid gap-x-12 gap-y-4 pb-1 @4xl:grid-cols-[minmax(0,1fr)_auto] @4xl:items-end",
  headerLeft: "flex flex-col gap-3",
  heading:
    "font-heading text-5xl leading-[0.95] font-medium tracking-[-0.03em] text-balance @3xl:text-6xl",
  headingNights:
    "ml-4 align-middle font-sans text-xl font-normal tracking-normal text-muted-foreground",
  rationale: "max-w-[62ch] text-lg leading-relaxed text-foreground/75",
  headerBadges: "flex flex-wrap items-baseline gap-x-6 gap-y-2 @4xl:flex-col @4xl:items-end",
  dataBadge:
    "h-auto rounded-none border-0 bg-transparent p-0 text-[0.7rem] font-semibold tracking-[0.18em] text-muted-foreground uppercase",
  dataBadgeIcon: "hidden",
  weatherBadge:
    "h-auto gap-2 rounded-none border-0 bg-transparent p-0 font-heading text-3xl font-medium text-foreground [&>svg.lucide]:size-6!",
  weatherBadgeIcon: "text-primary",
  resyncNotice:
    "flex items-center gap-3 border-l-2 border-primary bg-warm px-5 py-3 text-base animate-in fade-in slide-in-from-top-1 duration-500 ease-out-quint",
  resyncNoticeIcon: "size-4 shrink-0 animate-spin text-primary",
  resyncNoticeDoneIcon: "size-4 shrink-0 text-primary",
  // One ruled ledger: the three slots stacked as rows, split by 1px rules.
  grid: "flex flex-col divide-y divide-foreground/15 border-y border-foreground/15",
  verifiedText: "-mt-4 text-sm text-muted-foreground",
} as const;
