import type { BackendCommandPortRequest } from "@wanex/assistant/backend";
import type {
  ArchiveSessionRequest,
  ExecuteCommandRequest,
  ForkSessionRequest,
  HomeOptions,
  Layout,
  Mode,
  OpenWorkbenchRequest,
  PreviewCommandInvocationRequest,
  ReadExecutionReferenceRequest,
  ReadSessionTranscriptRequest,
  ReadUsageSummaryRequest,
  RenameSessionRequest,
  RendererPreferences,
  RestoreSessionRequest,
  SearchSessionsRequest,
  DeleteArchivedSessionRequest,
  UpdatePreferencesRequest,
} from "../../model.js";
import type { SurfaceCommandRequest, SurfaceError } from "../model.js";
import {
  normalizeSurfaceValidationError,
  optionalDensity,
  optionalBooleanField,
  optionalPalette,
  optionalPresentationPreferences,
  optionalLanguage,
  optionalNumberField,
  optionalPositiveIntegerField,
  optionalStringField,
  optionalTheme,
  parseRecord,
  parseRequiredPositiveIntegerField,
  parseRequiredStringField,
  parseSurfaceSessionStateRequest,
  parseString,
  SurfaceValidationError,
} from "./common.js";

export function parseSurfaceRequest(
  input: unknown,
):
  | { readonly ok: true; readonly request: SurfaceCommandRequest }
  | { readonly ok: false; readonly error: SurfaceError } {
  try {
    const record = parseRecord(input, "surface request");
    const command = parseString(record.command, "surface request.command");
    const requestIdValue = record.requestId;
    const requestId =
      requestIdValue === undefined
        ? undefined
        : parseString(requestIdValue, "surface request.requestId");
    if (requestId !== undefined && Buffer.byteLength(requestId, "utf8") > 256) {
      throw new SurfaceValidationError("surface request.requestId exceeds 256 bytes");
    }
    return {
      ok: true,
      request: {
        command,
        ...(record.input === undefined ? {} : { input: record.input }),
        ...(requestId === undefined ? {} : { requestId }),
      },
    };
  } catch (error) {
    return {
      ok: false,
      error: normalizeSurfaceValidationError(error),
    };
  }
}

export function parseSurfaceHomeOptions(input: unknown): HomeOptions | undefined {
  if (input === undefined) return undefined;
  const record = parseRecord(input, "readHome input");
  if (!("overview" in record)) return {};
  const overviewRecord = parseRecord(record.overview, "readHome input.overview");
  const overview: NonNullable<HomeOptions["overview"]> = {
    ...optionalNumberField(overviewRecord, "now", "readHome input.overview"),
    ...optionalPositiveIntegerField(
      overviewRecord,
      "recentSessionLimit",
      "readHome input.overview",
    ),
  };
  return { overview };
}

export function parseSurfaceLayout(input: unknown): Layout {
  const layout = parseRequiredStringField(input, "layout", "setLayout input");
  if (layout === "single" || layout === "split" || layout === "diagnostics") {
    return layout;
  }
  throw new SurfaceValidationError("setLayout input.layout is not supported");
}

export function parseSurfaceSessionSelector(input: unknown): {
  readonly sessionId: string;
} {
  return {
    sessionId: parseRequiredStringField(input, "sessionId", "selectSession input"),
  };
}

export function parseSurfaceSearchSessionsRequest(input: unknown): SearchSessionsRequest {
  const record = parseRecord(input, "searchSessions input");
  const query = parseString(record.query, "searchSessions input.query").trim();
  if ([...query].length > 200) {
    throw new SurfaceValidationError("searchSessions input.query must contain 1 to 200 characters");
  }
  const includeArchived = optionalBooleanField(record, "includeArchived");
  const archivedOnly = optionalBooleanField(record, "archivedOnly");
  const limit = optionalPositiveIntegerField(record, "limit", "searchSessions input");
  const roleRaw = record.role === undefined ? undefined : parseString(record.role, "searchSessions input.role").trim();
  if (roleRaw !== undefined && roleRaw !== "user" && roleRaw !== "assistant") {
    throw new SurfaceValidationError("searchSessions input.role must be 'user' or 'assistant'");
  }
  const sourceKindRaw =
    record.sourceKind === undefined
      ? undefined
      : parseString(record.sourceKind, "searchSessions input.sourceKind").trim();
  if (sourceKindRaw !== undefined && sourceKindRaw !== "desktop" && sourceKindRaw !== "channel") {
    throw new SurfaceValidationError("searchSessions input.sourceKind must be 'desktop' or 'channel'");
  }
  const sinceMs = optionalNumberField(record, "sinceMs", "searchSessions input");
  const untilMs = optionalNumberField(record, "untilMs", "searchSessions input");
  if (sinceMs.sinceMs !== undefined && !Number.isSafeInteger(sinceMs.sinceMs)) {
    throw new SurfaceValidationError("searchSessions input.sinceMs must be an integer");
  }
  if (untilMs.untilMs !== undefined && !Number.isSafeInteger(untilMs.untilMs)) {
    throw new SurfaceValidationError("searchSessions input.untilMs must be an integer");
  }
  if (
    sinceMs.sinceMs !== undefined &&
    untilMs.untilMs !== undefined &&
    sinceMs.sinceMs > untilMs.untilMs
  ) {
    throw new SurfaceValidationError("searchSessions input.sinceMs must not exceed untilMs");
  }
  const assistantIdRaw =
    record.assistantId === undefined
      ? undefined
      : parseString(record.assistantId, "searchSessions input.assistantId").trim();
  if (assistantIdRaw !== undefined && (assistantIdRaw.length === 0 || [...assistantIdRaw].length > 200)) {
    throw new SurfaceValidationError("searchSessions input.assistantId must contain 1 to 200 characters");
  }
  const channelIdRaw =
    record.channelId === undefined
      ? undefined
      : parseString(record.channelId, "searchSessions input.channelId").trim();
  if (channelIdRaw !== undefined && (channelIdRaw.length === 0 || [...channelIdRaw].length > 200)) {
    throw new SurfaceValidationError("searchSessions input.channelId must contain 1 to 200 characters");
  }
  const hasFilters =
    archivedOnly.archivedOnly === true ||
    roleRaw !== undefined ||
    sinceMs.sinceMs !== undefined ||
    untilMs.untilMs !== undefined ||
    assistantIdRaw !== undefined ||
    sourceKindRaw !== undefined ||
    channelIdRaw !== undefined;
  if (query.length === 0 && !hasFilters) {
    throw new SurfaceValidationError("searchSessions input.query must contain 1 to 200 characters");
  }
  return {
    query,
    ...(includeArchived.includeArchived === undefined ? {} : includeArchived),
    ...(archivedOnly.archivedOnly === undefined ? {} : archivedOnly),
    ...(limit.limit === undefined ? {} : { limit: Math.min(limit.limit, 50) }),
    ...(roleRaw === undefined ? {} : { role: roleRaw }),
    ...sinceMs,
    ...untilMs,
    ...(assistantIdRaw === undefined ? {} : { assistantId: assistantIdRaw }),
    ...(sourceKindRaw === undefined ? {} : { sourceKind: sourceKindRaw }),
    ...(channelIdRaw === undefined ? {} : { channelId: channelIdRaw }),
  };
}

export function parseSurfaceReadUsageSummaryRequest(input: unknown): ReadUsageSummaryRequest {
  if (input === undefined) return {};
  const record = parseRecord(input, "readUsageSummary input");
  const sinceMs = optionalNumberField(record, "sinceMs", "readUsageSummary input");
  const untilMs = optionalNumberField(record, "untilMs", "readUsageSummary input");
  if (sinceMs.sinceMs !== undefined && !Number.isSafeInteger(sinceMs.sinceMs)) {
    throw new SurfaceValidationError("readUsageSummary input.sinceMs must be an integer");
  }
  if (untilMs.untilMs !== undefined && !Number.isSafeInteger(untilMs.untilMs)) {
    throw new SurfaceValidationError("readUsageSummary input.untilMs must be an integer");
  }
  return { ...sinceMs, ...untilMs };
}

export function parseSurfaceRenameSessionRequest(input: unknown): RenameSessionRequest {
  const record = parseRecord(input, "renameSession input");
  return {
    sessionId: parseString(record.sessionId, "renameSession input.sessionId"),
    title: parseString(record.title, "renameSession input.title"),
    expectedRevision: parseRequiredPositiveIntegerField(
      record,
      "expectedRevision",
      "renameSession input",
    ),
  };
}

export function parseSurfaceArchiveSessionRequest(input: unknown): ArchiveSessionRequest {
  return parseSurfaceSessionStateRequest(input, "archiveSession");
}

export function parseSurfaceDeleteArchivedSessionRequest(input: unknown): DeleteArchivedSessionRequest {
  return parseSurfaceSessionStateRequest(input, "deleteArchivedSession");
}

export function parseSurfaceRestoreSessionRequest(input: unknown): RestoreSessionRequest {
  return parseSurfaceSessionStateRequest(input, "restoreSession");
}

export function parseSurfaceForkSessionRequest(input: unknown): ForkSessionRequest {
  const record = parseRecord(input, "forkSession input");
  const sessionId = parseString(record.sessionId, "forkSession input.sessionId");
  const cursor = optionalStringField(record, "cursor", "forkSession input");
  const title = optionalStringField(record, "title", "forkSession input");
  const idempotencyKey = optionalStringField(record, "idempotencyKey", "forkSession input");
  const inheritRaw = record.inheritWorkspaceFolders;
  let inheritWorkspaceFolders: ForkSessionRequest["inheritWorkspaceFolders"];
  if (inheritRaw !== undefined) {
    if (inheritRaw !== "none" && inheritRaw !== "read" && inheritRaw !== "same") {
      throw new SurfaceValidationError(
        "forkSession input.inheritWorkspaceFolders must be 'none', 'read', or 'same'",
      );
    }
    inheritWorkspaceFolders = inheritRaw;
  }
  return {
    sessionId,
    ...cursor,
    ...title,
    ...idempotencyKey,
    ...(inheritWorkspaceFolders === undefined ? {} : { inheritWorkspaceFolders }),
  };
}

export function parseSurfaceMode(input: unknown): Mode {
  const mode = parseRequiredStringField(input, "mode", "setMode input");
  if (mode === "chat" || mode === "workbench" || mode === "diagnostics") {
    return mode;
  }
  throw new SurfaceValidationError("setMode input.mode is not supported");
}

export function parseSurfacePreferencesPatch(input: unknown): UpdatePreferencesRequest {
  const record = parseRecord(input, "updatePreferences input");
  const preferences = parseRecord(record.preferences, "updatePreferences input.preferences");
  const patch: Partial<RendererPreferences> = {
    ...optionalTheme(preferences),
    ...optionalPalette(preferences),
    ...optionalPresentationPreferences(preferences),
    ...optionalDensity(preferences),
    ...optionalLanguage(preferences),
    ...(preferences.backgroundNotifications === undefined ? {} : { backgroundNotifications: notificationPreference(preferences.backgroundNotifications) }),
    ...(preferences.composerPredictions === undefined ? {} : { composerPredictions: predictionPreference(preferences.composerPredictions) }),
  };
  return { preferences: patch };
}

export function parseSurfaceModelEndpointSelector(input: unknown): {
  readonly endpointId: string;
  readonly reasoning?: { readonly optionId: string | null; readonly expectedDigest: string };
} {
  const record = parseRecord(input, "setActiveModelEndpoint input");
  if (Object.keys(record).some((key) => key !== "endpointId" && key !== "reasoning"))
    throw new Error("unexpected model selection field");
  let reasoning: { optionId: string | null; expectedDigest: string } | undefined;
  if (record.reasoning !== undefined) {
    const value = parseRecord(record.reasoning, "reasoning selection");
    if (
      Object.keys(value).length !== 2 ||
      Object.keys(value).some((key) => key !== "optionId" && key !== "expectedDigest") ||
      typeof value.expectedDigest !== "string" ||
      !/^[a-f0-9]{64}$/.test(value.expectedDigest) ||
      (value.optionId !== null &&
        (typeof value.optionId !== "string" || !/^[a-z][a-z0-9_-]{0,63}$/.test(value.optionId)))
    )
      throw new Error("invalid reasoning selection");
    reasoning = { optionId: value.optionId as string | null, expectedDigest: value.expectedDigest };
  }
  return {
    ...(reasoning === undefined ? {} : { reasoning }),
    endpointId: parseRequiredStringField(input, "endpointId", "setActiveModelEndpoint input"),
  };
}

export function parseSurfaceImageUnderstandingEndpoint(input: unknown): {
  readonly endpointId: string | null;
} {
  const record = parseRecord(input, "setImageUnderstandingEndpoint input");
  const keys = Object.keys(record);
  if (keys.length !== 1 || keys[0] !== "endpointId") {
    throw new Error("setImageUnderstandingEndpoint input must contain only endpointId");
  }
  if (record.endpointId === null) return { endpointId: null };
  return {
    endpointId: parseString(record.endpointId, "setImageUnderstandingEndpoint input.endpointId"),
  };
}

export function parseSurfaceAssistantCommandRequest(input: unknown): BackendCommandPortRequest {
  const record = parseRecord(input, "dispatchAssistantCommand input");
  const command = parseString(record.command, "dispatchAssistantCommand input.command");
  return {
    command,
    ...(record.input === undefined ? {} : { input: record.input }),
  };
}

export function parseSurfaceCommandInvocationPreviewRequest(
  input: unknown,
): PreviewCommandInvocationRequest {
  const record = parseRecord(input, "previewAssistantCommandInvocation input");
  return {
    commandId: parseString(record.commandId, "previewAssistantCommandInvocation input.commandId"),
    ...(record.input === undefined ? {} : { input: record.input }),
  };
}

export function parseSurfaceCommandExecutionRequest(input: unknown): ExecuteCommandRequest {
  const record = parseRecord(input, "executeAssistantCommand input");
  return {
    commandId: parseString(record.commandId, "executeAssistantCommand input.commandId"),
    ...(record.input === undefined ? {} : { input: record.input }),
  };
}

export function parseSurfaceExecutionReferenceRequest(
  input: unknown,
): ReadExecutionReferenceRequest {
  const record = parseRecord(input, "readExecutionReference input");
  return {
    kind: parseString(record.kind, "readExecutionReference input.kind"),
    id: parseString(record.id, "readExecutionReference input.id"),
  };
}

export function parseSurfaceJsonBody(input: unknown): string {
  if (typeof input === "string") return input;
  return parseRequiredStringField(input, "body", "dispatchAssistantCommandJson input");
}

export function parseSurfaceOpenWorkbenchRequest(input: unknown): OpenWorkbenchRequest | undefined {
  if (input === undefined) return undefined;
  const record = parseRecord(input, "openWorkbench input");
  return {
    ...optionalStringField(record, "sessionId", "openWorkbench input"),
  };
}

export function parseSurfaceReadSessionTranscriptRequest(
  input: unknown,
): ReadSessionTranscriptRequest | undefined {
  if (input === undefined) return undefined;
  const record = parseRecord(input, "readSessionTranscript input");
  if (record.includeSuperseded !== undefined && typeof record.includeSuperseded !== "boolean")
    throw new Error("includeSuperseded must be boolean");
  return {
    ...optionalBooleanField(record, "includePresentation"),
    ...(record.includeSuperseded === undefined
      ? {}
      : { includeSuperseded: record.includeSuperseded as boolean }),
    ...optionalStringField(record, "sessionId", "readSessionTranscript input"),
    ...optionalStringField(record, "cursor", "readSessionTranscript input"),
    ...optionalPositiveIntegerField(record, "limit", "readSessionTranscript input"),
  };
}

function predictionPreference(value: unknown): boolean {
  if (typeof value !== "boolean") throw new SurfaceValidationError("composerPredictions must be a boolean");
  return value;
}

function notificationPreference(value: unknown): boolean {
  if (typeof value !== "boolean") throw new SurfaceValidationError("backgroundNotifications must be a boolean");
  return value;
}
