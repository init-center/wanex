import { parseAssistantId } from "../assistants.js";
import { isCalendarWeekTrigger } from "./calendar-week.js";
import type {
  CreateScheduleDefinitionRequest,
  ListScheduleDefinitionsRequest,
  ListScheduleRunsRequest,
  ReadScheduleDefinitionRequest,
  RemoveScheduleDefinitionRequest,
  ReplaceScheduleDefinitionRequest,
  RunScheduleNowRequest,
  ScheduleAvailability,
  ScheduleCommands,
  ScheduleDefinition,
  ScheduleDefinitionInput,
  ScheduleDefinitionSpec,
  ScheduleDefinitionSummary,
  ScheduleEvents,
  ScheduleExecutionState,
  ScheduleInvalidatedEvent,
  ScheduleMisfirePolicy,
  ScheduleModelPolicy,
  ScheduleMutationOperation,
  ScheduleMutationRejectedResult,
  ScheduleRunRecord,
  ScheduleSessionPolicy,
  ScheduleSkipReason,
  ScheduleStatus,
  ScheduleStatusState,
  ScheduleTrigger,
  SetScheduleEnabledRequest,
  SkipScheduleNextRequest,
} from "./model.js";
import type { SchedulePort } from "./port.js";

const DEFAULT_PAGE_LIMIT = 50;
const MAX_PAGE_LIMIT = 100;
const DEFAULT_RUNS_LIMIT = 20;
const MAX_RUNS_LIMIT = 64;
const MAX_ID_BYTES = 256;
const MAX_CURSOR_BYTES = 1_024;
const MAX_TITLE_LENGTH = 200;
const MAX_ERROR_MESSAGE_LENGTH = 240;
const MAX_OUTPUT_PREVIEW_LENGTH = 240;
const MAX_PROMPT_BYTES = 64 * 1_024;
const MAX_CRON_EXPRESSION_LENGTH = 256;
const MAX_TIME_ZONE_LENGTH = 128;
const MIN_INTERVAL_MS = 1_000;

export interface ScheduleService {
  readonly commands: ScheduleCommands;
  readonly events: ScheduleEvents;
  dispose(): void;
}

export function createScheduleService(options: {
  readonly port?: SchedulePort;
}): ScheduleService {
  const listeners = new Set<Parameters<ScheduleEvents["subscribeScheduleEvents"]>[0]>();
  let sequence = 0;
  let disposed = false;
  const unsubscribe = options.port?.subscribeInvalidations((event) => {
    if (disposed) return;
    const projected: ScheduleInvalidatedEvent = {
      kind: "assistant.schedule.invalidated",
      sequence: ++sequence,
      at: nonNegativeSafeInteger(event.at, "schedule invalidation time"),
      revision: positiveRevision(event.revision),
    };
    for (const listener of listeners) {
      try {
        listener(projected);
      } catch {
        // Presentation listeners cannot affect durable schedule state.
      }
    }
  });

  return {
    commands: {
      readAvailability() {
        return availability(options.port);
      },
      async listDefinitions(request = {}) {
        if (options.port === undefined) {
          return {
            kind: "assistant.schedule-list",
            availability: unavailableSchedule(),
            schedules: [],
          };
        }
        const normalized = normalizeListRequest(request);
        const page = await options.port.listDefinitions(normalized);
        const definitions = await Promise.all(
          page.definitions.map(async (definition) => ({
            definition,
            status: requireStatus(
              options.port!.readStatusForDefinition !== undefined
                ? await options.port!.readStatusForDefinition(definition)
                : await options.port!.readStatus(definition.scheduleId),
              definition.scheduleId,
            ),
          })),
        );
        const nextCursor = optionalBoundedString(
          page.nextCursor,
          "schedule cursor",
          MAX_CURSOR_BYTES,
        );
        return {
          kind: "assistant.schedule-list",
          availability: readySchedule(options.port),
          schedules: definitions.map(({ definition, status }) =>
            projectSummary(definition, status),
          ),
          ...(nextCursor === undefined ? {} : { nextCursor }),
        };
      },
      async readDefinition(request: ReadScheduleDefinitionRequest) {
        if (options.port === undefined) {
          return {
            kind: "assistant.schedule.unavailable",
            availability: unavailableSchedule(),
          };
        }
        const scheduleId = requiredId(request.scheduleId, "scheduleId");
        const definition = await options.port.readDefinition(scheduleId);
        if (definition === null) {
          return { kind: "assistant.schedule.missing", scheduleId };
        }
        return {
          kind: "assistant.schedule.found",
          definition,
          status: requireStatus(
            options.port.readStatusForDefinition !== undefined
              ? await options.port.readStatusForDefinition(definition)
              : await options.port.readStatus(scheduleId),
            scheduleId,
            definition.revision,
          ),
        };
      },
      async listRuns(request: ListScheduleRunsRequest) {
        if (options.port?.listRuns === undefined) {
          return {
            kind: "assistant.schedule.unavailable",
            availability: unavailableSchedule(),
          };
        }
        const scheduleId = requiredId(request.scheduleId, "scheduleId");
        const limit = normalizeRunsLimit(request.limit);
        const runs = await options.port.listRuns({ scheduleId, limit });
        if (runs === null) {
          return { kind: "assistant.schedule.missing", scheduleId };
        }
        return {
          kind: "assistant.schedule.runs",
          scheduleId,
          runs: runs.map(projectRunRecord),
        };
      },
      async runNow(request: RunScheduleNowRequest) {
        if (options.port?.runNow === undefined) {
          return {
            kind: "assistant.schedule.rejected",
            operation: "run_now",
            reason: "not_configured",
            message: "Manual schedule runs are not configured.",
          };
        }
        return await options.port.runNow({
          scheduleId: requiredId(request.scheduleId, "scheduleId"),
          idempotencyKey: boundedRequiredString(
            request.idempotencyKey,
            "idempotencyKey",
            MAX_ID_BYTES,
          ),
        });
      },
      async skipNext(request: SkipScheduleNextRequest) {
        if (options.port?.skipNext === undefined) {
          return {
            kind: "assistant.schedule.rejected",
            operation: "skip_next",
            reason: "not_configured",
            message: "Skipping scheduled runs is not configured.",
          };
        }
        return await options.port.skipNext({
          scheduleId: requiredId(request.scheduleId, "scheduleId"),
          expectedRevision: positiveRevision(request.expectedRevision),
          occurrenceAt: nonNegativeSafeInteger(request.occurrenceAt, "occurrenceAt"),
        });
      },
      async createDefinition(request: CreateScheduleDefinitionRequest) {
        if (options.port === undefined) return notConfigured("create");
        return await options.port.createDefinition({
          definition: normalizeDefinition(request.definition, true),
          idempotencyKey: boundedRequiredString(
            request.idempotencyKey,
            "idempotencyKey",
            MAX_ID_BYTES,
          ),
        });
      },
      async replaceDefinition(request: ReplaceScheduleDefinitionRequest) {
        if (options.port === undefined) return notConfigured("replace");
        return await options.port.replaceDefinition({
          scheduleId: requiredId(request.scheduleId, "scheduleId"),
          expectedRevision: positiveRevision(request.expectedRevision),
          definition: normalizeDefinition(request.definition, undefined),
        });
      },
      async setEnabled(request: SetScheduleEnabledRequest) {
        if (options.port === undefined) return notConfigured("set_enabled");
        if (typeof request.enabled !== "boolean") {
          throw new Error("enabled must be a boolean");
        }
        return await options.port.setEnabled({
          scheduleId: requiredId(request.scheduleId, "scheduleId"),
          expectedRevision: positiveRevision(request.expectedRevision),
          enabled: request.enabled,
        });
      },
      async removeDefinition(request: RemoveScheduleDefinitionRequest) {
        if (options.port === undefined) return notConfigured("remove");
        return await options.port.removeDefinition({
          scheduleId: requiredId(request.scheduleId, "scheduleId"),
          expectedRevision: positiveRevision(request.expectedRevision),
        });
      },
    },
    events: {
      subscribeScheduleEvents(listener) {
        if (disposed) return () => undefined;
        listeners.add(listener);
        let subscribed = true;
        return () => {
          if (!subscribed) return;
          subscribed = false;
          listeners.delete(listener);
        };
      },
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      unsubscribe?.();
      listeners.clear();
    },
  };
}

export function readySchedule(port?: SchedulePort): ScheduleAvailability {
  return {
    kind: "assistant.schedule-availability",
    state: "ready",
    reason: "configured",
    capabilities: capabilities(true, port),
  };
}

export function unavailableSchedule(): ScheduleAvailability & {
  readonly state: "unavailable";
} {
  return {
    kind: "assistant.schedule-availability",
    state: "unavailable",
    reason: "not_configured",
    capabilities: capabilities(false),
  };
}

function availability(port: SchedulePort | undefined): ScheduleAvailability {
  return port !== undefined ? readySchedule(port) : unavailableSchedule();
}

function capabilities(enabled: boolean, port?: SchedulePort) {
  return {
    canList: enabled,
    canCreate: enabled,
    canEdit: enabled,
    canSetEnabled: enabled,
    canRemove: enabled,
    canRunNow: enabled && (port === undefined || port.runNow !== undefined),
    canListRuns: enabled && (port === undefined || port.listRuns !== undefined),
    canSkipNext: enabled && (port === undefined || port.skipNext !== undefined),
  } as const;
}

function notConfigured(
  operation: ScheduleMutationOperation,
): ScheduleMutationRejectedResult {
  return {
    kind: "assistant.schedule.rejected",
    operation,
    reason: "not_configured",
    message: "Schedules are not configured.",
  };
}

function normalizeListRequest(request: ListScheduleDefinitionsRequest): {
  readonly cursor?: string;
  readonly limit: number;
} {
  const limit = request.limit ?? DEFAULT_PAGE_LIMIT;
  if (!Number.isSafeInteger(limit) || limit < 1) {
    throw new Error("schedule list limit must be a positive safe integer");
  }
  const cursor = optionalBoundedString(
    request.cursor,
    "schedule cursor",
    MAX_CURSOR_BYTES,
  );
  return {
    limit: Math.min(limit, MAX_PAGE_LIMIT),
    ...(cursor === undefined ? {} : { cursor }),
  };
}

function normalizeDefinition(
  input: ScheduleDefinitionInput,
  defaultEnabled: boolean | undefined,
): ScheduleDefinitionSpec {
  const title = optionalBoundedText(input.title, "schedule title", MAX_TITLE_LENGTH);
  const enabled = input.enabled ?? defaultEnabled;
  if (typeof enabled !== "boolean") {
    throw new Error("schedule enabled must be an explicit boolean");
  }
  const endsAt = optionalNonNegativeSafeInteger(input.endsAt, "schedule endsAt");
  const assistantId = input.assistantId === undefined ? undefined : parseAssistantId(input.assistantId);
  return {
    ...(title === undefined ? {} : { title }),
    prompt: boundedRequiredString(
      input.prompt,
      "schedule prompt",
      MAX_PROMPT_BYTES,
    ),
    enabled,
    trigger: normalizeTrigger(input.trigger),
    ...(endsAt === undefined ? {} : { endsAt }),
    sessionPolicy: normalizeSessionPolicy(input.sessionPolicy),
    modelPolicy: normalizeModelPolicy(input.modelPolicy),
    ...(assistantId === undefined ? {} : { assistantId }),
    overlapPolicy: "skip_if_running",
    misfirePolicy: normalizeMisfirePolicy(input.misfirePolicy),
  };
}

function normalizeTrigger(trigger: ScheduleTrigger): ScheduleTrigger {
  if (isCalendarWeekTrigger(trigger)) return { ...trigger, weekDays: [...trigger.weekDays] };
  if (trigger.kind === "once") {
    return {
      kind: "once",
      at: nonNegativeSafeInteger(trigger.at, "schedule once time"),
    };
  }
  if (trigger.kind === "interval") {
    const intervalMs = positiveSafeInteger(
      trigger.intervalMs,
      "schedule intervalMs",
    );
    if (intervalMs < MIN_INTERVAL_MS) {
      throw new Error(`schedule intervalMs must be at least ${MIN_INTERVAL_MS}`);
    }
    return {
      kind: "interval",
      anchorAt: nonNegativeSafeInteger(
        trigger.anchorAt,
        "schedule interval anchorAt",
      ),
      intervalMs,
    };
  }
  if (trigger.kind === "cron") {
    return {
      kind: "cron",
      expression: boundedRequiredText(
        trigger.expression,
        "schedule cron expression",
        MAX_CRON_EXPRESSION_LENGTH,
      ),
      timeZone: boundedRequiredText(
        trigger.timeZone,
        "schedule timeZone",
        MAX_TIME_ZONE_LENGTH,
      ),
    };
  }
  throw new Error(`unsupported schedule trigger: ${String((trigger as { kind?: unknown }).kind)}`);
}

function normalizeSessionPolicy(
  policy: ScheduleSessionPolicy | undefined,
): ScheduleSessionPolicy {
  if (policy === undefined || policy.kind === "isolated") {
    return { kind: "isolated" };
  }
  if (policy.kind === "new_each_run") {
    return { kind: "new_each_run" };
  }
  if (policy.kind === "reuse") {
    return {
      kind: "reuse",
      sessionId: requiredId(policy.sessionId, "sessionId"),
    };
  }
  throw new Error(`unsupported schedule session policy: ${String((policy as { kind?: unknown }).kind)}`);
}

function normalizeModelPolicy(
  policy: ScheduleModelPolicy | undefined,
): ScheduleModelPolicy {
  if (policy === undefined || policy.kind === "active") {
    return { kind: "active" };
  }
  if (policy.kind === "pinned") {
    return {
      kind: "pinned",
      endpointId: requiredId(policy.endpointId, "endpointId"),
    };
  }
  throw new Error(`unsupported schedule model policy: ${String((policy as { kind?: unknown }).kind)}`);
}

function normalizeMisfirePolicy(
  policy: ScheduleMisfirePolicy | undefined,
): ScheduleMisfirePolicy {
  if (policy === undefined || policy === "fire_once") return "fire_once";
  if (policy === "skip") return "skip";
  throw new Error(`unsupported schedule misfire policy: ${String(policy)}`);
}

function projectSummary(
  definition: ScheduleDefinition,
  status: ScheduleStatus,
): ScheduleDefinitionSummary {
  const endsAt = optionalNonNegativeSafeInteger(definition.endsAt, "schedule endsAt");
  const assistantId =
    definition.assistantId === undefined
      ? undefined
      : parseAssistantId(definition.assistantId);
  return {
    kind: "assistant.schedule-summary",
    scheduleId: definition.scheduleId,
    ...(definition.title === undefined ? {} : { title: definition.title }),
    enabled: definition.enabled,
    trigger: definition.trigger,
    ...(endsAt === undefined ? {} : { endsAt }),
    ...(assistantId === undefined ? {} : { assistantId }),
    revision: positiveRevision(definition.revision),
    updatedAt: nonNegativeSafeInteger(definition.updatedAt, "schedule updatedAt"),
    status: projectStatus(status, definition.scheduleId, definition.revision),
  };
}

function requireStatus(
  status: ScheduleStatus | null,
  scheduleId: string,
  expectedRevision?: number,
): ScheduleStatus {
  if (status === null) {
    throw new Error(`Schedule status is missing for ${scheduleId}`);
  }
  return projectStatus(status, scheduleId, expectedRevision);
}

function projectStatus(
  status: ScheduleStatus,
  expectedScheduleId: string,
  expectedRevision?: number,
): ScheduleStatus {
  const scheduleId = requiredId(status.scheduleId, "schedule status scheduleId");
  if (scheduleId !== expectedScheduleId) {
    throw new Error("Schedule status scheduleId does not match definition");
  }
  const definitionRevision = positiveRevision(status.definitionRevision);
  if (
    expectedRevision !== undefined &&
    definitionRevision !== positiveRevision(expectedRevision)
  ) {
    throw new Error("Schedule status revision does not match definition");
  }
  const state = statusState(status.state);
  const nextAt = optionalNonNegativeSafeInteger(status.nextAt, "schedule nextAt");
  const retryAt = optionalNonNegativeSafeInteger(
    status.retryAt,
    "schedule retryAt",
  );
  const lastOutcome = status.lastOutcome === undefined
    ? undefined
    : projectLastOutcome(status.lastOutcome);
  if (state === "retrying") {
    if (retryAt === undefined || nextAt !== undefined) {
      throw new Error("retrying Schedule status requires retryAt only");
    }
  } else if (retryAt !== undefined) {
    throw new Error("only retrying Schedule status may include retryAt");
  }
  if (state === "scheduled" && nextAt === undefined) {
    throw new Error("scheduled Schedule status requires nextAt");
  }
  if (
    (state === "running" || state === "completed" || state === "disabled") &&
    nextAt !== undefined
  ) {
    throw new Error(`${state} Schedule status cannot include nextAt`);
  }
  return {
    kind: "assistant.schedule-status",
    scheduleId,
    definitionRevision,
    state,
    ...(nextAt === undefined ? {} : { nextAt }),
    ...(retryAt === undefined ? {} : { retryAt }),
    ...(lastOutcome === undefined ? {} : { lastOutcome }),
  };
}

function projectLastOutcome(
  outcome: NonNullable<ScheduleStatus["lastOutcome"]>,
): NonNullable<ScheduleStatus["lastOutcome"]> {
  const kind = outcome.kind;
  if (kind !== "submitted" && kind !== "skipped") {
    throw new Error("Schedule last outcome kind is invalid");
  }
  const occurrenceAt = nonNegativeSafeInteger(
    outcome.occurrenceAt,
    "schedule last occurrence time",
  );
  const settledAt = nonNegativeSafeInteger(
    outcome.settledAt,
    "schedule last settled time",
  );
  const reason = outcome.reason;
  if (kind === "submitted" && reason !== undefined) {
    throw new Error("submitted Schedule outcome cannot have a skip reason");
  }
  const sessionId = optionalBoundedString(outcome.sessionId, "schedule outcome sessionId", MAX_ID_BYTES);
  const turnId = optionalBoundedString(outcome.turnId, "schedule outcome turnId", MAX_ID_BYTES);
  const executionState = outcome.executionState === undefined ? undefined : parseExecutionState(outcome.executionState);
  const finishedAt = optionalNonNegativeSafeInteger(outcome.finishedAt, "schedule outcome finishedAt");
  const errorMessage = optionalBoundedText(outcome.errorMessage, "schedule outcome errorMessage", MAX_ERROR_MESSAGE_LENGTH);
  return {
    kind,
    occurrenceAt,
    settledAt,
    ...(reason === undefined ? {} : { reason: skipReason(reason) }),
    ...(sessionId === undefined ? {} : { sessionId }),
    ...(turnId === undefined ? {} : { turnId }),
    ...(executionState === undefined ? {} : { executionState }),
    ...(finishedAt === undefined ? {} : { finishedAt }),
    ...(errorMessage === undefined ? {} : { errorMessage }),
  };
}

function projectRunRecord(run: ScheduleRunRecord): ScheduleRunRecord {
  const occurrenceAt = nonNegativeSafeInteger(run.occurrenceAt, "schedule run occurrenceAt");
  const definitionRevision = positiveRevision(run.definitionRevision);
  if (run.triggerKind !== "scheduled" && run.triggerKind !== "manual") {
    throw new Error("Schedule run triggerKind is invalid");
  }
  if (run.state !== "pending" && run.state !== "submitted" && run.state !== "skipped") {
    throw new Error("Schedule run state is invalid");
  }
  const settledAt = optionalNonNegativeSafeInteger(run.settledAt, "schedule run settledAt");
  const reason = run.reason === undefined ? undefined : skipReason(run.reason);
  const sessionId = optionalBoundedString(run.sessionId, "schedule run sessionId", MAX_ID_BYTES);
  const turnId = optionalBoundedString(run.turnId, "schedule run turnId", MAX_ID_BYTES);
  const executionState = run.executionState === undefined ? undefined : parseExecutionState(run.executionState);
  const finishedAt = optionalNonNegativeSafeInteger(run.finishedAt, "schedule run finishedAt");
  const errorMessage = optionalBoundedText(run.errorMessage, "schedule run errorMessage", MAX_ERROR_MESSAGE_LENGTH);
  const outputPreview = optionalBoundedText(run.outputPreview, "schedule run outputPreview", MAX_OUTPUT_PREVIEW_LENGTH);
  return {
    occurrenceAt,
    definitionRevision,
    triggerKind: run.triggerKind,
    state: run.state,
    ...(settledAt === undefined ? {} : { settledAt }),
    ...(reason === undefined ? {} : { reason }),
    ...(sessionId === undefined ? {} : { sessionId }),
    ...(turnId === undefined ? {} : { turnId }),
    ...(executionState === undefined ? {} : { executionState }),
    ...(finishedAt === undefined ? {} : { finishedAt }),
    ...(errorMessage === undefined ? {} : { errorMessage }),
    ...(outputPreview === undefined ? {} : { outputPreview }),
  };
}

function normalizeRunsLimit(limit: number | undefined): number {
  const value = limit ?? DEFAULT_RUNS_LIMIT;
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new Error("schedule runs limit must be a positive safe integer");
  }
  return Math.min(value, MAX_RUNS_LIMIT);
}

function parseExecutionState(value: ScheduleExecutionState): ScheduleExecutionState {
  if (
    value === "queued" ||
    value === "running" ||
    value === "waiting" ||
    value === "cancel_requested" ||
    value === "succeeded" ||
    value === "failed" ||
    value === "cancelled" ||
    value === "interrupted" ||
    value === "recovery_required"
  ) {
    return value;
  }
  throw new Error("Schedule execution state is invalid");
}

function statusState(value: ScheduleStatusState): ScheduleStatusState {
  if (
    value === "disabled" ||
    value === "scheduled" ||
    value === "running" ||
    value === "retrying" ||
    value === "completed"
  ) {
    return value;
  }
  throw new Error("Schedule status state is invalid");
}

function skipReason(value: ScheduleSkipReason): ScheduleSkipReason {
  if (
    value === "misfire" ||
    value === "previous_job_active" ||
    value === "superseded" ||
    value === "manual_skip"
  ) {
    return value;
  }
  throw new Error("Schedule skip reason is invalid");
}

function requiredId(value: string, field: string): string {
  return boundedRequiredString(value, field, MAX_ID_BYTES);
}

function boundedRequiredString(value: string, field: string, maxBytes: number): string {
  if (typeof value !== "string") throw new Error(`${field} must be a string`);
  const normalized = value.trim();
  if (normalized.length === 0) throw new Error(`${field} must not be empty`);
  if (new TextEncoder().encode(normalized).byteLength > maxBytes) {
    throw new Error(`${field} must be at most ${maxBytes} bytes`);
  }
  return normalized;
}

function optionalBoundedString(
  value: string | undefined,
  field: string,
  maxBytes: number,
): string | undefined {
  return value === undefined
    ? undefined
    : boundedRequiredString(value, field, maxBytes);
}

function optionalBoundedText(
  value: string | undefined,
  field: string,
  maxLength: number,
): string | undefined {
  if (value === undefined) return undefined;
  return boundedRequiredText(value, field, maxLength);
}

function boundedRequiredText(value: string, field: string, maxLength: number): string {
  if (typeof value !== "string") throw new Error(`${field} must be a string`);
  const normalized = value.trim();
  if (normalized.length === 0) throw new Error(`${field} must not be empty`);
  if (normalized.length > maxLength) {
    throw new Error(`${field} must contain at most ${maxLength} characters`);
  }
  return normalized;
}

function positiveRevision(value: number): number {
  return positiveSafeInteger(value, "schedule revision");
}

function positiveSafeInteger(value: number, field: string): number {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new Error(`${field} must be a positive safe integer`);
  }
  return value;
}

function nonNegativeSafeInteger(value: number, field: string): number {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error(`${field} must be a non-negative safe integer`);
  }
  return value;
}

function optionalNonNegativeSafeInteger(
  value: number | undefined,
  field: string,
): number | undefined {
  return value === undefined ? undefined : nonNegativeSafeInteger(value, field);
}
