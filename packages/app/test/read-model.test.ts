import { statisticsBinding } from "./statistics-fixture.js";
import { describe, expect, it } from "vite-plus/test";
import type {
  SessionInputRecord,
  SessionMessageRecord,
  SessionTurnRecord,
  ToolActivityRecord,
} from "@wanex/protocol";
import { jsonToolResultContent, toolResultPart } from "@wanex/runtime/tools";
import { projectWanexAppSessionTranscriptReadModel } from "../src/internal-index.js";

const capabilityEvidence = {
  kind: "capability.request",
  operation: "image.generate",
  requirements: [
    {
      requirement: {
        operation: "image.generate",
        inputModalities: ["text"],
        outputModalities: ["image"],
        features: [],
      },
      status: "unconfigured",
      reason: "no model endpoint satisfies image.generate",
      candidateModelEndpointIds: [],
      candidateModelEndpointIdsTruncated: false,
    },
  ],
} as const;

describe("Wanex App transcript projection", () => {
  it("uses input provenance for Plan confirmations without changing ordinary user text", () => {
    const input: SessionInputRecord = {
      id: "plan-input", sessionId: "session", principalId: "user", inputType: "user", idempotencyKey: "plan",
      status: "completed", createdAt: 1, updatedAt: 2,
      origin: { kind: "plan", sourceRef: "proposal", metadata: { conversationMode: "default", planRevision: 2 } },
      content: [{ id: "protocol", type: "text", text: "Execute approved plan: internal instructions" }],
    };
    const user = { ...message({ id: "confirmation", sequence: 1, turnId: "execution", role: "user", content: input.content }), inputId: input.id };
    const turn = { id: user.turnId, primaryInputId: input.id, jobId: "job", createdAt: 1, state: "succeeded" } as SessionTurnRecord;
    const project = (source: SessionInputRecord) => projectWanexAppSessionTranscriptReadModel("session", { inputs: [source], messages: [user], turns: [turn] }).rows[0]!;
    const confirmation = project(input);
    expect(confirmation).toMatchObject({ presentation: "plan_execution", text: "Execute approved plan: internal instructions", parts: [{ type: "text", text: "Execute approved plan: internal instructions" }] });
    expect(confirmation).not.toHaveProperty("editSource");
    for (const source of [
      { ...input, origin: { kind: "interactive" as const } },
      { ...input, origin: { kind: "plan" as const, sourceRef: "proposal", metadata: { conversationMode: "plan", planRevision: 2 } } },
      { ...input, sessionId: "other" },
    ]) {
      expect(project(source)).not.toHaveProperty("presentation");
      expect(project(source).text).toBe("Execute approved plan: internal instructions");
      expect(project(source)).toHaveProperty("editSource");
    }
    const pending = projectWanexAppSessionTranscriptReadModel("session", { inputs: [{ ...input, status: "admitted" }], messages: [] });
    expect(pending.rows[0]).toMatchObject({ presentation: "plan_execution", text: "Execute approved plan: internal instructions" });
  });

  it("projects objective continuation without exposing its internal task instructions", () => {
    const input: SessionInputRecord = {
      id: "goal-input", sessionId: "session", principalId: "user", inputType: "user", idempotencyKey: "goal",
      status: "completed", createdAt: 1, updatedAt: 2,
      origin: { kind: "objective", sourceRef: "goal", metadata: { goalAttemptNumber: 2 } },
      content: [{ id: "protocol", type: "text", text: "WANEX_GOAL_ATTEMPT_V1 private instructions" }],
    };
    const user = { ...message({ id: "continuation", sequence: 1, turnId: "execution", role: "user", content: input.content }), inputId: input.id };
    const projected = projectWanexAppSessionTranscriptReadModel("session", { inputs: [input], messages: [user] }).rows[0]!;
    expect(projected).toMatchObject({ presentation: "goal_continuation", text: "", parts: [] });
    expect(projected).not.toHaveProperty("editSource");
    expect(JSON.stringify(projected)).not.toContain("WANEX_GOAL_ATTEMPT_V1");
    const initial = { ...input, origin: { ...input.origin!, metadata: { goalAttemptNumber: 1, goalInitialText: "Write my document" } } };
    expect(projectWanexAppSessionTranscriptReadModel("session", { inputs: [initial], messages: [user] }).rows[0]?.text).toBe("Write my document");
  });

  it("places only applied compactions at exact source boundaries, deduplicates epochs and omits private evidence", () => {
    const source = message({id:"source",sequence:1,turnId:"turn",role:"assistant",content:[{id:"text",type:"text",text:"Working"}]});
    const makeEvent = (id:string, type="context.compaction.applied", sessionId="session", messageId="source") => ({id,protocolVersion:1 as const,type,scope:{sessionId,messageId},payload:{detail:{epochId:"epoch-private",activatedAt:1234,summary:"SECRET",modelEndpoint:"PRIVATE"}},occurredAt:9000});
    const events = [makeEvent("planned","context.compaction.planned"),makeEvent("applied"),makeEvent("repeated"),makeEvent("foreign","context.compaction.applied","other"),makeEvent("wrong-boundary","context.compaction.applied","session","other-message")];
    const project = () => projectWanexAppSessionTranscriptReadModel("session",{inputs:[],messages:[source],contextEvents:events});
    const rows = project().rows;
    expect(rows.map(row=>row.id)).toEqual(["message:source","context:epoch-private"]);
    expect(rows[1]).toMatchObject({role:"system",createdAt:1234,updatedAt:1234,parts:[{type:"context_compaction",occurredAt:1234}]});
    expect(JSON.stringify(rows)).not.toMatch(/SECRET|PRIVATE|modelEndpoint/);
    expect(project()).toEqual(project());
    expect(projectWanexAppSessionTranscriptReadModel("session",{inputs:[],messages:[],contextEvents:events}).rows).toEqual([]);
  });
  it("keeps background compaction outside settled reply timing and attributes inline work only by explicit turn scope",()=>{
    const source = message({id:"source",sequence:1,turnId:"turn",role:"assistant",content:[]});
    const turn = {id:"turn",state:"succeeded",createdAt:1,finishedAt:10} as SessionTurnRecord;
    const event = {id:"event",protocolVersion:1 as const,type:"context.compaction.applied",scope:{sessionId:"session",messageId:"source"},payload:{detail:{epochId:"epoch",activatedAt:20}},occurredAt:30};
    const project = (scope:typeof event.scope & {turnId?:string}) => projectWanexAppSessionTranscriptReadModel("session",{inputs:[],messages:[source],turns:[turn],contextEvents:[{...event,scope}]}).rows[1]!;
    expect(project(event.scope).process).toBeUndefined();
    expect(project({...event.scope,turnId:"other-turn"}).process).toBeUndefined();
    expect(project({...event.scope,turnId:"turn"}).process).toEqual({key:"turn",state:"succeeded",createdAt:1,finishedAt:10});
    expect(project(event.scope).createdAt).toBe(20);
  });
  it("projects durable phases but preserves explicit per-part answers and unknown output", () => {
    const source = message({id:"classified",sequence:1,turnId:"turn",role:"assistant",content:[
      {type:"text",id:"comment",text:"Working"},
      {type:"text",id:"partial",text:"Known answer",outputPhase:"partial_answer"},
      {type:"reasoning",id:"hidden",text:"private",visibility:"internal"},
    ]});
    const rows = projectWanexAppSessionTranscriptReadModel("session", {inputs:[],messages:[
      {...source,outputPhase:"commentary"}, {...source,id:"unknown",sequence:2},
    ]}).rows;
    expect(rows[0]?.parts).toMatchObject([{outputPhase:"commentary"},{outputPhase:"partial_answer"},{hidden:true}]);
    expect(rows[1]?.parts[0]).not.toHaveProperty("outputPhase");
    expect(rows[0]?.text).not.toContain("private");
  });
  it("preserves admission time across delayed publication and projects durable completion", () => {
    const turn = {
      id: "turn-a", primaryInputId: "input-a", state: "succeeded",
      createdAt: 1_000, updatedAt: 24_000, finishedAt: 24_000,
    } as SessionTurnRecord;
    const user = {
      ...message({ id: "user-a", sequence: 1, turnId: turn.id, role: "user",
        content: [{ id: "text", type: "text", text: "hello" }] }),
      inputId: turn.primaryInputId, createdAt: 12_000,
    };
    const reply = {
      ...message({ id: "assistant-a", sequence: 3, turnId: turn.id, role: "assistant",
        content: [{ id: "reply", type: "text", text: "answer" }] }),
      createdAt: 23_000,
    };
    const transcript = projectWanexAppSessionTranscriptReadModel("session", {
      inputs: [], turns: [turn], messages: [user, {
        ...user, id: "guidance", sequence: 2, inputId: "input-b", createdAt: 15_000,
      }, reply, { ...reply, id: "unbound", sequence: 4, turnId: "other-turn", createdAt: 30_000 }],
    });
    expect(transcript.rows.map(row => row.createdAt)).toEqual([1_000, 15_000, 23_000, 30_000]);
    expect(transcript.rows[0]?.process).toEqual({
      key: "turn-a", state: "succeeded", createdAt: 1_000, finishedAt: 24_000,
    });
    expect(transcript.rows[2]?.process).toEqual(transcript.rows[0]?.process);
    expect(transcript.rows[3]?.process).toBeUndefined();
  });

  it.each(["failed", "cancelled", "admitted"] as const)("shows a materialized %s input only once by identity", (status) => {
    const input: SessionInputRecord = {
      id: "input-a", sessionId: "session", principalId: "user",
      idempotencyKey: "submit-a", inputType: "user", status,
      content: [{ id: "input-text", type: "text", text: "hello" }],
      createdAt: 1, updatedAt: 3,
    };
    const transcript = projectWanexAppSessionTranscriptReadModel("session", {
      inputs: [input, { ...input, id: "input-b", idempotencyKey: "submit-b" }],
      messages: [{
        ...message({ id: "user-a", sequence: 1, turnId: "turn-a", role: "user",
          content: input.content }),
        inputId: input.id,
      }],
    });
    expect(transcript.rows.map(row => [row.kind, row.inputId, row.text])).toEqual([
      ["message", "input-a", "hello"], ["input", "input-b", "hello"],
    ]);
  });

  it("does not hide an input merely because an assistant message references it", () => {
    const input: SessionInputRecord = {
      id: "input-a", sessionId: "session", principalId: "user",
      idempotencyKey: "submit-a", inputType: "user", status: "failed",
      content: [{ id: "input-text", type: "text", text: "hello" }],
      createdAt: 1, updatedAt: 3,
    };
    const transcript = projectWanexAppSessionTranscriptReadModel("session", {
      inputs: [input],
      messages: [{ ...message({ id: "assistant-a", sequence: 1, turnId: "turn-a",
        role: "assistant", content: [{ id: "reply", type: "text", text: "partial" }] }),
        inputId: input.id }],
    });
    expect(transcript.rows.some(row => row.kind === "input" && row.inputId === input.id)).toBe(true);
  });

  it("projects only a validated bounded capability interaction", () => {
    const transcript = projectWanexAppSessionTranscriptReadModel("session", {
      inputs: [],
      messages: [
        message({
          id: "assistant-call",
          sequence: 1,
          turnId: "turn-a",
          role: "assistant",
          content: [
            {
              id: "capability-call",
              type: "tool_call",
              toolCallId: "call-1",
              toolName: "capability_request",
              input: { operation: "image.generate" },
            },
          ],
        }),
        message({
          id: "tool-result",
          sequence: 2,
          turnId: "turn-a",
          role: "tool",
          content: [
            toolResultPart(
              "call-1",
              jsonToolResultContent(capabilityEvidence),
              false,
            ),
          ],
        }),
      ],
    });

    expect(transcript.rows[1]?.parts).toEqual([
      expect.objectContaining({
        type: "tool_result",
        toolCallId: "call-1",
        isError: false,
      }),
      {
        partId: expect.stringMatching(/:capability-request$/),
        type: "capability_request",
        visibility: "default",
        toolCallId: "call-1",
        operation: "image.generate",
        requirements: [
          {
            requirement: {
              operation: "image.generate",
              inputModalities: ["text"],
              outputModalities: ["image"],
              features: [],
            },
            status: "unconfigured",
            reason: "no model endpoint satisfies image.generate",
          },
        ],
        setupRequired: true,
      },
    ]);
    const serialized = JSON.stringify(transcript);
    expect(serialized).not.toContain("candidateModelEndpointIds");
    expect(serialized).not.toContain("secretRef");
  });

  it("fails closed for a cross-turn call ID match and malformed evidence", () => {
    const malformed = {
      ...capabilityEvidence,
      requirements: [
        {
          ...capabilityEvidence.requirements[0],
          status: "unknown",
        },
      ],
    };
    const transcript = projectWanexAppSessionTranscriptReadModel("session", {
      inputs: [],
      messages: [
        message({
          id: "assistant-call",
          sequence: 1,
          turnId: "turn-a",
          role: "assistant",
          content: [
            {
              id: "capability-call",
              type: "tool_call",
              toolCallId: "call-reused",
              toolName: "capability_request",
              input: { operation: "image.generate" },
            },
          ],
        }),
        message({
          id: "cross-turn-result",
          sequence: 2,
          turnId: "turn-b",
          role: "tool",
          content: [
            toolResultPart(
              "call-reused",
              jsonToolResultContent(capabilityEvidence),
              false,
            ),
          ],
        }),
        message({
          id: "malformed-result",
          sequence: 3,
          turnId: "turn-a",
          role: "tool",
          content: [
            toolResultPart(
              "call-reused",
              jsonToolResultContent(malformed as never),
              false,
            ),
          ],
        }),
      ],
    });

    expect(
      transcript.rows
        .flatMap((row) => row.parts)
        .filter((part) => part.type === "capability_request"),
    ).toEqual([]);
  });

  it("projects the existing regeneration relation on the repeated user row", () => {
    const transcript = projectWanexAppSessionTranscriptReadModel("session", {
      inputs: [],
      messages: [
        message({
          id: "regenerated-user",
          sequence: 3,
          turnId: "turn-new",
          role: "user",
          content: [{ id: "text", type: "text", text: "same request" }],
        }),
      ],
      turns: [
        {
          id: "turn-new",
          regeneratesTurnId: "turn-source",
        } as SessionTurnRecord,
      ],
    });

    expect(transcript.rows[0]).toMatchObject({
      role: "user",
      turnId: "turn-new",
      regeneratesTurnId: "turn-source",
    });
  });

  it("joins only safe Tool activity evidence to its exact source call", () => {
    const transcript = projectWanexAppSessionTranscriptReadModel("session", {
      inputs: [],
      messages: [
        message({
          id: "assistant-call",
          sequence: 1,
          turnId: "turn-a",
          role: "assistant",
          content: [{
            id: "tool-call",
            type: "tool_call",
            toolCallId: "call-1",
            toolName: "workspace_read",
            input: { path: "/private/raw-input" },
          }],
        }),
        message({
          id: "other-assistant-call",
          sequence: 2,
          turnId: "turn-a",
          role: "assistant",
          content: [{
            id: "other-tool-call",
            type: "tool_call",
            toolCallId: "call-1",
            toolName: "workspace_read",
            input: { path: "/private/other-input" },
          }],
        }),
      ],
      toolActivities: [{
        sessionId: "session",
        turnId: "turn-a",
        sourceMessageId: "assistant-call",
        toolCallId: "call-1",
        toolName: "workspace_read",
        state: "succeeded",
        activity: {
          call: {
            summary: "Read project file",
            details: [{ label: "Path", value: "src/main.ts" }],
          },
          result: { summary: "File read" },
        },
        updatedAt: 3,
      }],
    });

    expect(transcript.rows[0]?.parts[0]).toMatchObject({
      type: "tool_call",
      executionState: "succeeded",
      activity: {
        call: { summary: "Read project file" },
        result: { summary: "File read" },
      },
    });
    expect(transcript.rows[1]?.parts[0]).not.toHaveProperty("executionState");
    expect(transcript.rows[1]?.parts[0]).not.toHaveProperty("activity");
    const serialized = JSON.stringify(transcript);
    expect(serialized).not.toContain("raw-input");
    expect(serialized).not.toContain("executionId");
    expect(serialized).not.toContain("permission");
  });

  it("retains exact Tool execution state without presentation evidence", () => {
    const transcript = projectWanexAppSessionTranscriptReadModel("session", {
      inputs: [],
      messages: [message({
        id: "assistant-call",
        sequence: 1,
        turnId: "turn-a",
        role: "assistant",
        content: [{
          id: "tool-call",
          type: "tool_call",
          toolCallId: "call-1",
          toolName: "third_party_tool",
          input: { secret: "not projected" },
        }],
      })],
      toolActivities: [{
        sessionId: "session",
        turnId: "turn-a",
        sourceMessageId: "assistant-call",
        toolCallId: "call-1",
        toolName: "third_party_tool",
        state: "recovery_required",
        updatedAt: 3,
      }],
    });

    expect(transcript.rows[0]?.parts[0]).toEqual(expect.objectContaining({
      type: "tool_call",
      toolName: "third_party_tool",
      executionState: "recovery_required",
    }));
    expect(transcript.rows[0]?.parts[0]).not.toHaveProperty("activity");
    expect(JSON.stringify(transcript)).not.toContain("not projected");
  });

  it("projects bounded failure presentation without lower raw error data", () => {
    const unsafeRecord: ToolActivityRecord & {
      readonly error: { readonly message: string };
    } = {
      sessionId: "session",
      turnId: "turn-a",
      sourceMessageId: "assistant-call",
      toolCallId: "call-1",
      toolName: "workspace_read",
      state: "failed",
      activity: {
        call: { summary: "Read workspace file" },
        result: {
          summary: "Workspace file read failed",
          details: [{ label: "Path", value: "src/main.ts" }],
        },
      },
      error: { message: "private absolute path and remote response" },
      updatedAt: 3,
    };
    const transcript = projectWanexAppSessionTranscriptReadModel("session", {
      inputs: [],
      messages: [message({
        id: "assistant-call",
        sequence: 1,
        turnId: "turn-a",
        role: "assistant",
        content: [{
          id: "tool-call",
          type: "tool_call",
          toolCallId: "call-1",
          toolName: "workspace_read",
          input: { secret: "private input" },
        }],
      })],
      toolActivities: [unsafeRecord],
    });

    expect(transcript.rows[0]?.parts[0]).toMatchObject({
      type: "tool_call",
      executionState: "failed",
      activity: {
        result: {
          summary: "Workspace file read failed",
          details: [{ label: "Path", value: "src/main.ts" }],
        },
      },
    });
    const serialized = JSON.stringify(transcript);
    expect(serialized).not.toContain("private absolute path");
    expect(serialized).not.toContain("private input");
    expect(serialized).not.toContain('"error"');
  });
});

function message(options: {
  readonly id: string;
  readonly sequence: number;
  readonly turnId: string;
  readonly role: SessionMessageRecord["role"];
  readonly content: SessionMessageRecord["content"];
}): SessionMessageRecord {
  return {
    ...options,
    sessionId: "session",
    status: "completed",
    executionBindingDigest: "binding",
    createdAt: options.sequence,
    updatedAt: options.sequence,
  };
}


it("projects each response model from its frozen turn binding, without exposing connection data", () => {
  const binding = statisticsBinding();
  const turn = (id: string, modelId: string): SessionTurnRecord => ({
    id, sessionId: "session", primaryInputId: `input-${id}`, jobId: `job-${id}`, state: "succeeded",
    createdAt: 1, updatedAt: 2, finishedAt: 2, maxSteps: 20,
    executionBinding: { ...binding, modelEndpoint: { ...binding.modelEndpoint, model: { ...binding.modelEndpoint.model, id: modelId } } },
  });
  const rows = projectWanexAppSessionTranscriptReadModel("session", { inputs: [],
    messages: ["old", "new", "unknown", "mismatched"].map((id, i) => ({ ...message({ id, sequence: i + 1, turnId: id === "mismatched" ? "new" : id, role: "assistant", content: [{ id, type: "text", text: id }] }), executionBindingDigest: id === "mismatched" ? "different-binding" : binding.digest })),
    turns: [turn("old", "actual-old-model"), turn("new", "actual-new-model")],
  }).rows;
  expect(rows.map(row => row.process?.modelId)).toEqual(["actual-old-model", "actual-new-model", undefined, undefined]);
  for (const row of rows) expect(JSON.stringify(row.process) ?? "").not.toMatch(/endpointDigest|connection|credential|executionBinding/);
});

it("retains unknown terminal reasons in history without serializing the raw error object", () => {
  const source = message({ id: "failed-answer", sequence: 1, turnId: "failed-turn", role: "assistant", content: [{ id: "partial", type: "text", text: "Partial" }] });
  const turn = { id: "failed-turn", state: "failed", createdAt: 1, finishedAt: 2, error: { name: "Error", message: "provider invocation checkpoint digest is invalid", stack: "private-stack" } } as unknown as SessionTurnRecord;
  const rows = projectWanexAppSessionTranscriptReadModel("session", { inputs: [], messages: [source], turns: [turn] }).rows;
  expect(rows[0]?.process).toMatchObject({ state: "failed", termination: "conversation_operation_failed", errorMessage: "provider invocation checkpoint digest is invalid" });
  expect(JSON.stringify(rows)).not.toContain("private-stack");
});
