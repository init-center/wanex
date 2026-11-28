import { projectWanexAppConversationOperationError } from "./conversation-operation-error.js";
import { conversationTurnState } from "./conversation-termination.js";
import type {
  MessagePart,
  SessionRecord,
  SessionInputOriginKind,
  SessionInputRecord,
  SessionMessageRecord,
  SessionTurnRecord,
  ToolActivityRecord,
  RuntimeEvent,
} from "@wanex/protocol";
import { normalizeModelCapabilityRequirement } from "@wanex/runtime/provider";
import { WANEX_APP_CAPABILITY_REQUEST_TOOL_NAME } from "./capability-request-tool.js";
import type {
  WanexAppRecentSessionRow,
  WanexAppRecentSessionsReadModel,
  WanexAppSessionTranscriptPart,
  WanexAppSessionTranscriptReadModel,
  WanexAppSessionTranscriptRow,
  WanexAppSessionTranscriptCapabilityRequestPart,
  WanexAppSessionInputProvenanceReadModel,
  WanexAppSessionInputProvenanceRow,
} from "./types-read-model.js";

const provenanceLabels: Record<string, string> = {
  interactive: "Interactive",
  scheduler: "Scheduled",
  connector: "Channel",
  agent: "Agent",
  system: "System",
  objective: "Objective",
  plan: "Plan",
};

export function projectWanexAppSessionInputProvenance(
  input: SessionInputRecord,
): WanexAppSessionInputProvenanceRow {
  const origin = input.origin;
  const kind = origin?.kind ?? "interactive";
  return {
    inputId: input.id,
    sessionId: input.sessionId,
    kind,
    label: provenanceLabels[kind] ?? kind,
    ...(origin?.sourceRef === undefined ? {} : { sourceRef: origin.sourceRef }),
    ...(origin?.parentRef === undefined ? {} : { parentRef: origin.parentRef }),
    ...(input.intent === undefined ? {} : { intent: input.intent }),
    ...(input.runControlPolicy === undefined
      ? {}
      : { runControlPolicy: input.runControlPolicy }),
    ...(input.expectedTurnId === undefined
      ? {}
      : { expectedTurnId: input.expectedTurnId }),
    metadataKeys: Object.keys(origin?.metadata ?? {}).sort(),
  };
}

function hasOriginClientField(input: SessionInputRecord): boolean {
  if ("client" in input) return true;
  const origin = input.origin;
  if (origin === undefined) return false;
  if ("client" in origin) return true;
  return origin.metadata !== undefined && "client" in origin.metadata;
}

export function projectWanexAppSessionInputProvenanceReadModel(
  sessionId: string,
  inputs: readonly SessionInputRecord[],
): WanexAppSessionInputProvenanceReadModel {
  return {
    sessionId,
    rows: inputs.map(projectWanexAppSessionInputProvenance),
    hasClientField: inputs.some(hasOriginClientField),
  };
}

export function projectWanexAppRecentSessionsReadModel(
  sessions: readonly SessionRecord[],
  limit: number,
): WanexAppRecentSessionsReadModel {
  return {
    kind: "wanex-app.recent_sessions",
    limit,
    rows: sessions.map(projectWanexAppSessionRow),
  };
}

export function projectWanexAppSessionRow(
  session: SessionRecord,
): WanexAppRecentSessionRow {
  return {
    sessionId: session.id,
    ...(session.title === undefined ? {} : { title: session.title }),
    kind: session.kind,
    status: session.status,
    revision: session.revision,
    createdAt: session.createdAt,
    updatedAt: session.updatedAt,
    ...(session.archivedAt === undefined
      ? {}
      : { archivedAt: session.archivedAt }),
    ...(session.forkedFromSessionId === undefined
      ? {}
      : { forkedFromSessionId: session.forkedFromSessionId }),
  };
}

export function projectWanexAppSessionTranscriptReadModel(
  sessionId: string,
  records: {
    readonly inputs: readonly SessionInputRecord[];
    readonly messages: readonly SessionMessageRecord[];
    readonly turns?: readonly SessionTurnRecord[];
    readonly toolActivities?: readonly ToolActivityRecord[];
    readonly contextEvents?: readonly RuntimeEvent[];
  },
  page: WanexAppSessionTranscriptReadModel["page"] = {
    limit: records.messages.length,
    hasMore: false,
    liveInputsTruncated: false,
  },
): WanexAppSessionTranscriptReadModel {
  const toolNames = toolNamesByTurnAndCallId(records.messages);
  const materializedInputs = new Map<string, Set<string>>();
  for (const message of records.messages) {
    if (message.inputId === undefined || message.sessionId !== sessionId) continue;
    const roles = materializedInputs.get(message.inputId) ?? new Set<string>();
    roles.add(message.role);
    materializedInputs.set(message.inputId, roles);
  }
  const turns = new Map(
    (records.turns ?? []).map((turn) => [turn.id, turn] as const),
  );
  const inputs = new Map(records.inputs.filter(input => input.sessionId === sessionId).map(input => [input.id, input]));
  const toolActivities = new Map(
    (records.toolActivities ?? []).flatMap((record) =>
      record.sessionId !== sessionId
        ? []
        : [[
            toolActivityKey(record.sourceMessageId, record.toolCallId),
            record,
          ] as const],
    ),
  );
  return {
    sessionId,
    page,
    rows: [
      ...records.inputs
        .filter(
          (input) =>
            input.status !== "promoted" && input.status !== "completed" &&
            !materializedInputs.get(input.id)?.has(input.inputType),
        )
        .map(projectSessionInputTranscriptRow),
      ...records.messages.map((message) =>
        projectSessionMessageTranscriptRow(
          message,
          toolNames,
          turns,
          toolActivities,
        ),
      ),
    ].sort(compareTranscriptRows).map(row => {
      const origin = row.inputId === undefined ? undefined : inputs.get(row.inputId)?.origin;
      if (row.role === "user" && origin?.sourceRef === "assistant.continue" && typeof origin.metadata?.continuesTurnId === "string") {
        const { editSource: _edit, ...rest } = row;
        return { ...rest, text: "", parts: [] };
      }

      if (row.role === "user" && origin?.kind === "objective" && origin.sourceRef &&
          origin.metadata?.goalAttemptNumber === 1 && typeof origin.metadata.goalInitialText === "string") {
        const { editSource: _edit, ...rest } = row;
        return { ...rest, text: origin.metadata.goalInitialText,
          parts: [{ type: "text" as const, partId: "goal-question", visibility: "default" as const, text: origin.metadata.goalInitialText }] };
      }
      if (row.role === "user" && origin?.kind === "objective" && origin.sourceRef &&
          typeof origin.metadata?.goalAttemptNumber === "number" && origin.metadata.goalAttemptNumber > 1) {
        const { editSource: _edit, ...rest } = row;
        return { ...rest, text: "", parts: [], presentation: "goal_continuation" as const };
      }
      if (row.role !== "user" || origin?.kind !== "plan" || !origin.sourceRef ||
          origin.metadata?.conversationMode !== "default" || !Number.isSafeInteger(origin.metadata?.planRevision)) return row;
      const { editSource: _edit, ...rest } = row;
      // Keep canonical content for safe regeneration/capability continuation.
      // The Assistant presentation boundary replaces it with localized confirmation.
      return { ...rest, presentation: "plan_execution" as const };
    }).flatMap(row => [row, ...projectContextEvents(sessionId, row, records.contextEvents ?? [])]),
  };
}

function projectContextEvents(sessionId: string, row: WanexAppSessionTranscriptRow, events: readonly RuntimeEvent[]): readonly WanexAppSessionTranscriptRow[] {
  if (row.kind !== "message") return [];
  const epochs = new Set<string>();
  return events.flatMap(event => {
    if (event.type !== "context.compaction.applied" || event.scope.sessionId !== sessionId || event.scope.messageId !== row.recordId || !isRecord(event.payload) || !isRecord(event.payload.detail)) return [];
    const epochId = event.payload.detail.epochId;
    const occurredAt = event.payload.detail.activatedAt;
    if (typeof epochId !== "string" || epochs.has(epochId) || typeof occurredAt !== "number" || !Number.isSafeInteger(occurredAt) || occurredAt < 0 || !Number.isFinite(new Date(occurredAt).getTime())) return [];
    epochs.add(epochId);
    return [{
      id: `context:${epochId}`, kind: "message" as const, recordId: `context:${epochId}`, sessionId,
      role: "system" as const, status: "completed", createdAt: occurredAt, updatedAt: occurredAt,
      ...(row.process === undefined || event.scope.turnId !== row.turnId ? {} : {process: row.process}),
      text: "", parts: [{ partId: `context:${epochId}`, type: "context_compaction" as const, visibility: "default" as const, occurredAt }],
    }];
  });
}

function projectSessionInputTranscriptRow(
  input: SessionInputRecord,
): WanexAppSessionTranscriptRow {
  const parts = input.content.flatMap((part) =>
    projectTranscriptParts(part, undefined, undefined, undefined, "user"),
  );
  return {
    id: `input:${input.id}`,
    kind: "input",
    recordId: input.id,
    sessionId: input.sessionId,
    role: input.inputType,
    status: input.status,
    createdAt: input.createdAt,
    updatedAt: input.updatedAt,
    text: transcriptText(parts),
    parts,
    inputId: input.id,
  };
}

function projectSessionMessageTranscriptRow(
  message: SessionMessageRecord,
  toolNames: ReadonlyMap<string, string>,
  turns: ReadonlyMap<string, SessionTurnRecord>,
  toolActivities: ReadonlyMap<string, ToolActivityRecord>,
): WanexAppSessionTranscriptRow {
  const parts = message.content.flatMap((part) =>
    projectTranscriptParts(
      part,
      message.role === "tool"
        ? toolNames.get(toolCallKey(message.turnId, toolCallId(part)))
        : undefined,
      part.type === "tool_call"
        ? toolActivities.get(toolActivityKey(message.id, part.toolCallId))
        : undefined,
      message.role === "assistant" ? message.outputPhase : undefined,
      message.role,
    ),
  );
  const regeneratesTurnId =
    message.role === "user" && message.turnId !== undefined
      ? turns.get(message.turnId)?.regeneratesTurnId
      : undefined;
  const turn = message.turnId === undefined ? undefined : turns.get(message.turnId);
  const failure = turn !== undefined && conversationTurnState(turn) === "failed" ? projectWanexAppConversationOperationError(turn) : undefined;
  const modelId = turn?.executionBinding?.digest === message.executionBindingDigest
    ? turn?.executionBinding?.modelEndpoint.model.id : undefined;
  return {
    ...(message.role === "user" && turn !== undefined && turn.primaryInputId === message.inputId ? {
      editSource: { inputId: turn.primaryInputId, turnId: turn.id, jobId: turn.jobId, sourceMessageId: message.id }
    } : {}),
    id: `message:${message.id}`,
    kind: "message",
    recordId: message.id,
    sessionId: message.sessionId,
    role: message.role,
    status: message.status,
    ...(turn === undefined ? {} : { process: {
      key: turn.id, state: conversationTurnState(turn), createdAt: turn.createdAt,
      ...(modelId === undefined ? {} : { modelId }),
      ...(failure === undefined ? {} : { termination: failure.code, errorMessage: failure.message }),
      ...(turn.finishedAt === undefined ? {} : { finishedAt: turn.finishedAt }),
    } }),
    createdAt: message.role === "user" && turn !== undefined && turn.primaryInputId === message.inputId ? turn.createdAt : message.createdAt,
    updatedAt: message.updatedAt,
    text: transcriptText(parts),
    parts,
    sequence: message.sequence,
    turnId: message.turnId,
    ...(regeneratesTurnId === undefined ? {} : { regeneratesTurnId }),
    ...(message.inputId === undefined ? {} : { inputId: message.inputId }),
    ...(message.attemptId === undefined
      ? {}
      : { attemptId: message.attemptId }),
  };
}

function projectTranscriptPart(
  part: MessagePart,
  toolActivity: ToolActivityRecord | undefined,
  outputPhase?: SessionMessageRecord["outputPhase"],
): WanexAppSessionTranscriptPart {
  const visibility = part.visibility ?? "default";
  if (visibility === "internal" || visibility === "provider_replay_only") {
    return {
      partId: part.id,
      type: "hidden",
      sourceType: part.type,
      visibility,
      hidden: true,
    };
  }

  switch (part.type) {
    case "text":
      return {
        partId: part.id,
        type: "text",
        visibility,
        text: part.text,
        ...(part.outputPhase !== undefined ? {outputPhase:part.outputPhase} : outputPhase !== undefined ? {outputPhase} : {}),
      };
    case "reasoning":
      return {
        partId: part.id,
        type: "reasoning",
        visibility,
        ...(part.text === undefined ? {} : { text: part.text }),
        hidden: false,
      };
    case "tool_call":
      return {
        partId: part.id,
        type: "tool_call",
        visibility,
        toolCallId: part.toolCallId,
        toolName: part.toolName,
        ...(toolActivity === undefined
          ? {}
          : { executionState: toolActivity.state }),
        ...(toolActivity?.activity === undefined
          ? {}
          : { activity: toolActivity.activity }),
      };
    case "tool_result":
      return {
        partId: part.id,
        type: "tool_result",
        visibility,
        toolCallId: part.toolCallId,
        isError: part.isError,
      };
    case "resource":
      return {
        partId: part.id,
        type: "resource",
        visibility,
        resourceId: part.resourceId,
        sha256: part.sha256,
        sizeBytes: part.sizeBytes,
        kind: part.kind,
        ...(part.mediaType === undefined ? {} : { mediaType: part.mediaType }),
      };
  }
}

function projectTranscriptParts(
  part: MessagePart,
  toolName: string | undefined,
  toolActivity?: ToolActivityRecord,
  outputPhase?: SessionMessageRecord["outputPhase"],
  sourceRole?: "user" | "assistant" | "tool" | "system",
): readonly WanexAppSessionTranscriptPart[] {
  let projected = projectTranscriptPart(part, toolActivity, outputPhase);
  if (part.type === "resource" && projected.type === "resource") {
    projected = {
      ...projected,
      ...(sourceRole === "user" ? { origin: "user_attachment" as const }
        : sourceRole === "assistant" ? { origin: "model_output" as const }
          : sourceRole === "tool" ? { origin: "tool_output" as const }
            : {}),
    };
  }
  if (part.type !== "tool_result") return [projected];
  const capabilityRequest = projectCapabilityRequestPart(part, toolName);
  return [
    projected,
    ...part.content.flatMap((content, index) =>
      content.type !== "resource"
        ? []
        : [
            {
              partId: `${part.id}:resource:${index}`,
              type: "resource" as const,
              visibility: projected.visibility,
              ...deliveredResourceLabel(part, toolName, content),
              resourceId: content.resourceId,
              sha256: content.sha256,
              sizeBytes: content.sizeBytes,
              kind: content.kind,
              origin: "tool_output" as const,
              ...(toolName === undefined ? {} : { sourceToolName: toolName }),
              ...(content.mediaType === undefined
                ? {}
                : { mediaType: content.mediaType }),
            },
          ],
    ),
    ...(capabilityRequest === undefined ? [] : [capabilityRequest]),
  ];
}

function projectCapabilityRequestPart(
  part: Extract<MessagePart, { readonly type: "tool_result" }>,
  toolName: string | undefined,
): WanexAppSessionTranscriptCapabilityRequestPart | undefined {
  if (
    toolName !== WANEX_APP_CAPABILITY_REQUEST_TOOL_NAME ||
    part.isError ||
    part.content.length !== 1 ||
    part.content[0]?.type !== "json"
  ) {
    return undefined;
  }
  const value = part.content[0].value;
  if (!isRecord(value) || value.kind !== "capability.request") {
    return undefined;
  }
  const operation = routableOperation(value.operation);
  if (operation === undefined || !Array.isArray(value.requirements)) {
    return undefined;
  }
  const requirements = value.requirements.map(projectCapabilityRequirement);
  if (
    requirements.length === 0 ||
    requirements.length > 64 ||
    requirements.some((requirement) => requirement === undefined) ||
    requirements.some((item) => item?.requirement.operation !== operation)
  ) {
    return undefined;
  }
  const projected = requirements as NonNullable<
    (typeof requirements)[number]
  >[];
  return {
    partId: `${part.id}:capability-request`,
    type: "capability_request",
    visibility: part.visibility ?? "default",
    toolCallId: part.toolCallId,
    operation,
    requirements: projected,
    setupRequired: projected.some((item) => item.status !== "ready"),
  };
}

function projectCapabilityRequirement(
  value: unknown,
):
  | WanexAppSessionTranscriptCapabilityRequestPart["requirements"][number]
  | undefined {
  if (!isRecord(value)) return undefined;
  const status = capabilityReadinessStatus(value.status);
  if (
    status === undefined ||
    typeof value.reason !== "string" ||
    value.reason.length > 512 ||
    !isRecord(value.requirement)
  ) {
    return undefined;
  }
  try {
    return {
      requirement: normalizeModelCapabilityRequirement(
        value.requirement as never,
      ),
      status,
      reason: value.reason,
    };
  } catch {
    return undefined;
  }
}

function capabilityReadinessStatus(
  value: unknown,
):
  | WanexAppSessionTranscriptCapabilityRequestPart["requirements"][number]["status"]
  | undefined {
  return value === "ready" ||
    value === "unconfigured" ||
    value === "selection_required" ||
    value === "configured_endpoint_missing" ||
    value === "configured_endpoint_ineligible" ||
    value === "configured_endpoint_unavailable" ||
    value === "executor_unavailable"
    ? value
    : undefined;
}

function routableOperation(
  value: unknown,
): WanexAppSessionTranscriptCapabilityRequestPart["operation"] | undefined {
  return value === "image.generate" ||
    value === "video.generate" ||
    value === "audio.transcribe" ||
    value === "audio.synthesize"
    ? value
    : undefined;
}

function toolNamesByTurnAndCallId(
  messages: readonly SessionMessageRecord[],
): ReadonlyMap<string, string> {
  const result = new Map<string, string>();
  const ambiguous = new Set<string>();
  for (const message of messages) {
    for (const part of message.content) {
      if (part.type === "tool_call") {
        const key = toolCallKey(message.turnId, part.toolCallId);
        const existing = result.get(key);
        if (existing !== undefined && existing !== part.toolName) {
          ambiguous.add(key);
          result.delete(key);
        } else if (!ambiguous.has(key)) {
          result.set(key, part.toolName);
        }
      }
    }
  }
  return result;
}

function toolCallKey(turnId: string, toolCallId: string): string {
  return `${turnId}\u0000${toolCallId}`;
}

function toolActivityKey(sourceMessageId: string, toolCallId: string): string {
  return `${sourceMessageId}\u0000${toolCallId}`;
}

function toolCallId(part: MessagePart): string {
  return part.type === "tool_call" || part.type === "tool_result"
    ? part.toolCallId
    : "";
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function transcriptText(
  parts: readonly WanexAppSessionTranscriptPart[],
): string {
  return parts.map(transcriptPartText).filter(Boolean).join("\n");
}

function transcriptPartText(part: WanexAppSessionTranscriptPart): string {
  switch (part.type) {
    case "text":
      return part.text;
    case "reasoning":
      return part.hidden ? "" : (part.text ?? "");
    case "resource":
      return `[resource:${part.resourceId}]`;
    case "tool_call":
      return `[tool_call:${part.toolName}]`;
    case "tool_result":
      return part.isError ? "[tool_result:error]" : "[tool_result]";
    case "capability_request":
    case "context_compaction":
      return "";
    case "hidden":
      return "";
  }
}

function compareTranscriptRows(
  left: WanexAppSessionTranscriptRow,
  right: WanexAppSessionTranscriptRow,
): number {
  return (
    (left.sequence ?? Number.MAX_SAFE_INTEGER) -
      (right.sequence ?? Number.MAX_SAFE_INTEGER) ||
    left.createdAt - right.createdAt ||
    rowKindOrder(left.kind) - rowKindOrder(right.kind) ||
    left.recordId.localeCompare(right.recordId)
  );
}

function rowKindOrder(kind: WanexAppSessionTranscriptRow["kind"]): number {
  return kind === "input" ? 0 : 1;
}

function deliveredResourceLabel(result: Extract<MessagePart, { type: "tool_result" }>, toolName: string | undefined, resource: { readonly resourceId: string; readonly sha256: string }): { readonly label?: string } {
  if (result.isError) return {};
  if (toolName === "render_ui_card" || toolName === "create_html_artifact") {
    for (const content of result.content) {
      if (content.type !== "json" || !content.value || typeof content.value !== "object" || Array.isArray(content.value)) continue;
      const card = (content.value as { readonly card?: import("@wanex/protocol").JsonValue }).card;
      if (!card || typeof card !== "object" || Array.isArray(card)) continue;
      const item = card as { readonly [key: string]: import("@wanex/protocol").JsonValue };
      if (item.resourceId !== resource.resourceId || item.sha256 !== resource.sha256 || typeof item.title !== "string") continue;
      const label = item.title.replace(/[\p{Cc}\p{Cf}]/gu, " ").slice(0, 160).trim();
      if (label) return { label };
    }
    return {};
  }
  for (const content of result.content) {
    if (content.type !== "json" || !content.value || typeof content.value !== "object" || Array.isArray(content.value)) continue;
    const mcpApp = (content.value as { readonly mcpApp?: import("@wanex/protocol").JsonValue }).mcpApp;
    if (!mcpApp || typeof mcpApp !== "object" || Array.isArray(mcpApp)) continue;
    const item = mcpApp as { readonly [key: string]: import("@wanex/protocol").JsonValue };
    if (item.resourceId !== resource.resourceId || item.sha256 !== resource.sha256 || typeof item.title !== "string") continue;
    const label = item.title.replace(/[\p{Cc}\p{Cf}]/gu, " ").slice(0, 160).trim();
    if (label) return { label };
  }
  if (toolName !== "workspace_present_files") return {};
  for (const content of result.content) {
    if (content.type !== "json" || !content.value || typeof content.value !== "object" || Array.isArray(content.value)) continue;
    const files = (content.value as { readonly files?: import("@wanex/protocol").JsonValue }).files;
    if (!Array.isArray(files) || files.length > 8) continue;
    for (const file of files) {
      if (!file || typeof file !== "object" || Array.isArray(file)) continue;
      const item = file as { readonly [key: string]: import("@wanex/protocol").JsonValue };
      if (item.resourceId !== resource.resourceId || item.sha256 !== resource.sha256 || typeof item.name !== "string") continue;
      const label = item.name.replace(/[\p{Cc}\p{Cf}]/gu, " ").slice(0, 256).trim();
      if (label) return { label };
    }
  }
  return {};
}
