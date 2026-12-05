import { Badge } from "@/components/ui/badge";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { USE_MOCK } from "@/lib/env";
import { cn } from "@/lib/utils";
import { modeBadge as styles } from "@/styles/intent-bar.styles";

export function ModeBadge() {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Badge variant="outline" className={styles.badge}>
          <span
            aria-hidden
            className={cn(styles.dot, USE_MOCK ? styles.dotMock : styles.dotLive)}
          />
          {USE_MOCK ? "Mock Mode" : "Live AG-UI"}
        </Badge>
      </TooltipTrigger>
      <TooltipContent side="bottom">
        {USE_MOCK
          ? "Using local fixtures. Set NEXT_PUBLIC_USE_MOCK=false to go live."
          : "Connected to the orchestrator through /api/copilotkit."}
      </TooltipContent>
    </Tooltip>
  );
}
