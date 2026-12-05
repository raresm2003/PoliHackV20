const label = "text-xs font-semibold text-muted-foreground";

export const styles = {
  // PinnedContext
  pinnedSection: "flex flex-col gap-2 border-b border-border bg-secondary px-6 py-4",
  pinnedHeading: label,
  pinnedEmpty: "text-sm leading-relaxed text-muted-foreground",
  pinnedList: "flex flex-wrap gap-2",
  pinnedItem: "",
  pinnedBadge:
    "h-auto gap-2 rounded-md border border-border bg-card px-3 py-1 text-sm font-medium whitespace-normal text-foreground",
  pinnedIcon: "size-3.5 text-gold-dark",

  // StepIcon
  stepIconDone: "size-4.5 text-success",
  stepIconRunningWrap: "relative flex size-4.5 items-center justify-center",
  stepIconRunningPing: "absolute inset-0 rounded-full bg-secondary",
  stepIconRunningSpinner: "relative size-4.5 animate-spin text-primary",
  stepIconPending: "size-4.5 text-muted-foreground",

  // ToolActivity
  activitySection: "flex flex-col gap-3 border-b border-border px-6 py-4",
  activityHeader: "flex items-center justify-between",
  activityHeading: `flex items-center gap-1.5 ${label}`,
  activityHeadingIcon: "hidden",
  activityCounter: "flex items-center gap-2 text-sm font-medium tabular-nums",
  activityCounterActive: "text-primary",
  activityCounterIdle: "text-muted-foreground",
  activityPulse: "size-1.5 rounded-full bg-gold-dark",
  activityEmpty: "text-sm text-muted-foreground",
  activityList: "flex flex-col",
  activityStep:
    "relative flex gap-3 pb-3 last:pb-0",
  activityConnector:
    "absolute top-6 bottom-0 left-[8.5px] w-px transition-colors",
  activityConnectorDone: "bg-success/50",
  activityConnectorPending: "bg-border",
  stepLabelBase: "text-sm leading-5 transition-colors",
  stepLabelPending: "text-muted-foreground",
  stepLabelRunning: "font-medium text-foreground",
  stepLabelDone: "text-muted-foreground",

  // Conversation
  userBubble:
    "max-w-[88%] self-end rounded-lg bg-secondary px-4 py-3 text-sm leading-relaxed break-words whitespace-pre-wrap text-foreground",
  assistantRow:
    "flex gap-3 self-stretch",
  assistantAvatar: "hidden",
  assistantAvatarIcon: "size-4",
  assistantParts: "flex min-w-0 flex-1 flex-col gap-3",
  activityBubble: "min-w-0 overflow-x-auto border-l-2 border-border pl-4",
  textBubble:
    "w-fit max-w-full border-l-2 border-border pl-4 text-sm leading-relaxed break-words whitespace-pre-wrap text-foreground",
  activityFallback: "text-sm text-muted-foreground italic",

  // Thinking
  thinkingRow: "flex items-center gap-2",
  thinkingBubble: "flex items-center gap-1.5 border-l-2 border-border py-2 pl-4",
  thinkingDot: "size-1.5 rounded-full bg-muted-foreground motion-safe:animate-pulse",

  // RailPanel
  panel: "flex h-full min-h-0 flex-col overflow-y-auto *:shrink-0",
  scrollArea: "min-h-40 flex-1",
  conversation: "flex flex-col gap-4 px-6 py-4",
  conversationEmpty: "text-sm leading-relaxed text-muted-foreground",
  form: "flex flex-col gap-3 border-t border-border px-6 pt-4",
  quickActions:
    "flex flex-wrap gap-2 [&_button]:h-8 [&_button]:px-3 [&_button]:text-xs [&_svg]:hidden",
  inputWrap: "relative",
  textarea:
    "min-h-16 resize-none rounded-lg border-input bg-card px-3 py-3 pr-12 text-base transition-colors md:text-sm",
  sendButton: "absolute right-2 bottom-2 rounded-full",
  footer: "px-6 pt-2 pb-3 text-xs text-muted-foreground",

  // RailTitle
  titleRow: "flex min-w-0 items-baseline gap-3",
  titleIcon: "hidden",
  titleText: "text-xl font-semibold",
  titleBadge: `h-auto rounded-none border-0 bg-transparent p-0 ${label}`,
  titleSpinner: "size-4 animate-spin self-center text-primary",

  // Desktop header
  desktopHeader: "flex h-14 items-center justify-between gap-2 border-b border-border pr-3 pl-6",

  // Mobile header
  mobileHeader: "flex h-14 items-center border-b border-border pr-12 pl-6",

  // CopilotRail
  mobileSheet: "gap-0 p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-[400px]",
  desktopAside:
    "shrink-0 overflow-hidden border-l border-border bg-card transition-[width] duration-180 motion-reduce:transition-none",
  desktopAsideOpen: "w-[360px]",
  desktopAsideClosed: "w-0 border-l-0",
  desktopInner: "h-full w-[360px]",
} as const;
