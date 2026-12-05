import { EventType, type BaseEvent } from "@ag-ui/core";
import { EventEncoder } from "@ag-ui/encoder";
import type { TripWorkspaceState } from "@vacation/contracts";

export interface AgUiEmitter {
  runStarted(threadId: string, runId: string): void;
  stepStarted(stepName: string): void;
  stepFinished(stepName: string): void;
  stateSnapshot(workspace: TripWorkspaceState): void;
  textMessage(messageId: string, text: string): void;
  runFinished(threadId: string, runId: string): void;
  runError(message: string): void;
}

/**
 * Wraps @ag-ui/encoder's EventEncoder into a ReadableStream SSE Response
 * with typed AG-UI lifecycle, step, state snapshot, and text message helpers.
 */
export function createAgUiStream(
  acceptHeader: string | undefined,
  handler: (emit: AgUiEmitter) => Promise<void>
): Response {
  const encoder = new EventEncoder({ accept: acceptHeader });
  const textEncoder = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let terminated = false;

      const send = (event: BaseEvent): void => {
        if (terminated) return;
        const encoded = encoder.encode(event);
        controller.enqueue(textEncoder.encode(encoded));
      };

      const emit: AgUiEmitter = {
        runStarted(threadId: string, runId: string): void {
          send({
            type: EventType.RUN_STARTED,
            threadId,
            runId,
            timestamp: Date.now(),
          });
        },

        stepStarted(stepName: string): void {
          send({
            type: EventType.STEP_STARTED,
            stepName,
            timestamp: Date.now(),
          });
        },

        stepFinished(stepName: string): void {
          send({
            type: EventType.STEP_FINISHED,
            stepName,
            timestamp: Date.now(),
          });
        },

        stateSnapshot(workspace: TripWorkspaceState): void {
          send({
            type: EventType.STATE_SNAPSHOT,
            snapshot: workspace,
            timestamp: Date.now(),
          });
        },

        textMessage(messageId: string, text: string): void {
          const timestamp = Date.now();
          send({
            type: EventType.TEXT_MESSAGE_START,
            messageId,
            role: "assistant",
            timestamp,
          });
          send({
            type: EventType.TEXT_MESSAGE_CONTENT,
            messageId,
            delta: text,
            timestamp,
          });
          send({
            type: EventType.TEXT_MESSAGE_END,
            messageId,
            timestamp,
          });
        },

        runFinished(threadId: string, runId: string): void {
          send({
            type: EventType.RUN_FINISHED,
            threadId,
            runId,
            timestamp: Date.now(),
          });
          terminated = true;
        },

        runError(message: string): void {
          send({
            type: EventType.RUN_ERROR,
            message,
            timestamp: Date.now(),
          });
          terminated = true;
        },
      };

      try {
        await handler(emit);
      } catch (error) {
        if (!terminated) {
          emit.runError(
            error instanceof Error ? error.message : String(error)
          );
        }
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    },
  });
}
