export type ScheduleTrigger =
  | ScheduleOnceTrigger
  | ScheduleIntervalTrigger
  | ScheduleCronTrigger
  | ScheduleCalendarWeekTrigger;

export interface ScheduleCalendarWeekTrigger {
  readonly kind: "calendarWeek";
  readonly everyWeeks: number;
  readonly startDate: string;
  readonly weekDays: readonly number[];
  readonly time: string;
  readonly timeZone: string;
}

export interface ScheduleOnceTrigger {
  readonly kind: "once";
  readonly at: number;
}

export interface ScheduleIntervalTrigger {
  readonly kind: "interval";
  readonly anchorAt: number;
  readonly intervalMs: number;
}

export interface ScheduleCronTrigger {
  readonly kind: "cron";
  readonly expression: string;
  readonly timeZone: string;
}

export type ScheduleSessionPolicy =
  | { readonly kind: "isolated" }
  | { readonly kind: "new_each_run" }
  | { readonly kind: "reuse"; readonly sessionId: string };

export type ScheduleModelPolicy =
  | { readonly kind: "active" }
  | { readonly kind: "pinned"; readonly endpointId: string };

export type ScheduleOverlapPolicy = "skip_if_running";
export type ScheduleMisfirePolicy = "fire_once" | "skip";

export type ScheduleExecutionState =
  | "queued"
  | "running"
  | "waiting"
  | "cancel_requested"
  | "succeeded"
  | "failed"
  | "cancelled"
  | "interrupted"
  | "recovery_required";

export interface ScheduleDefinitionSpec {
  readonly title?: string;
  readonly prompt: string;
  readonly enabled: boolean;
  readonly trigger: ScheduleTrigger;
  readonly endsAt?: number;
  readonly sessionPolicy: ScheduleSessionPolicy;
  readonly modelPolicy: ScheduleModelPolicy;
  readonly assistantId?: string;
  readonly overlapPolicy: ScheduleOverlapPolicy;
  readonly misfirePolicy: ScheduleMisfirePolicy;
}

export interface ScheduleDefinition extends ScheduleDefinitionSpec {
  readonly kind: "assistant.schedule-definition";
  readonly scheduleId: string;
  readonly revision: number;
  readonly createdAt: number;
  readonly updatedAt: number;
}

export interface ScheduleDefinitionSummary {
  readonly kind: "assistant.schedule-summary";
  readonly scheduleId: string;
  readonly title?: string;
  readonly enabled: boolean;
  readonly trigger: ScheduleTrigger;
  readonly endsAt?: number;
  readonly assistantId?: string;
  readonly revision: number;
  readonly updatedAt: number;
  readonly status: ScheduleStatus;
}

export type ScheduleStatusState =
  | "disabled"
  | "scheduled"
  | "running"
  | "retrying"
  | "completed";

export type ScheduleSkipReason =
  | "misfire"
  | "previous_job_active"
  | "superseded"
  | "manual_skip";

export interface ScheduleLastOutcome {
  readonly kind: "submitted" | "skipped";
  readonly occurrenceAt: number;
  readonly settledAt: number;
  readonly reason?: ScheduleSkipReason;
  readonly sessionId?: string;
  readonly turnId?: string;
  readonly executionState?: ScheduleExecutionState;
  readonly finishedAt?: number;
  readonly errorMessage?: string;
}

export interface ScheduleRunRecord {
  readonly occurrenceAt: number;
  readonly definitionRevision: number;
  readonly triggerKind: "scheduled" | "manual";
  readonly state: "pending" | "submitted" | "skipped";
  readonly settledAt?: number;
  readonly reason?: ScheduleSkipReason;
  readonly sessionId?: string;
  readonly turnId?: string;
  readonly executionState?: ScheduleExecutionState;
  readonly finishedAt?: number;
  readonly errorMessage?: string;
  readonly outputPreview?: string;
}

export interface ScheduleStatus {
  readonly kind: "assistant.schedule-status";
  readonly scheduleId: string;
  readonly definitionRevision: number;
  readonly state: ScheduleStatusState;
  readonly nextAt?: number;
  readonly retryAt?: number;
  readonly lastOutcome?: ScheduleLastOutcome;
}

export type ScheduleAvailability =
  | ScheduleReadyAvailability
  | ScheduleUnavailableAvailability;

export interface ScheduleReadyAvailability {
  readonly kind: "assistant.schedule-availability";
  readonly state: "ready";
  readonly reason: "configured";
  readonly capabilities: ScheduleCapabilities;
}

export interface ScheduleUnavailableAvailability {
  readonly kind: "assistant.schedule-availability";
  readonly state: "unavailable";
  readonly reason: "not_configured";
  readonly capabilities: ScheduleCapabilities;
}

export interface ScheduleCapabilities {
  readonly canList: boolean;
  readonly canCreate: boolean;
  readonly canEdit: boolean;
  readonly canSetEnabled: boolean;
  readonly canRemove: boolean;
  readonly canRunNow?: boolean;
  readonly canListRuns?: boolean;
  readonly canSkipNext?: boolean;
}

export interface ScheduleDefinitionPage {
  readonly definitions: readonly ScheduleDefinition[];
  readonly nextCursor?: string;
}

export interface ScheduleListReadModel {
  readonly kind: "assistant.schedule-list";
  readonly availability: ScheduleAvailability;
  readonly schedules: readonly ScheduleDefinitionSummary[];
  readonly nextCursor?: string;
}

export type ScheduleDefinitionReadResult =
  | {
      readonly kind: "assistant.schedule.found";
      readonly definition: ScheduleDefinition;
      readonly status: ScheduleStatus;
    }
  | {
      readonly kind: "assistant.schedule.missing";
      readonly scheduleId: string;
    }
  | {
      readonly kind: "assistant.schedule.unavailable";
      readonly availability: ScheduleUnavailableAvailability;
    };

export interface ScheduleDefinitionInput {
  readonly title?: string;
  readonly prompt: string;
  readonly enabled?: boolean;
  readonly trigger: ScheduleTrigger;
  readonly endsAt?: number;
  readonly sessionPolicy?: ScheduleSessionPolicy;
  readonly modelPolicy?: ScheduleModelPolicy;
  readonly assistantId?: string;
  readonly misfirePolicy?: ScheduleMisfirePolicy;
}

export interface ScheduleReplacementInput extends Omit<
  ScheduleDefinitionInput,
  "enabled"
> {
  readonly enabled: boolean;
}

export interface ListScheduleDefinitionsRequest {
  readonly cursor?: string;
  readonly limit?: number;
}

export interface ReadScheduleDefinitionRequest {
  readonly scheduleId: string;
}

export interface ListScheduleRunsRequest {
  readonly scheduleId: string;
  readonly limit?: number;
}

export type ScheduleRunHistoryReadResult =
  | {
      readonly kind: "assistant.schedule.runs";
      readonly scheduleId: string;
      readonly runs: readonly ScheduleRunRecord[];
    }
  | {
      readonly kind: "assistant.schedule.missing";
      readonly scheduleId: string;
    }
  | {
      readonly kind: "assistant.schedule.unavailable";
      readonly availability: ScheduleUnavailableAvailability;
    };

export interface RunScheduleNowRequest {
  readonly scheduleId: string;
  readonly idempotencyKey: string;
}

export interface SkipScheduleNextRequest {
  readonly scheduleId: string;
  readonly expectedRevision: number;
  readonly occurrenceAt: number;
}

export type ScheduleSkipNextResult =
  | {
      readonly kind: "assistant.schedule.next-skipped";
      readonly scheduleId: string;
      readonly occurrenceAt: number;
      readonly nextAt?: number;
    }
  | {
      readonly kind: "assistant.schedule.conflict";
      readonly operation: "skip_next";
      readonly reason:
        | "not_found"
        | "revision_conflict"
        | "occurrence_changed"
        | "not_scheduled";
      readonly scheduleId: string;
      readonly message: string;
    }
  | {
      readonly kind: "assistant.schedule.rejected";
      readonly operation: "skip_next";
      readonly reason: "not_configured" | "storage_failed" | "disposed";
      readonly message: string;
    };

export type ScheduleRunNowResult =
  | {
      readonly kind: "assistant.schedule.triggered";
      readonly scheduleId: string;
      readonly occurrenceAt: number;
      readonly sessionId: string;
      readonly turnId: string;
      readonly jobId: string;
    }
  | {
      readonly kind: "assistant.schedule.skipped";
      readonly scheduleId: string;
      readonly reason: "previous_job_active";
      readonly message: string;
    }
  | {
      readonly kind: "assistant.schedule.conflict";
      readonly operation: "run_now";
      readonly reason: "not_found" | "idempotency_conflict";
      readonly scheduleId: string;
      readonly message: string;
    }
  | {
      readonly kind: "assistant.schedule.rejected";
      readonly operation: "run_now";
      readonly reason: "not_configured" | "invalid_definition" | "storage_failed" | "disposed";
      readonly message: string;
    };

export interface CreateScheduleDefinitionRequest {
  readonly definition: ScheduleDefinitionInput;
  readonly idempotencyKey: string;
}

export interface ReplaceScheduleDefinitionRequest {
  readonly scheduleId: string;
  readonly expectedRevision: number;
  readonly definition: ScheduleReplacementInput;
}

export interface SetScheduleEnabledRequest {
  readonly scheduleId: string;
  readonly expectedRevision: number;
  readonly enabled: boolean;
}

export interface RemoveScheduleDefinitionRequest {
  readonly scheduleId: string;
  readonly expectedRevision: number;
}

export type ScheduleMutationOperation =
  | "create"
  | "replace"
  | "set_enabled"
  | "remove";

export type ScheduleMutationResult =
  | ScheduleDefinitionAppliedResult
  | ScheduleRemovalAppliedResult
  | ScheduleMutationConflictResult
  | ScheduleMutationRejectedResult;

export interface ScheduleDefinitionAppliedResult {
  readonly kind: "assistant.schedule.applied";
  readonly operation: Exclude<ScheduleMutationOperation, "remove">;
  readonly definition: ScheduleDefinition;
}

export interface ScheduleRemovalAppliedResult {
  readonly kind: "assistant.schedule.applied";
  readonly operation: "remove";
  readonly scheduleId: string;
  readonly revision: number;
}

export interface ScheduleMutationConflictResult {
  readonly kind: "assistant.schedule.conflict";
  readonly operation: ScheduleMutationOperation;
  readonly reason:
    | "not_found"
    | "revision_conflict"
    | "idempotency_conflict";
  readonly scheduleId?: string;
  readonly expectedRevision?: number;
  readonly current?: ScheduleDefinition;
  readonly message: string;
}

export interface ScheduleMutationRejectedResult {
  readonly kind: "assistant.schedule.rejected";
  readonly operation: ScheduleMutationOperation;
  readonly reason:
    | "not_configured"
    | "invalid_definition"
    | "storage_failed"
    | "disposed";
  readonly message: string;
}

export interface SchedulePortInvalidation {
  readonly at: number;
  readonly revision: number;
}

export interface ScheduleInvalidatedEvent extends SchedulePortInvalidation {
  readonly kind: "assistant.schedule.invalidated";
  readonly sequence: number;
}

export type ScheduleEventListener = (event: ScheduleInvalidatedEvent) => void;

export interface ScheduleEvents {
  subscribeScheduleEvents(listener: ScheduleEventListener): () => void;
}

export interface ScheduleCommands {
  readAvailability(): ScheduleAvailability;
  listDefinitions(
    request?: ListScheduleDefinitionsRequest,
  ): Promise<ScheduleListReadModel>;
  readDefinition(
    request: ReadScheduleDefinitionRequest,
  ): Promise<ScheduleDefinitionReadResult>;
  listRuns(
    request: ListScheduleRunsRequest,
  ): Promise<ScheduleRunHistoryReadResult>;
  runNow(
    request: RunScheduleNowRequest,
  ): Promise<ScheduleRunNowResult>;
  skipNext(
    request: SkipScheduleNextRequest,
  ): Promise<ScheduleSkipNextResult>;
  createDefinition(
    request: CreateScheduleDefinitionRequest,
  ): Promise<ScheduleMutationResult>;
  replaceDefinition(
    request: ReplaceScheduleDefinitionRequest,
  ): Promise<ScheduleMutationResult>;
  setEnabled(
    request: SetScheduleEnabledRequest,
  ): Promise<ScheduleMutationResult>;
  removeDefinition(
    request: RemoveScheduleDefinitionRequest,
  ): Promise<ScheduleMutationResult>;
}
