import { createHash } from "node:crypto";
import type { BackendShell } from "@wanex/assistant/backend"
import { conversationOperationId } from "./operation.js"
import { conversationActivityId } from "./projection.js"
import type {
  ConversationEvent,
  ConversationEventListener,
  ConversationEventUnsubscribe,
  ConversationEvents
} from "./model.js"

export interface ConversationEventHub
  extends ConversationEvents {
  dispose(): Promise<void>
}

type ConversationEventBackend = {
  readonly events: BackendShell["events"]
  readonly commands: Pick<
    BackendShell["commands"],
    "readConversationOperation"
  >
}

export function createConversationEventHub(request: {
  readonly tasks?: import("./tasks.js").ConversationTaskPort
  readonly backend: ConversationEventBackend
  readonly readAttentionTarget?: import("../model.js").ShellOptions["readAttentionTarget"]
}): ConversationEventHub {
  const listeners = new Set<ConversationEventListener>()
  const activeAttemptByOperation = new Map<string, string>()
  const parents = new Map<string, Awaited<ReturnType<import("./tasks.js").ConversationTaskPort["parent"]>>>()
  const childAttempts = new Set<string>()
  let sequence = 0
  let disposed = false
  let tail: Promise<void> = Promise.resolve()

  const unsubscribe = request.backend.events.subscribeConversationEvents(
    (event) => {
      if (disposed) {
        return
      }
      tail = tail.then(async () => {
        if (disposed) {
          return
        }
        const reference = event.reference
        if (request.tasks) {
          const key = JSON.stringify(reference);
          if (!parents.has(key)) {
            if (parents.size >= 256) parents.delete(parents.keys().next().value!);
            parents.set(key, await request.tasks.parent(reference));
          }
          const parent = parents.get(key);
          if (parent) {
            // Child text never enters the parent transcript or stream. One first
            // delta per attempt plus durable lifecycle changes refresh status.
            const attempt = event.kind === "wanex-app.conversation.assistant-part-delta" ? `${key}:${event.attemptId}` : undefined;
            if (attempt === undefined || !childAttempts.has(attempt)) {
              if (attempt) { if (childAttempts.size >= 256) childAttempts.clear(); childAttempts.add(attempt); }
              sequence += 1;
              emit({kind: "assistant.conversation.operation-invalidated", sequence, at: event.at, operationId: conversationOperationId(parent), sessionId: parent.sessionId, cause: "execution_progress"});
            }
            return;
          }
        }
        const operationId = conversationOperationId(reference)
        if (event.kind === "wanex-app.conversation.operation-invalidated") {
          if (event.cause !== "execution_progress") activeAttemptByOperation.delete(operationId)
          let attention: import("./model.js").ConversationAttention | undefined;
          if (event.cause === "execution_settled" || event.cause === "execution_suspended") {
            // Read the exact durable operation; stream termination carries no outcome.
            const durable = await request.backend.commands.readConversationOperation(reference).catch(() => undefined);
            if (durable?.kind === "found") {
              const operation = durable.operation;
              const state = operation.state === "succeeded" ? "completed"
                : operation.state === "failed" ? "failed"
                : operation.state === "recovery_required" || operation.state === "interrupted" ? "review"
                : operation.state === "waiting" && (operation.approvals?.items.length ?? 0) > 0 ? "approval" : undefined;
              if (state) attention = { at: event.at, state, id: createHash("sha256").update(JSON.stringify([reference, state, state === "approval" ? operation.approvals?.items.map(item => [item.executionId, item.approvalRevision]) : state])).digest("hex") };
            }
          }
          const target = attention && request.readAttentionTarget ? await request.readAttentionTarget(reference.sessionId).catch(() => undefined) : { kind: "session" as const };
          if (!target || (target.kind === "group" && (attention?.state === "completed" || attention?.state === "failed"))) attention = undefined;
          sequence += 1
          emit({
            ...(attention && target?.kind === "group" ? { conversationId: target.conversationId } : {}),
            ...(attention === undefined ? {} : { attention }),
            kind: "assistant.conversation.operation-invalidated",
            sequence,
            at: event.at,
            operationId,
            sessionId: reference.sessionId,
            cause: event.cause,
            ...(event.reconnect === undefined ? {} : { reconnect: {
              ...event.reconnect, attemptId: conversationActivityId(reference, "attempt", event.reconnect.attemptId)
            } }),
            ...(event.completedInvocationId === undefined ? {} : {
              completedInvocationId: conversationActivityId(reference, "invocation", event.completedInvocationId)
            })
          })
          return
        }
        if (activeAttemptByOperation.get(operationId) !== event.attemptId) {
          const durable = await request.backend.commands.readConversationOperation(
            reference
          )
          if (
            durable.kind !== "found" ||
            durable.operation.activeAttemptId !== event.attemptId ||
            (durable.operation.state !== "running" &&
              durable.operation.state !== "cancel_requested")
          ) {
            return
          }
          activeAttemptByOperation.set(operationId, event.attemptId)
        }
        sequence += 1
        emit({
          kind: "assistant.conversation.assistant-part-delta",
          sequence,
          at: event.at,
          operationId,
          sessionId: reference.sessionId,
          attemptId: conversationActivityId(reference, "attempt", event.attemptId),
          invocationId: conversationActivityId(reference, "invocation", event.invocationId),
          partType: event.partType,
          ...(event.outputPhase === undefined ? {} : { outputPhase: event.outputPhase }),
          partId: event.partId,
          text: event.text,
          truncated: event.truncated
        })
      }).catch(() => {
        // Advisory presentation events cannot affect durable execution.
      })
    }
  )

  function emit(event: ConversationEvent): void {
    for (const listener of listeners) {
      try {
        listener(event)
      } catch {
        // One presentation listener cannot block another listener.
      }
    }
  }

  return {
    subscribeConversationEvents(
      listener: ConversationEventListener
    ): ConversationEventUnsubscribe {
      if (disposed) {
        return () => {}
      }
      listeners.add(listener)
      let subscribed = true
      return () => {
        if (!subscribed) {
          return
        }
        subscribed = false
        listeners.delete(listener)
      }
    },
    async dispose() {
      if (disposed) {
        return
      }
      disposed = true
      unsubscribe()
      await tail
      listeners.clear()
      activeAttemptByOperation.clear()
      parents.clear()
      childAttempts.clear()
    }
  }
}
