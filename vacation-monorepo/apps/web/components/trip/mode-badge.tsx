import { Badge } from "@/components/ui/badge";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { USE_MOCK } from "@/lib/env";
import { cn } from "@/lib/utils";

export function ModeBadge() {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Badge variant="outline" className="gap-1.5 font-mono text-[11px]">
          <span
            aria-hidden
            className={cn("size-1.5 rounded-full", USE_MOCK ? "bg-amber-500" : "bg-emerald-500")}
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
