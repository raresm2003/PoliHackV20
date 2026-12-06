export const slotCard = {
  // On wide canvases the card is a 2-column grid: header | content; the swap tray
  // (the only child without a data-slot) spans both columns.
  card: "group/slot relative grid grid-cols-1 gap-x-0 gap-y-4 rounded-xl border border-border bg-card pt-6 pb-0 shadow-none ring-0 [--card-spacing:--spacing(6)] @3xl:grid-cols-[minmax(0,0.95fr)_minmax(0,1.05fr)] *:not-data-[slot]:col-span-full",
  cardLocked: "shadow-[inset_3px_0_0_var(--gold-accent)]",
  description:
    "flex flex-wrap items-center gap-2 text-sm font-medium text-muted-foreground",
  descriptionIcon: "hidden",
  step: "rounded-md bg-secondary px-2 py-0.5 text-xs font-semibold tracking-wide text-gold-dark uppercase",
  lockedBadge:
    "h-auto gap-1.5 rounded-md border-0 bg-success/10 px-2 py-0.5 text-xs font-semibold text-success [&>svg]:hidden",
  title: "font-sans text-2xl leading-tight font-semibold text-balance",
  hint: "text-sm text-muted-foreground",
  lockButton: "h-8 rounded-full px-3.5 text-sm font-semibold",
  // Content: detail lines on the left, the price pinned top-right beside them.
  content:
    "flex flex-col gap-2 @3xl:grid @3xl:grid-cols-[minmax(0,1fr)_auto] @3xl:content-start @3xl:gap-x-8 @3xl:gap-y-2",
  feedback:
    "flex w-fit items-center gap-2 rounded-md border-l-2 border-gold bg-secondary px-3 py-2 text-sm font-medium text-foreground",
  feedbackIcon: "hidden",
  resyncOverlay:
    "absolute inset-0 z-10 flex items-center justify-center bg-background/90",
  resyncBadge:
    "flex items-center gap-2 rounded-md border border-border bg-background px-4 py-2 text-sm font-medium",
  resyncSpinner: "size-4 animate-spin text-primary",
} as const;

export const swapTray = {
  root: "border-t border-border",
  trigger:
    "flex w-full items-center justify-between px-6 py-4 text-sm font-semibold text-foreground transition-colors hover:bg-secondary focus-visible:bg-secondary [--focus-offset:-3px] aria-expanded:bg-secondary",
  triggerLabel: "flex items-center gap-2",
  triggerIcon: "hidden",
  chevron: "size-4 text-muted-foreground transition-transform motion-reduce:transition-none",
  chevronOpen: "rotate-180",
  // Alternatives sit side by side under the row on wide canvases.
  list: "flex flex-col divide-y divide-border border-t border-border @3xl:grid @3xl:grid-cols-3 @3xl:divide-x @3xl:divide-y-0",
  item: "flex flex-col gap-3 px-6 py-4",
  badges: "flex flex-wrap items-center gap-x-4 gap-y-1",
  archetypeBadge:
    "h-auto gap-2 rounded-none border-0 bg-transparent p-0 text-xs font-semibold before:size-1.5 before:rounded-full before:content-['']",
  deltaBadge:
    "h-auto rounded-none border-0 bg-transparent p-0 text-sm font-semibold tabular-nums",
  deltaNegative: "text-success",
  deltaPositive: "text-muted-foreground",
  datesBadge: "h-auto rounded-md bg-secondary px-2 py-0.5 text-xs text-gold-dark",
  tradeoffPill: "w-fit max-w-full text-sm leading-relaxed text-muted-foreground",
  detailRow: "flex items-end justify-between gap-4",
  detailText: "flex min-w-0 flex-col gap-0.5",
  detailTitle: "truncate text-base font-semibold",
  detailSub: "text-sm text-muted-foreground",
  detailPrice: "shrink-0 text-lg font-semibold tabular-nums",
  disabledWrap: "w-full rounded-full",
  swapButton: "h-9 w-full rounded-full text-sm font-semibold",
} as const;

/** Trade-off labels share the same treatment across all three slots. */
export const archetype = {
  value: "text-gold-dark before:bg-gold",
  comfort: "text-foreground before:bg-foreground",
  wildcard: "text-muted-foreground before:border before:border-muted-foreground",
} as const;

// Price: below the details on narrow canvases, top-right of the row on wide ones.
const slotPrice =
  "pt-2 text-[1.75rem] leading-tight font-semibold tabular-nums @3xl:col-start-2 @3xl:row-span-2 @3xl:row-start-1 @3xl:pt-0 @3xl:text-right";

const slotDetail = "flex items-center gap-1.5 text-[0.95rem] text-foreground/80";
const slotDetailLabel = "font-medium text-muted-foreground";
const slotPriceCaption = "block text-xs font-medium tracking-wide text-muted-foreground uppercase";

export const flightCard = {
  detail: slotDetail,
  detailLabel: slotDetailLabel,
  priceCaption: slotPriceCaption,
  price: slotPrice,
} as const;

export const stayCard = {
  detail: slotDetail,
  detailLabel: slotDetailLabel,
  priceCaption: slotPriceCaption,
  price: slotPrice,
} as const;

export const activitiesCard = {
  // Full card width, under the header like the other cards' swap tray: one
  // column on narrow canvases, two columns of four on wide ones.
  list: "grid grid-cols-1 gap-x-10 border-t border-border px-6 py-2 @3xl:grid-flow-col @3xl:grid-cols-2 @3xl:grid-rows-4",
  item: "flex items-start gap-3 border-b border-border py-3 last:border-b-0 @3xl:[&:nth-child(4n)]:border-b-0",
  rank: "mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-secondary text-xs font-semibold tabular-nums text-muted-foreground",
  body: "flex min-w-0 flex-1 flex-col gap-0.5",
  name: "line-clamp-2 text-[0.95rem] font-medium text-foreground",
  meta: "flex items-center gap-1.5 text-xs text-muted-foreground",
  metaIcon: "size-3.5 shrink-0",
  price: "shrink-0 text-sm font-medium tabular-nums text-foreground",
  itemLocked: "-mx-2 rounded-md bg-secondary px-2",
  rankLocked: "bg-gold-dark text-primary-foreground",
  lockButton: "-my-0.5 h-8 w-[5.5rem] shrink-0 rounded-full text-sm font-semibold",
} as const;

export const tripCanvas = {
  shell:
    "@container min-h-0 min-w-0 flex-1 overflow-y-auto bg-background px-6 py-8 sm:px-10",

  // Budget summary
  budgetContent: "flex flex-col gap-5 px-6",
  budgetTop: "flex flex-wrap items-end justify-between gap-x-8 gap-y-3",
  budgetIntro: "flex flex-col gap-1",
  budgetHeading: "text-lg font-semibold text-primary-foreground",
  budgetSub: "text-sm text-primary-foreground/70",
  budgetBreakdown:
    "grid grid-cols-2 gap-x-6 gap-y-3 border-y border-primary-foreground/15 py-4 text-sm text-primary-foreground/75 @2xl:grid-cols-4",
  budgetLine: "flex flex-col gap-0.5",
  budgetValue:
    "text-lg font-semibold text-primary-foreground tabular-nums",
  budgetTotalWrap: "flex flex-col items-start gap-1 @xl:items-end",
  budgetTotalLabel: "text-xs font-semibold tracking-wide text-primary-foreground/70 uppercase",
  budgetRemaining: "text-sm",
  budgetRemainingOver: "font-medium text-destructive-on-dark",
  budgetRemainingUnder: "font-medium text-gold-light",
  budgetTotal:
    "text-4xl leading-none font-semibold text-gold-light tabular-nums",
  budgetBar: "relative h-1.5 rounded-full bg-primary-foreground/25",
  budgetBarFillOk: "h-full rounded-full bg-gold-light transition-[width] motion-reduce:transition-none",
  budgetBarFillOver: "h-full rounded-full bg-destructive-on-dark transition-[width] motion-reduce:transition-none",
  budgetTargetMark: "absolute -top-1 h-3.5 w-px bg-primary-foreground",
  budgetFooter: "flex flex-wrap justify-between gap-x-4 gap-y-1 text-sm text-primary-foreground/85",
  budgetLimits: "flex gap-4",
  budgetHardMaxOver: "font-medium text-destructive-on-dark",

  // Search progress
  searchCard:
    "w-full max-w-3xl gap-6 rounded-xl border border-border bg-card shadow-none ring-0 [--card-spacing:--spacing(6)] [&_[data-slot=card-description]]:text-base [&_[data-slot=card-title]]:font-sans [&_[data-slot=card-title]]:text-2xl [&_[data-slot=card-title]]:font-semibold",
  searchList: "flex flex-col divide-y divide-border border-y border-border",
  searchStep: "flex items-center gap-4 py-4 text-base",
  searchStepPending: "text-muted-foreground",
  searchStepDoneIcon: "size-5 text-success",
  searchStepRunningIcon: "size-5 animate-spin text-primary",
  searchStepPendingIcon: "size-5 text-muted-foreground",

  // Introductory state
  empty: "flex w-full flex-col items-start gap-4 border-b border-border pt-8 pb-12 text-left",
  emptyIcon: "hidden",
  emptyHeading:
    "font-heading text-[clamp(2.5rem,5cqi,3.25rem)] leading-[1.12] font-normal text-balance",
  emptyText:
    "max-w-[62ch] text-lg leading-relaxed text-muted-foreground [&_b]:font-semibold [&_b]:text-primary",
  howList: "mt-6 grid w-full gap-4 @3xl:grid-cols-3",
  howItem: "flex flex-col gap-1.5 rounded-xl border border-border bg-card p-5",
  howIcon: "mb-2 flex size-10 items-center justify-center rounded-full bg-dark-surface text-gold-light",
  howStep: "text-xs font-semibold tracking-wide text-gold-dark uppercase",
  howTitle: "text-lg font-semibold text-foreground",
  howText: "text-sm leading-relaxed text-muted-foreground",

  // The budget card is a direct child; the itinerary cards sit inside the slot stack.
  canvasWrap:
    "flex w-full flex-col gap-8 *:data-[slot=card]:rounded-xl *:data-[slot=card]:bg-dark-surface *:data-[slot=card]:py-6 *:data-[slot=card]:text-primary-foreground *:data-[slot=card]:ring-0 *:data-[slot=separator]:hidden",
  header: "grid gap-x-12 gap-y-4 pb-1 @4xl:grid-cols-[minmax(0,1fr)_auto] @4xl:items-end",
  headerLeft: "flex flex-col gap-2",
  heading:
    "text-[1.75rem] leading-tight font-semibold text-balance @3xl:text-4xl",
  headingNights:
    "ml-4 align-middle text-sm font-medium whitespace-nowrap text-muted-foreground",
  rationale: "max-w-[62ch] text-base leading-relaxed text-muted-foreground",
  headerBadges: "flex flex-wrap items-baseline gap-x-6 gap-y-2 @4xl:flex-col @4xl:items-end",
  dataBadge:
    "h-auto rounded-none border-0 bg-transparent p-0 text-xs font-medium text-muted-foreground",
  dataBadgeIcon: "hidden",
  weatherBadge:
    "h-auto gap-2 rounded-md border-0 bg-secondary px-3 py-2 text-sm font-medium text-foreground [&>svg.lucide]:size-4!",
  weatherBadgeIcon: "text-gold-dark",
  resyncNotice:
    "flex items-center gap-3 rounded-md border-l-2 border-gold bg-secondary px-4 py-3 text-sm",
  resyncNoticeIcon: "size-4 shrink-0 animate-spin text-primary",
  resyncNoticeDoneIcon: "size-4 shrink-0 text-primary",
  grid: "flex flex-col gap-4",
  verifiedText: "-mt-4 text-sm text-muted-foreground",
  groundNotice:
    "flex items-start gap-3 rounded-md border-l-2 border-gold bg-secondary px-4 py-3 text-sm leading-relaxed",
  groundNoticeIcon: "mt-0.5 size-4 shrink-0 text-gold-dark",
  checkoutBar:
    "flex flex-wrap items-center justify-between gap-4 rounded-xl border border-border bg-card px-6 py-4",
  checkoutText: "text-sm text-muted-foreground",
  checkoutTextReady: "text-base font-medium text-foreground",
  checkoutChecklistWrap: "flex flex-col gap-2",
  checkoutChecklist: "flex flex-wrap gap-x-6 gap-y-1",
  checkoutStep: "flex items-center gap-2 text-sm text-muted-foreground",
  checkoutStepDone: "font-medium text-success",
  checkoutButton: "h-10 rounded-full px-6 text-sm font-semibold",
} as const;
