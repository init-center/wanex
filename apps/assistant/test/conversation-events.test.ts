import { describe, expect, it, vi } from "vite-plus/test"
import type { BackendShell } from "../src/backend/index.js"
import { createConversationEventHub } from "../src/conversation/events.js"
import { conversationActivityId } from "../src/conversation/projection.js"

type ConversationEventBackend = {
  readonly events: BackendShell["events"]
  readonly commands: Pick<
    BackendShell["commands"],
    "readConversationOperation"
  >
}

describe("assistant conversation event filtering", () => {
  it.each([
    ["succeeded", "completed"], ["failed", "failed"], ["recovery_required", "review"], ["interrupted", "review"], ["cancelled", undefined], ["running", undefined], ["waiting", "approval"]
  ] as const)("publishes attention only from the exact durable %s state", async (state, expected) => {
    let emit!: Parameters<ConversationEventBackend["events"]["subscribeConversationEvents"]>[0];
    const reference = { sessionId: "s", inputId: "i", turnId: "t", jobId: "j" };
    const read = vi.fn(async () => ({ kind: "found", reference, operation: { ...reference, state, createdAt: 1, updatedAt: 2, transcript: { rows: [], totalRows: 0, truncated: false }, ...(state === "waiting" ? { approvals: { items: [{ executionId: "e", approvalRevision: 1 }] } } : {}) } }));
    const backend = { events: { subscribeConversationEvents(listener: typeof emit) { emit = listener; return () => {}; } }, commands: { readConversationOperation: read } } as unknown as ConversationEventBackend;
    const hub = createConversationEventHub({ backend }); const listener = vi.fn(); hub.subscribeConversationEvents(listener);
    emit({ kind: "wanex-app.conversation.operation-invalidated", reference, cause: state === "waiting" ? "execution_suspended" : "execution_settled", at: 100, sequence: 1 });
    await settleEventQueue();
    expect(listener.mock.calls[0]?.[0]?.attention?.state).toBe(expected);
    expect(read).toHaveBeenCalledWith(reference); await hub.dispose();
  });
  it("emits durable active foreground and background attempts and isolates presentation listeners", async () => {
    const reference = {
      sessionId: "ses_assistant_event_filter",
      inputId: "inp_assistant_event_filter",
      turnId: "turn_assistant_event_filter",
      jobId: "job_assistant_event_filter"
    }
    let sourceListener: Parameters<
      ConversationEventBackend["events"]["subscribeConversationEvents"]
    >[0] | undefined
    let unsubscribed = false
    let durableReadCount = 0
    const backend: ConversationEventBackend = {
      events: {
        subscribeConversationEvents(listener) {
          sourceListener = listener
          return () => {
            unsubscribed = true
            sourceListener = undefined
          }
        },
        subscribeGoalEvents() {
          return () => {}
        }
      },
      commands: {
        async readConversationOperation(request) {
          durableReadCount += 1
          const pending = request.inputId === "inp_assistant_event_pending"
          return {
            kind: "found",
            reference: request,
            operation: {
              ...request,
              state: "running",
              activeAttemptId: pending
                ? "attempt_pending"
                : "attempt_current",
              createdAt: 1,
              updatedAt: 2,
              transcript: {
                rows: [],
                totalRows: 0,
                truncated: false
              }
            }
          }
        }
      }
    }
    const hub = createConversationEventHub({ backend })
    const observed: Array<
      Parameters<Parameters<typeof hub.subscribeConversationEvents>[0]>[0]
    > = []
    hub.subscribeConversationEvents(() => {
      throw new Error("presentation listener failure")
    })
    hub.subscribeConversationEvents((event) => {
      observed.push(event)
    })

    sourceListener?.({
      kind: "wanex-app.conversation.assistant-part-delta",
      invocationId: "invocation_test", partType: "text",
      sequence: 1,
      at: 10,
      reference,
      attemptId: "attempt_stale",
      partId: "text_0",
      text: "stale",
      truncated: false
    })
    await settleEventQueue()
    expect(observed).toEqual([])

    sourceListener?.({
      kind: "wanex-app.conversation.assistant-part-delta",
      invocationId: "invocation_test", partType: "text",
      sequence: 2,
      at: 11,
      reference,
      attemptId: "attempt_current",
      partId: "text_0",
      text: "matching",
      truncated: false
    })
    await settleEventQueue()
    expect(observed).toEqual([
      expect.objectContaining({
        kind: "assistant.conversation.assistant-part-delta",
        sequence: 1,
        sessionId: reference.sessionId,
        partId: "text_0",
        attemptId: conversationActivityId(reference, "attempt", "attempt_current"),
        invocationId: conversationActivityId(reference, "invocation", "invocation_test"),
        text: "matching"
      })
    ])

    sourceListener?.({
      kind: "wanex-app.conversation.assistant-part-delta",
      invocationId: "invocation_test", partType: "text",
      sequence: 3,
      at: 12,
      reference,
      attemptId: "attempt_current",
      partId: "text_0",
      text: " cached",
      truncated: false
    })
    await settleEventQueue()
    expect(observed
      .filter((event) =>
        event.kind === "assistant.conversation.assistant-part-delta"
      )
      .map((event) => event.text)).toEqual([
      "matching",
      " cached"
    ])
    expect(durableReadCount).toBe(2)

    sourceListener?.({
      kind: "wanex-app.conversation.operation-invalidated", sequence: 4, at: 12,
      reference, cause: "execution_progress", completedInvocationId: "invocation_test"
    })
    await settleEventQueue()
    expect(observed.pop()).toMatchObject({
      kind: "assistant.conversation.operation-invalidated",
      completedInvocationId: conversationActivityId(reference, "invocation", "invocation_test")
    })
    expect(JSON.stringify(observed)).not.toContain("attempt_current")
    expect(JSON.stringify(observed)).not.toContain("invocation_test")

    sourceListener?.({
      kind: "wanex-app.conversation.operation-invalidated",
      sequence: 5,
      at: 13,
      reference,
      cause: "execution_settled"
    })
    await settleEventQueue()
    expect(observed[2]).toEqual({
      kind: "assistant.conversation.operation-invalidated",
      sequence: 4,
      at: 13,
      operationId: expect.stringMatching(/^assistant_conversation_operation_/),
      sessionId: reference.sessionId,
      cause: "execution_settled"
    })

    const pendingReference = {
      ...reference,
      inputId: "inp_assistant_event_pending",
      turnId: "turn_assistant_event_pending",
      jobId: "job_assistant_event_pending"
    }
    sourceListener?.({
      kind: "wanex-app.conversation.assistant-part-delta",
      invocationId: "invocation_test", partType: "text",
      sequence: 6,
      at: 14,
      reference: pendingReference,
      attemptId: "attempt_pending",
      partId: "text_0",
      text: "pending operation",
      truncated: false
    })
    await settleEventQueue()
    expect(observed[3]).toMatchObject({
      kind: "assistant.conversation.assistant-part-delta",
      sequence: 5,
      sessionId: reference.sessionId,
      text: "pending operation"
    })

    sourceListener?.({
      kind: "wanex-app.conversation.assistant-part-delta",
      invocationId: "invocation_test", partType: "text",
      sequence: 7,
      at: 15,
      reference,
      attemptId: "attempt_current",
      partId: "text_0",
      text: "replaced operation",
      truncated: false
    })
    await settleEventQueue()
    expect(observed[4]).toMatchObject({
      kind: "assistant.conversation.assistant-part-delta",
      sequence: 6,
      sessionId: reference.sessionId,
      text: "replaced operation"
    })
    expect(durableReadCount).toBe(5)

    await hub.dispose()
    await hub.dispose()
    expect(unsubscribed).toBe(true)
  })
})

async function settleEventQueue(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0))
}

it("projects child lifecycle into parent invalidation without publishing child text or attention", async () => {
  let source!: Parameters<ConversationEventBackend["events"]["subscribeConversationEvents"]>[0];
  const child={sessionId:"child",turnId:"ct",inputId:"ci",jobId:"cj"};
  const parent={sessionId:"parent",turnId:"pt",inputId:"pi",jobId:"pj"};
  const backend={events:{subscribeConversationEvents(listener:typeof source){source=listener;return ()=>{};}},commands:{readConversationOperation:vi.fn()}} as unknown as ConversationEventBackend;
  const tasks={read:vi.fn(async()=>[]),parent:vi.fn(async()=>parent)};
  const hub=createConversationEventHub({backend,tasks});const listener=vi.fn();hub.subscribeConversationEvents(listener);
  for (let i=0;i<3;i++) source({kind:"wanex-app.conversation.assistant-part-delta",sequence:i,at:1,reference:child,attemptId:"a",invocationId:"v",partType:"text",partId:"part",text:"private-child-stream",truncated:false});
  source({kind:"wanex-app.conversation.operation-invalidated",sequence:4,at:2,reference:child,cause:"execution_settled"});
  await settleEventQueue();
  expect(listener).toHaveBeenCalledTimes(2);
  for (const [event] of listener.mock.calls) expect(event).toMatchObject({kind:"assistant.conversation.operation-invalidated",sessionId:"parent",cause:"execution_progress"});
  expect(JSON.stringify(listener.mock.calls)).not.toContain("private-child-stream");
  expect(JSON.stringify(listener.mock.calls)).not.toContain("attention");expect(tasks.parent).toHaveBeenCalledTimes(1);
  await hub.dispose();
});
