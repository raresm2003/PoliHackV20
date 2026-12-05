import { z } from "zod";
import { TripWorkspaceStateSchema } from "./workspace.js";

export const SlotKeySchema = z.enum(["flight", "accommodation", "activities"]);

export const SwapRequestSchema = z.object({
  slot: SlotKeySchema,
  alternativeId: z.string().min(1),
});

export const SwapResponseSchema = z.object({
  workspace: TripWorkspaceStateSchema,
  requiresDateResync: z.boolean(),
  resyncReason: z.string().min(1).optional(),
});

export type SlotKey = z.infer<typeof SlotKeySchema>;
export type SwapRequest = z.infer<typeof SwapRequestSchema>;
export type SwapResponse = z.infer<typeof SwapResponseSchema>;
