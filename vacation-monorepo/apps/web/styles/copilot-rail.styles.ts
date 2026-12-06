export const styles = {
  // Conversation
  userBubble:
    "max-w-[88%] self-end rounded-lg bg-secondary px-4 py-3 text-sm leading-relaxed break-words whitespace-pre-wrap text-foreground",
  assistantRow:
    "flex gap-3 self-stretch",
  assistantParts: "flex min-w-0 flex-1 flex-col gap-3",
  activityBubble: "min-w-0 overflow-x-auto border-l-2 border-border pl-4",
  textBubble:
    "w-fit max-w-full border-l-2 border-border pl-4 text-sm leading-relaxed break-words whitespace-pre-wrap text-foreground",
  activityFallback: "text-sm text-muted-foreground italic",

  // Thinking
  thinkingRow: "flex items-center gap-2",
  thinkingBubble: "flex items-center gap-1.5 border-l-2 border-border py-2 pl-4",
  thinkingDot: "size-1.5 rounded-full bg-muted-foreground motion-safe:animate-pulse",
  thinkingText: "ml-1.5 text-sm text-muted-foreground",

  // RailPanel
  panel: "flex h-full min-h-0 flex-col overflow-y-auto *:shrink-0",
  scrollArea: "min-h-40 flex-1",
  conversation: "flex flex-col gap-4 px-6 py-4",
  conversationEmpty: "text-sm leading-relaxed text-muted-foreground",
  form: "flex flex-col gap-3 border-t border-border px-6 py-4",
  quickActions:
    "flex flex-wrap gap-2 [&_button]:h-8 [&_button]:px-3 [&_button]:text-xs",
  inputWrap: "relative",
  textarea:
    "min-h-16 resize-none rounded-lg border-input bg-card px-3 py-3 pr-12 text-base transition-colors md:text-sm",
  sendButton: "absolute right-2 bottom-2 rounded-full",

  // RailTitle
  titleText: "text-xl font-semibold",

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
