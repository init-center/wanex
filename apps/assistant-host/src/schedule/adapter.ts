import type { WanexAppTrustedExecutionHost } from "@wanex/app"
import type {
  ScheduleDefinitionSpec,
  ScheduleRunNowResult,
} from "@wanex/assistant/schedule"
import type { CoreStore } from "@wanex/storage"
import { readStoredAssistant } from "../assistants/store.js"
import { createLocalScheduleDefinitionStore } from "./definition-store.js"
import { createLocalScheduleInvalidationHub } from "./events.js"
import {
  deriveLocalScheduleExecutionIdentity,
  deriveManualRunDigest,
} from "./identity.js"
import type { LocalScheduleAdapter } from "./model.js"
import { createLocalScheduleOccurrenceStore } from "./occurrence-store.js"
import { createLocalScheduleStatusReader } from "./status.js"

const OCCURRENCE_SCAN_LIMIT = 199

export function createLocalScheduleAdapter(options: {
  readonly storage: CoreStore
  readonly now?: () => number
}): LocalScheduleAdapter {
  const now = options.now ?? Date.now
  const events = createLocalScheduleInvalidationHub()
  let submitScheduledTick:
    | WanexAppTrustedExecutionHost["submitScheduledTick"]
    | undefined
  let executionRevision = 1
  const occurrences = createLocalScheduleOccurrenceStore({
    storage: options.storage,
    events,
    now,
  })
  const status = createLocalScheduleStatusReader({
    storage: options.storage,
    now,
  })
  const definitions = createLocalScheduleDefinitionStore({
    storage: options.storage,
    events,
    now,
    readStatus: status.readStatus,
  })

  async function runNow(request: {
    readonly scheduleId: string
    readonly idempotencyKey: string
  }): Promise<ScheduleRunNowResult> {
    if (submitScheduledTick === undefined) {
      return {
        kind: "assistant.schedule.rejected",
        operation: "run_now",
        reason: "not_configured",
        message: "Schedule execution host is not ready.",
      }
    }
    const definition = await definitions.port.readDefinition(request.scheduleId)
    if (definition === null) {
      return {
        kind: "assistant.schedule.conflict",
        operation: "run_now",
        reason: "not_found",
        scheduleId: request.scheduleId,
        message: "Schedule no longer exists.",
      }
    }
    const manualDigest = deriveManualRunDigest(request.idempotencyKey)
    const existingPage = await occurrences.listOccurrences({
      scheduleId: request.scheduleId,
      limit: OCCURRENCE_SCAN_LIMIT,
    })
    const duplicate = existingPage.occurrences.find(
      (candidate) => candidate.record.manualDigest === manualDigest,
    )
    if (duplicate !== undefined) {
      if (duplicate.record.delivery.state === "submitted") {
        return {
          kind: "assistant.schedule.triggered",
          scheduleId: request.scheduleId,
          occurrenceAt: duplicate.record.occurrenceAt,
          sessionId: duplicate.record.delivery.sessionId,
          turnId: duplicate.record.delivery.turnId,
          jobId: duplicate.record.delivery.jobId,
        }
      }
      if (
        duplicate.record.delivery.state === "skipped" &&
        duplicate.record.delivery.reason === "previous_job_active"
      ) {
        return {
          kind: "assistant.schedule.skipped",
          scheduleId: request.scheduleId,
          reason: "previous_job_active",
          message: "A previous run of this schedule is still active.",
        }
      }
    }

    const occurrenceAt = now()
    const spec: ScheduleDefinitionSpec = {
      ...(definition.title === undefined ? {} : { title: definition.title }),
      prompt: definition.prompt,
      enabled: definition.enabled,
      trigger: definition.trigger,
      ...(definition.endsAt === undefined ? {} : { endsAt: definition.endsAt }),
      sessionPolicy: definition.sessionPolicy,
      modelPolicy: definition.modelPolicy,
      ...(definition.assistantId === undefined ? {} : { assistantId: definition.assistantId }),
      overlapPolicy: definition.overlapPolicy,
      misfirePolicy: definition.misfirePolicy,
    }
    const execution = deriveLocalScheduleExecutionIdentity({
      scheduleId: request.scheduleId,
      definitionRevision: definition.revision,
      occurrenceAt,
      manualDigest,
      definition: spec,
    })
    const previousSubmitted = existingPage.occurrences
      .filter((candidate) => candidate.record.delivery.state === "submitted")
      .sort((left, right) => right.record.occurrenceAt - left.record.occurrenceAt)[0]
    const previousJobId =
      previousSubmitted?.record.delivery.state === "submitted"
        ? previousSubmitted.record.delivery.jobId
        : undefined

    let modelEndpointId =
      definition.modelPolicy.kind === "active"
        ? undefined
        : definition.modelPolicy.endpointId
    let result: Awaited<
      ReturnType<WanexAppTrustedExecutionHost["submitScheduledTick"]>
    >
    try {
      if (definition.assistantId !== undefined) {
        const assistant = await readStoredAssistant(options.storage, definition.assistantId)
        if (assistant === null || assistant.archived) {
          throw new Error("Scheduled assistant is unavailable; choose another assistant")
        }
        if (modelEndpointId === undefined && assistant.modelEndpointId !== undefined) {
          modelEndpointId = assistant.modelEndpointId
        }
      }
      result = await submitScheduledTick({
        scheduleId: request.scheduleId,
        tickId: execution.tickId,
        text: definition.prompt,
        sessionId: execution.sessionId,
        inputId: execution.inputId,
        turnId: execution.turnId,
        jobId: execution.jobId,
        idempotencyKey: execution.idempotencyKey,
        jobIdempotencyKey: execution.jobIdempotencyKey,
        nonOverlap: true,
        ...(previousJobId === undefined ? {} : { previousJobId }),
        ...(modelEndpointId === undefined ? {} : { modelEndpointId }),
      })
    } catch (error) {
      return {
        kind: "assistant.schedule.rejected",
        operation: "run_now",
        reason: "storage_failed",
        message:
          error instanceof Error && error.message.trim().length > 0
            ? error.message
            : "Schedule could not be triggered.",
      }
    }

    const settledAt = now()
    if (result.status === "skipped") {
      await occurrences.recordManualOccurrence({
        kind: "local.schedule-occurrence",
        scheduleId: request.scheduleId,
        definitionRevision: definition.revision,
        occurrenceAt,
        triggerKind: "manual",
        manualDigest,
        definition: spec,
        execution,
        claimedAt: occurrenceAt,
        delivery: {
          state: "skipped",
          reason: "previous_job_active",
          settledAt,
          previousJobId: result.previousJob.jobId,
        },
      })
      await occurrences.pruneSettledOccurrences(request.scheduleId).catch(() => {})
      return {
        kind: "assistant.schedule.skipped",
        scheduleId: request.scheduleId,
        reason: "previous_job_active",
        message: "A previous run of this schedule is still active.",
      }
    }

    await occurrences.recordManualOccurrence({
      kind: "local.schedule-occurrence",
      scheduleId: request.scheduleId,
      definitionRevision: definition.revision,
      occurrenceAt,
      triggerKind: "manual",
      manualDigest,
      definition: spec,
      execution,
      claimedAt: occurrenceAt,
      delivery: {
        state: "submitted",
        settledAt,
        sessionId: execution.sessionId,
        inputId: execution.inputId,
        turnId: execution.turnId,
        jobId: execution.jobId,
        submittedAt: result.receipt.submittedAt,
      },
    })
    await occurrences.pruneSettledOccurrences(request.scheduleId).catch(() => {})
    return {
      kind: "assistant.schedule.triggered",
      scheduleId: request.scheduleId,
      occurrenceAt,
      sessionId: execution.sessionId,
      turnId: execution.turnId,
      jobId: execution.jobId,
    }
  }

  return {
    port: {
      ...definitions.port,
      listRuns: status.listRuns,
      runNow,
    },
    subscribeDefinitionInvalidations: (listener) =>
      events.subscribeDefinition(() => listener()),
    notifyExecutionChanged: (at) => {
      events.publish(
        { at: at ?? now(), revision: ++executionRevision },
        "execution",
      )
    },
    bindSubmitScheduledTick: (handler) => {
      submitScheduledTick = handler
    },
    listDefinitionRecords: definitions.listDefinitionRecords,
    readStatus: status.readStatus,
    claimOccurrence: occurrences.claimOccurrence,
    listOccurrences: occurrences.listOccurrences,
    listPendingOccurrences: occurrences.listPendingOccurrences,
    updateOccurrenceDelivery: occurrences.updateOccurrenceDelivery,
    pruneSettledOccurrences: occurrences.pruneSettledOccurrences,
    dispose: () => events.dispose(),
  }
}
