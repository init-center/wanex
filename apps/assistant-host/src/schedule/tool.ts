import { createHash } from "node:crypto";
import type {
  ScheduleCommands,
  ScheduleDefinitionInput,
  ScheduleMisfirePolicy,
  ScheduleModelPolicy,
  ScheduleReplacementInput,
  ScheduleSessionPolicy,
  ScheduleTrigger,
} from "@wanex/assistant/schedule";
import type { JsonValue } from "@wanex/protocol";
import { createToolRuntimeBinding, type ToolApprovalPresentation, type ToolDefinition } from "@wanex/runtime/tools";
import type { CoreStore } from "@wanex/storage";
import { readStoredAssistant } from "../assistants/store.js";

export const LIST_SCHEDULES_TOOL = "list_schedules";
export const MANAGE_SCHEDULE_TOOL = "manage_schedule";
export const LIST_SCHEDULES_IMPLEMENTATION = "wanex.assistant.schedule.list";
export const MANAGE_SCHEDULE_IMPLEMENTATION = "wanex.assistant.schedule.manage";

const TRIGGER_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["kind"],
  properties: {
    kind: { type: "string", enum: ["once", "interval", "cron", "calendarWeek"] },
    at: { type: "integer", minimum: 0, description: "Epoch milliseconds for kind='once'." },
    anchorAt: { type: "integer", minimum: 0, description: "Epoch milliseconds anchor for kind='interval'." },
    intervalMs: { type: "integer", minimum: 1000, description: "Repeat interval in milliseconds for kind='interval'." },
    expression: { type: "string", minLength: 1, maxLength: 256, description: "5-field cron expression for kind='cron'." },
    timeZone: { type: "string", minLength: 1, maxLength: 128, description: "IANA time zone for 'cron' or 'calendarWeek'." },
    everyWeeks: { type: "integer", minimum: 1, maximum: 520 },
    startDate: { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" },
    weekDays: { type: "array", minItems: 1, maxItems: 7, items: { type: "integer", minimum: 0, maximum: 6 } },
    time: { type: "string", pattern: "^([01]\\d|2[0-3]):[0-5]\\d$" },
  },
} as const;

const SESSION_POLICY_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["kind"],
  properties: {
    kind: { type: "string", enum: ["isolated", "new_each_run", "reuse"] },
    sessionId: { type: "string", minLength: 1, maxLength: 256 },
  },
} as const;

const MODEL_POLICY_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["kind"],
  properties: {
    kind: { type: "string", enum: ["active", "pinned"] },
    endpointId: { type: "string", minLength: 1, maxLength: 256 },
  },
} as const;

export function createListSchedulesTool(options: {
  readonly getSchedules: () => ScheduleCommands | undefined;
}): ToolDefinition {
  return {
    name: LIST_SCHEDULES_TOOL,
    description:
      "Inspect existing scheduled tasks, read a schedule's full definition and current revision, or inspect recent execution runs. Always inspect before updating or deleting a schedule so you pass the exact expectedRevision.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["operation"],
      properties: {
        operation: { type: "string", enum: ["list", "read", "runs"] },
        scheduleId: { type: "string", minLength: 1, maxLength: 256 },
        cursor: { type: "string", minLength: 1, maxLength: 1024 },
        limit: { type: "integer", minimum: 1, maximum: 100 },
      },
    },
    risk: "read_only",
    idempotent: true,
    concurrency: "parallel_safe",
    resultMode: "immediate",
    runtimeBinding: createToolRuntimeBinding({
      implementationId: LIST_SCHEDULES_IMPLEMENTATION,
      implementationRevision: "1",
      configuration: {},
    }),
    async invoke(invocation) {
      const schedules = options.getSchedules();
      if (schedules === undefined) {
        return toolError(invocation.toolCallId, "Schedules are not available on this host.");
      }
      const input = invocation.input as unknown as {
        readonly operation: "list" | "read" | "runs";
        readonly scheduleId?: string;
        readonly cursor?: string;
        readonly limit?: number;
      };
      if (input.operation === "list") {
        const result = await schedules.listDefinitions({
          ...(input.cursor === undefined ? {} : { cursor: input.cursor }),
          ...(input.limit === undefined ? {} : { limit: input.limit }),
        });
        return {
          outcome: "succeeded",
          toolCallId: invocation.toolCallId,
          content: [{ type: "json", value: result as unknown as JsonValue }],
        };
      }
      if (!input.scheduleId) {
        return toolError(invocation.toolCallId, `scheduleId is required for operation '${input.operation}'.`);
      }
      if (input.operation === "read") {
        const result = await schedules.readDefinition({ scheduleId: input.scheduleId });
        return {
          outcome: "succeeded",
          toolCallId: invocation.toolCallId,
          content: [{ type: "json", value: result as unknown as JsonValue }],
        };
      }
      const result = await schedules.listRuns({
        scheduleId: input.scheduleId,
        ...(input.limit === undefined ? {} : { limit: input.limit }),
      });
      return {
        outcome: "succeeded",
        toolCallId: invocation.toolCallId,
        content: [{ type: "json", value: result as unknown as JsonValue }],
      };
    },
  };
}

export function createManageScheduleTool(options: {
  readonly getSchedules: () => ScheduleCommands | undefined;
  readonly storage: CoreStore;
  readonly sessionId: string;
  readonly turnId: string;
}): ToolDefinition {
  return {
    name: MANAGE_SCHEDULE_TOOL,
    description:
      "Create, update, enable/pause, remove, or manually trigger a scheduled task at the user's explicit request. Requires user approval before mutating durable schedules. For 'update', 'set_enabled', and 'remove', call list_schedules first to obtain scheduleId and expectedRevision.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["operation"],
      properties: {
        operation: {
          type: "string",
          enum: ["create", "update", "set_enabled", "remove", "run_now"],
        },
        scheduleId: { type: "string", minLength: 1, maxLength: 256 },
        expectedRevision: { type: "integer", minimum: 1 },
        title: { type: ["string", "null"], maxLength: 200 },
        prompt: { type: "string", minLength: 1, maxLength: 65_536 },
        enabled: { type: "boolean" },
        trigger: TRIGGER_SCHEMA,
        endsAt: { type: ["integer", "null"], minimum: 0 },
        sessionPolicy: SESSION_POLICY_SCHEMA,
        reuseCurrentSession: {
          type: "boolean",
          description: "Shorthand for sessionPolicy={ kind: 'reuse', sessionId: <current session> }.",
        },
        modelPolicy: MODEL_POLICY_SCHEMA,
        assistantId: {
          type: ["string", "null"],
          maxLength: 128,
          description: "Optional assistant profile ID (asst_...) to run this schedule with, or null to clear on update.",
        },
        misfirePolicy: { type: "string", enum: ["fire_once", "skip"] },
      },
    },
    risk: "mutating",
    idempotent: true,
    concurrency: "exclusive",
    resultMode: "immediate",
    runtimeBinding: createToolRuntimeBinding({
      implementationId: MANAGE_SCHEDULE_IMPLEMENTATION,
      implementationRevision: "1",
      configuration: {
        sessionId: options.sessionId,
        turnId: options.turnId,
      },
    }),
    async invoke(invocation) {
      const schedules = options.getSchedules();
      if (schedules === undefined) {
        return toolError(invocation.toolCallId, "Schedules are not available on this host.");
      }
      const input = invocation.input as unknown as {
        readonly operation: "create" | "update" | "set_enabled" | "remove" | "run_now";
        readonly scheduleId?: string;
        readonly expectedRevision?: number;
        readonly title?: string | null;
        readonly prompt?: string;
        readonly enabled?: boolean;
        readonly trigger?: ScheduleTrigger;
        readonly endsAt?: number | null;
        readonly sessionPolicy?: ScheduleSessionPolicy;
        readonly reuseCurrentSession?: boolean;
        readonly modelPolicy?: ScheduleModelPolicy;
        readonly assistantId?: string | null;
        readonly misfirePolicy?: ScheduleMisfirePolicy;
      };

      const idempotencyKey = `tool:${createHash("sha256")
        .update(JSON.stringify([options.sessionId, options.turnId, invocation.toolCallId]))
        .digest("hex")}`;

      if (input.assistantId !== undefined && input.assistantId !== null) {
        const assistant = await readStoredAssistant(options.storage, input.assistantId).catch(() => null);
        if (assistant === null || assistant.archived) {
          return toolError(invocation.toolCallId, "Selected assistant is unavailable or archived.");
        }
      }

      if (input.operation === "create") {
        if (!input.prompt || !input.trigger) {
          return toolError(invocation.toolCallId, "create requires prompt and trigger.");
        }
        const sessionPolicy: ScheduleSessionPolicy | undefined =
          input.reuseCurrentSession === true
            ? { kind: "reuse", sessionId: options.sessionId }
            : input.sessionPolicy;
        const definition: ScheduleDefinitionInput = {
          ...(input.title ? { title: input.title } : {}),
          prompt: input.prompt,
          ...(input.enabled === undefined ? {} : { enabled: input.enabled }),
          trigger: input.trigger,
          ...(typeof input.endsAt === "number" ? { endsAt: input.endsAt } : {}),
          ...(sessionPolicy === undefined ? {} : { sessionPolicy }),
          ...(input.modelPolicy === undefined ? {} : { modelPolicy: input.modelPolicy }),
          ...(typeof input.assistantId === "string" ? { assistantId: input.assistantId } : {}),
          ...(input.misfirePolicy === undefined ? {} : { misfirePolicy: input.misfirePolicy }),
        };
        const result = await schedules.createDefinition({ definition, idempotencyKey });
        return {
          outcome: "succeeded",
          toolCallId: invocation.toolCallId,
          content: [{ type: "json", value: result as unknown as JsonValue }],
        };
      }

      if (!input.scheduleId) {
        return toolError(invocation.toolCallId, `${input.operation} requires scheduleId.`);
      }

      if (input.operation === "run_now") {
        const result = await schedules.runNow({ scheduleId: input.scheduleId, idempotencyKey });
        return {
          outcome: "succeeded",
          toolCallId: invocation.toolCallId,
          content: [{ type: "json", value: result as unknown as JsonValue }],
        };
      }

      if (!Number.isSafeInteger(input.expectedRevision) || (input.expectedRevision ?? 0) < 1) {
        return toolError(
          invocation.toolCallId,
          `${input.operation} requires expectedRevision (read the schedule first).`,
        );
      }
      const expectedRevision = input.expectedRevision!;

      if (input.operation === "set_enabled") {
        if (typeof input.enabled !== "boolean") {
          return toolError(invocation.toolCallId, "set_enabled requires enabled boolean.");
        }
        const result = await schedules.setEnabled({
          scheduleId: input.scheduleId,
          expectedRevision,
          enabled: input.enabled,
        });
        return {
          outcome: "succeeded",
          toolCallId: invocation.toolCallId,
          content: [{ type: "json", value: result as unknown as JsonValue }],
        };
      }

      if (input.operation === "remove") {
        const result = await schedules.removeDefinition({
          scheduleId: input.scheduleId,
          expectedRevision,
        });
        return {
          outcome: "succeeded",
          toolCallId: invocation.toolCallId,
          content: [{ type: "json", value: result as unknown as JsonValue }],
        };
      }

      // operation === "update"
      const current = await schedules.readDefinition({ scheduleId: input.scheduleId });
      if (current.kind !== "assistant.schedule.found") {
        return {
          outcome: "succeeded",
          toolCallId: invocation.toolCallId,
          content: [{ type: "json", value: current as unknown as JsonValue }],
        };
      }
      const existing = current.definition;
      const nextTitle =
        input.title === undefined ? existing.title : input.title === null || input.title.trim() === "" ? undefined : input.title;
      const nextEndsAt =
        input.endsAt === undefined ? existing.endsAt : input.endsAt === null ? undefined : input.endsAt;
      const nextAssistantId =
        input.assistantId === undefined ? existing.assistantId : input.assistantId === null ? undefined : input.assistantId;
      const nextSessionPolicy: ScheduleSessionPolicy =
        input.reuseCurrentSession === true
          ? { kind: "reuse", sessionId: options.sessionId }
          : input.sessionPolicy ?? existing.sessionPolicy;
      const replacement: ScheduleReplacementInput = {
        ...(nextTitle === undefined ? {} : { title: nextTitle }),
        prompt: input.prompt ?? existing.prompt,
        enabled: input.enabled ?? existing.enabled,
        trigger: input.trigger ?? existing.trigger,
        ...(nextEndsAt === undefined ? {} : { endsAt: nextEndsAt }),
        sessionPolicy: nextSessionPolicy,
        modelPolicy: input.modelPolicy ?? existing.modelPolicy,
        ...(nextAssistantId === undefined ? {} : { assistantId: nextAssistantId }),
        misfirePolicy: input.misfirePolicy ?? existing.misfirePolicy,
      };
      const result = await schedules.replaceDefinition({
        scheduleId: input.scheduleId,
        expectedRevision,
        definition: replacement,
      });
      return {
        outcome: "succeeded",
        toolCallId: invocation.toolCallId,
        content: [{ type: "json", value: result as unknown as JsonValue }],
      };
    },
  };
}

export function buildScheduleApprovalPresentation(rawInput: unknown): ToolApprovalPresentation {
  const input =
    rawInput !== null && typeof rawInput === "object" && !Array.isArray(rawInput)
      ? (rawInput as Record<string, unknown>)
      : {};
  const operation = typeof input.operation === "string" ? input.operation : "manage";
  const summaryByOp: Record<string, string> = {
    create: "Create a scheduled task",
    update: "Update a scheduled task",
    set_enabled: input.enabled === false ? "Pause a scheduled task" : "Resume a scheduled task",
    remove: "Delete a scheduled task",
    run_now: "Run a scheduled task now",
  };
  const details: { label: string; value: string }[] = [];
  if (typeof input.title === "string" && input.title.trim().length > 0) {
    details.push({ label: "Title", value: clip(input.title.trim(), 120) });
  }
  if (typeof input.scheduleId === "string" && input.scheduleId.trim().length > 0) {
    details.push({ label: "Schedule ID", value: clip(input.scheduleId.trim(), 120) });
  }
  if (input.trigger !== null && typeof input.trigger === "object" && !Array.isArray(input.trigger)) {
    details.push({ label: "Schedule", value: clip(formatTriggerSummary(input.trigger as Record<string, unknown>), 160) });
  }
  if (typeof input.assistantId === "string" && input.assistantId.trim().length > 0) {
    details.push({ label: "Assistant", value: clip(input.assistantId.trim(), 120) });
  }
  if (typeof input.prompt === "string" && input.prompt.trim().length > 0) {
    details.push({ label: "Prompt", value: clip(input.prompt.trim(), 200) });
  }
  return {
    summary: summaryByOp[operation] ?? "Modify a scheduled task",
    ...(details.length > 0 ? { details } : {}),
  };
}

function formatTriggerSummary(trigger: Record<string, unknown>): string {
  if (trigger.kind === "cron" && typeof trigger.expression === "string") {
    return typeof trigger.timeZone === "string"
      ? `cron ${trigger.expression} (${trigger.timeZone})`
      : `cron ${trigger.expression}`;
  }
  if (trigger.kind === "once" && typeof trigger.at === "number" && Number.isFinite(trigger.at)) {
    return `once at ${new Date(trigger.at).toISOString()}`;
  }
  if (trigger.kind === "interval" && typeof trigger.intervalMs === "number") {
    return `every ${Math.round(trigger.intervalMs / 1000)}s`;
  }
  if (trigger.kind === "calendarWeek") {
    return `every ${String(trigger.everyWeeks ?? 1)}w at ${String(trigger.time ?? "")}`;
  }
  return String(trigger.kind ?? "schedule");
}

function clip(value: string, max: number): string {
  const singleLine = value.replace(/\s+/gu, " ").trim();
  return singleLine.length > max ? `${singleLine.slice(0, max - 1)}…` : singleLine;
}

function toolError(toolCallId: string, message: string) {
  return {
    outcome: "failed" as const,
    toolCallId,
    content: [{ type: "text" as const, text: message }],
  };
}
