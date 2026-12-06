"use client";

import { Suspense, type ReactNode } from "react";
import { CopilotKitProvider } from "@copilotkit/react-core/v2";
import { TooltipProvider } from "@/components/ui/tooltip";
import { COPILOTKIT_RUNTIME_PATH, USE_MOCK } from "@/lib/env";

export function Providers({ children }: { children: ReactNode }) {
  const content = <TooltipProvider delayDuration={200}>{children}</TooltipProvider>;

  // Mock mode never talks to the runtime, so skip the provider (and its
  // /api/copilotkit/info handshake) entirely.
  if (USE_MOCK) return content;

  // CopilotKitProvider reads Date.now() while rendering, which Cache
  // Components refuses to prerender; Suspense moves it to request time.
  return (
    <Suspense fallback={null}>
      <CopilotKitProvider runtimeUrl={COPILOTKIT_RUNTIME_PATH} showDevConsole={false}>
        {content}
      </CopilotKitProvider>
    </Suspense>
  );
}
