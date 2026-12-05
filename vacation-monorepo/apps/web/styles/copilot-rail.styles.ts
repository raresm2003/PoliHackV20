// Copilot rail styles: pinned context, activity stepper, conversation, chat form
// Sections divided by 1px rules, not boxes. Messages are marked by a rule or a
// warm block, never bubbles; no avatars or icon tiles.

const eyebrow = "text-[0.7rem] font-semibold tracking-[0.16em] text-muted-foreground uppercase";

export const styles = {
  // PinnedContext
  pinnedSection: "flex flex-col gap-2 border-b border-border px-6 py-3.5",
  pinnedHeading: eyebrow,
  pinnedEmpty: "text-[0.95rem] leading-relaxed text-foreground/70",
  pinnedList: "flex flex-wrap gap-2",
  pinnedItem: "animate-in fade-in-0 slide-in-from-left-1 duration-500 ease-out-quint",
  pinnedBadge:
    "h-auto gap-2 rounded-none border-0 border-l-2 border-primary bg-warm px-3 py-1.5 text-sm font-medium whitespace-normal text-accent-foreground",
  pinnedIcon: "size-3.5 text-primary",

  // StepIcon
  stepIconDone: "size-4.5 text-primary animate-in zoom-in-50 duration-500 ease-out-quint",
  stepIconRunningWrap: "relative flex size-4.5 items-center justify-center",
  stepIconRunningPing: "absolute inset-0 animate-ping bg-primary/25",
  stepIconRunningSpinner: "relative size-4.5 animate-spin text-primary",
  stepIconPending: "size-4.5 text-warm-strong",

  // ToolActivity
  activitySection: "flex flex-col gap-2.5 border-b border-border px-6 py-3.5",
  activityHeader: "flex items-center justify-between",
  activityHeading: `flex items-center gap-1.5 ${eyebrow}`,
  activityHeadingIcon: "hidden",
  activityCounter: "flex items-center gap-2 text-sm font-medium tabular-nums",
  activityCounterActive: "text-primary",
  activityCounterIdle: "text-muted-foreground",
  activityPulse: "size-1.5 animate-pulse bg-primary",
  activityEmpty: "text-[0.95rem] text-foreground/70",
  activityList: "flex flex-col",
  activityStep:
    "relative flex gap-3 pb-3 animate-in fade-in-0 slide-in-from-left-1 duration-500 ease-out-quint last:pb-0",
  activityConnector:
    "absolute top-6 bottom-0 left-[8.5px] w-px transition-colors duration-500 ease-out-quint",
  activityConnectorDone: "bg-primary/40",
  activityConnectorPending: "bg-border",
  stepLabelBase: "text-[0.95rem] leading-5 transition-colors duration-500 ease-out-quint",
  stepLabelPending: "text-muted-foreground",
  stepLabelRunning: "font-medium text-foreground",
  stepLabelDone: "text-foreground/60",

  // Conversation
  userBubble:
    "max-w-[88%] self-end border-r-2 border-primary bg-warm px-4 py-2.5 text-[0.95rem] leading-relaxed whitespace-pre-wrap text-foreground animate-in fade-in-0 slide-in-from-bottom-1 duration-500 ease-out-quint",
  assistantRow:
    "flex gap-3 self-stretch animate-in fade-in-0 slide-in-from-bottom-1 duration-500 ease-out-quint",
  assistantAvatar: "hidden",
  assistantAvatarIcon: "size-4",
  assistantParts: "flex min-w-0 flex-1 flex-col gap-2.5",
  activityBubble: "min-w-0 overflow-x-auto border-l-2 border-primary/50 pl-4",
  textBubble:
    "w-fit max-w-full border-l-2 border-warm-strong pl-4 text-[0.95rem] leading-relaxed whitespace-pre-wrap text-foreground/90",
  activityFallback: "text-sm text-muted-foreground italic",

  // Thinking
  thinkingRow: "flex items-center gap-2",
  thinkingBubble: "flex items-center gap-1.5 border-l-2 border-warm-strong py-2 pl-4",
  thinkingDot: "size-1.5 animate-bounce bg-primary/70",

  // RailPanel
  panel: "flex h-full min-h-0 flex-col overflow-y-auto *:shrink-0",
  scrollArea: "min-h-40 flex-1",
  conversation: "flex flex-col gap-5 px-6 py-5",
  conversationEmpty: "text-[0.95rem] leading-relaxed text-foreground/70",
  form: "flex flex-col gap-3 border-t border-border px-6 pt-4",
  quickActions:
    "flex flex-wrap gap-x-4 gap-y-1 [&_button]:h-7 [&_button]:rounded-none [&_button]:border-0 [&_button]:bg-transparent [&_button]:px-0 [&_button]:text-sm [&_button]:font-medium [&_button]:underline [&_button]:decoration-warm-strong [&_button]:decoration-2 [&_button]:underline-offset-[5px] [&_button]:transition-colors [&_button]:duration-300 [&_button:hover]:bg-transparent [&_button:hover]:decoration-primary [&_svg]:hidden",
  inputWrap: "relative",
  textarea:
    "min-h-16 resize-none rounded-none border-foreground/20 bg-card pr-12 text-base transition-colors duration-300 ease-out-quint focus-visible:border-primary focus-visible:ring-0 md:text-base",
  sendButton: "absolute right-2 bottom-2 rounded-none",
  footer: "px-6 pt-2 pb-3 text-xs text-muted-foreground",

  // RailTitle
  titleRow: "flex min-w-0 items-baseline gap-3",
  titleIcon: "hidden",
  titleText: "font-heading text-2xl font-medium tracking-[-0.015em]",
  titleBadge: `h-auto rounded-none border-0 bg-transparent p-0 ${eyebrow}`,
  titleSpinner: "size-4 animate-spin self-center text-primary",

  // Desktop header
  desktopHeader: "flex h-14 items-center justify-between gap-2 border-b border-border pr-3 pl-6",

  // Mobile header
  mobileHeader: "flex h-14 items-center border-b border-border pr-12 pl-6",

  // CopilotRail
  mobileSheet: "gap-0 p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-[400px]",
  desktopAside:
    "shrink-0 overflow-hidden border-l border-foreground/15 bg-card/60 transition-[width] duration-500 ease-in-out-soft motion-reduce:transition-none",
  desktopAsideOpen: "w-[360px]",
  desktopAsideClosed: "w-0 border-l-0",
  desktopInner: "h-full w-[360px]",
} as const;
