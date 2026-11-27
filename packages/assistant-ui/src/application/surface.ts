import { readConversation } from "./conversation/reader.js";
import { idleCommandPreview } from "./commands/preview/projection.js"
import { idleCommandExecution } from "./commands/execution/projection.js"
import {
  idleExecutionActivity,
  refreshExecutionActivity
} from "./execution/projection.js"
import {
  failedOperationStatus,
  idleOperationStatus,
  isFailedActionResult,
  runSurfaceAction,
  withActionDiagnostic,
  type DispatchedAction
} from "./actions.js"
import {
  buildViewModel,
  projectDiagnostics
} from "./projection.js"
import {
  idleWorkbench,
  normalizeWorkbenchForSelectedSession
} from "./workflows/workbench.js"
import {
  applyConversationEvents,
  applyConversationHistory,
  idleConversation,
  normalizeConversationForSelectedSession,
  projectConversationFromResult
} from "./conversation/projection.js"
import {
  idleSideQuery,
  reconcileSideQuery
} from "./workflows/side-query.js"
import {
  idlePlan,
  reconcilePlan
} from "./workflows/plan.js"
import {
  idleGoal,
  reconcileGoal
} from "./workflows/goal.js"
import {
  mergeEarlierTeamPage,
  projectTeamView,
  reconcileTeamEvents
} from "./team/projection.js"
import type {
  CreateSurfaceOptions,
  Action,
  ActionDispatchOptions,
  ActionResult,
  CommandPreviewViewModel,
  CommandExecutionViewModel,
  ConversationViewModel,
  ExecutionActivityViewModel,
  GoalViewModel,
  OperationStatusViewModel,
  PlanViewModel,
  ReconcileEventsOptions,
  SideQueryViewModel,
  Snapshot,
  Surface,
  WorkbenchViewModel
} from "./model.js"
import type { TeamViewModel } from "./team/model.js"
import { SURFACE_COMMANDS } from "@wanex/assistant"
import type {
  SurfaceClientDescriptorResult,
  SurfaceClientEventsResult
} from "@wanex/assistant/surface"
import {
  pluginManagementRejectionMessage,
  projectPluginManagementActionOutput
} from "./plugins/projection.js"
import { projectScheduleActionOutput } from "./schedule/projection.js"
import { projectWorkspaceChangeActionOutput } from "./workspace-change/projection.js"

export async function createSurface(
  options: CreateSurfaceOptions
): Promise<Surface> {
  const now = options.now ?? Date.now
  const eventLimit = options.eventLimit ?? 20
  let snapshot = await readSnapshot({
    options,
    now,
    eventStreamId: undefined,
    eventCursor: 0,
    eventLimit,
    homeOptions: options.homeOptions,
    operationStatus: idleOperationStatus(),
    commandPreview: idleCommandPreview(),
    commandExecution: idleCommandExecution(),
    executionActivity: idleExecutionActivity(),
    conversation: undefined,
    sideQuery: idleSideQuery(),
    plan: idlePlan(),
    goal: idleGoal(),
    team: undefined,
    workbench: undefined
  })
  let snapshotMutationTail: Promise<void> = Promise.resolve()
  const pendingDetails = new Map<string, Promise<ActionResult>>()

  function mutateSnapshot<T>(operation: () => Promise<T>): Promise<T> {
    const execute = async () => {
      // Do not share an evidence read across an authority/snapshot transition.
      pendingDetails.clear()
      try { return await operation() } finally { pendingDetails.clear() }
    }
    const result = snapshotMutationTail.then(execute, execute)
    snapshotMutationTail = result.then(
      () => undefined,
      () => undefined
    )
    return result
  }

  return {
    readConversation: request => readConversation(options.client, request),
    async searchConversations(request) {
      const result = await options.client.searchSessions(request);
      if (!result.ok) throw new Error("Conversation search is unavailable");
      return { kind: "web.conversation-search", hits: result.value };
    },
    async readUsageSummary(request) {
      const result = await options.client.readUsageSummary(request);
      if (!result.ok) throw new Error("Usage summary is unavailable");
      return { kind: "web.usage-summary", summary: result.value };
    },
    async searchWorkspaceFiles(request) {
      const result = await options.client.searchWorkspaceFiles(request);
      if (!result.ok) throw new Error("Workspace file search is unavailable");
      return {
        kind: "web.workspace-file-search",
        query: result.value.query,
        hits: result.value.hits,
        truncated: result.value.truncated,
      };
    },
    snapshot() {
      return snapshot
    },
    refresh(homeOptions) {
      return mutateSnapshot(async () => {
        snapshot = await readSnapshot({
          options,
          now,
          eventStreamId: snapshot.eventStreamId,
          eventCursor: snapshot.eventCursor,
          eventLimit,
          homeOptions: homeOptions ?? options.homeOptions,
          operationStatus: snapshot.operationStatus,
          commandPreview: snapshot.commandPreview,
          commandExecution: snapshot.commandExecution,
          executionActivity: snapshot.executionActivity,
          conversation: snapshot.conversation,
          sideQuery: snapshot.sideQuery,
          plan: snapshot.plan,
          goal: snapshot.goal,
          team: snapshot.team,
          workbench: snapshot.workbench
        })
        return snapshot
      })
    },
    reconcileEvents(reconcileOptions) {
      return mutateSnapshot(async () => {
        snapshot = await readEventSnapshot({
          options,
          now,
          snapshot,
          eventLimit: reconcileOptions?.limit ?? eventLimit
        })
        return snapshot
      })
    },
    dispatchAction(action, actionOptions) {
      const retainsSnapshot = action.type === "read-operation-detail" || action.type === "read-child-task-detail" || action.type === "read-replaced-history" ||
        action.type === "read-workspace-change" || action.type === "read-context-compaction" ||
        action.type === "compact-context" || action.type === "cancel-context-compaction"
      const execute = async () => {
        const result = await dispatchAction({
          previousSnapshot: snapshot,
          options,
          action,
          ...(actionOptions === undefined ? {} : { actionOptions }),
          now,
          eventCursor: snapshot.eventCursor,
          eventStreamId: snapshot.eventStreamId,
          eventLimit,
          commandPreview: snapshot.commandPreview,
          commandExecution: snapshot.commandExecution,
          executionActivity: snapshot.executionActivity,
          conversation: snapshot.conversation,
          sideQuery: snapshot.sideQuery,
          plan: snapshot.plan,
          goal: snapshot.goal,
          team: snapshot.team,
          workbench: snapshot.workbench
        })
        if (!retainsSnapshot) snapshot = result.snapshot
        return retainsSnapshot ? { ...result, snapshot } : result
      }
      // Evidence reads neither mutate the snapshot nor wait behind its writers.
      if (action.type === "read-context-compaction" || action.type === "compact-context" || action.type === "cancel-context-compaction") return execute()
      if (action.type === "read-replaced-history") return execute()
      if (action.type === "read-workspace-change") return execute()
      if (action.type === "read-child-task-detail") return execute()
      if (action.type !== "read-operation-detail") return mutateSnapshot(execute)
      if (actionOptions?.requestId !== undefined) return execute()
      const key = JSON.stringify([action.input.sessionId, action.input.detailRef])
      const pending = pendingDetails.get(key)
      if (pending !== undefined) return pending
      const result = execute().finally(() => {
        if (pendingDetails.get(key) === result) pendingDetails.delete(key)
      })
      pendingDetails.set(key, result)
      return result
    }
  }
}

async function readEventSnapshot(request: {
  readonly options: CreateSurfaceOptions
  readonly now: () => number
  readonly snapshot: Snapshot
  readonly eventLimit: number
}): Promise<Snapshot> {
  const selectedSessionId = sessionIdFromSelection(
    request.snapshot.view.selection
  )
  const selectedTeamConversationId = teamIdFromSelection(
    request.snapshot.view.selection
  )
  const events = await request.options.client.readSurfaceEvents({
    afterSequence: request.snapshot.eventCursor,
    ...(request.snapshot.eventStreamId === undefined
      ? {}
      : { streamId: request.snapshot.eventStreamId }),
    limit: request.eventLimit
  })
  const [
    executionActivity,
    conversationResult,
    transcriptResult,
    sideQuery,
    plan,
    commandCatalog,
    pluginManagement,
    scheduleList
  ] = await Promise.all([
    shouldRefreshExecutionActivity(
      events,
      request.snapshot.executionActivity
    )
      ? refreshExecutionActivity({
          client: request.options.client,
          previous: request.snapshot.executionActivity,
          now: request.now
        })
      : request.snapshot.executionActivity,
    request.options.client.readTrackedConversationOperation({
      ...(selectedSessionId === undefined ? {} : { sessionId: selectedSessionId }),
      statisticsMode: "cached", includePresentation: false,
    }),
    request.options.client.readSessionTranscript({
      ...(selectedSessionId === undefined ? {} : { sessionId: selectedSessionId }),
      includePresentation: false,
    }),
    reconcileSideQuery({
      client: request.options.client,
      previous: request.snapshot.sideQuery
    }),
    reconcilePlan({
      client: request.options.client,
      previous: request.snapshot.plan
    }),
    shouldRefreshCommandCatalog(events)
      ? request.options.client.readAssistantCommands()
      : request.snapshot.commandCatalog,
    shouldRefreshPluginManagement(events)
      ? pluginManagementRead({
          client: request.options.client,
          descriptor: request.snapshot.descriptor,
          now: request.now
        })
      : request.snapshot.pluginManagement,
    shouldRefreshScheduleList(events)
      ? request.options.client.listSchedules()
      : request.snapshot.scheduleList
  ])
  const eventPosition = nextEventPosition({
    streamId: request.snapshot.eventStreamId,
    cursor: request.snapshot.eventCursor,
    events
  })
  const bufferedConversation =
    events.ok && !events.gap && !events.hasMore
      ? applyConversationEvents(
          request.snapshot.conversation,
          events.events
        )
      : discardTransientAssistantContent(request.snapshot.conversation)
  const operationConversation = conversationResult.ok
    ? projectConversationFromResult(
        conversationResult.value,
        bufferedConversation
      )
    : bufferedConversation
  const conversation = transcriptResult.ok
    ? applyConversationHistory(
        operationConversation,
        transcriptResult.value
      )
    : operationConversation
  const shouldRefreshGoal =
    !events.ok ||
    events.gap ||
    events.events.some(
      (event) =>
        event.type === "assistant.surface.goal.invalidated" &&
        event.goal?.sessionId === selectedSessionId
    )
  const goal = shouldRefreshGoal
    ? await reconcileGoal({
        client: request.options.client,
        previous: request.snapshot.goal,
        ...(selectedSessionId === undefined ? {} : { sessionId: selectedSessionId })
      })
    : request.snapshot.goal
  const teamState = await reconcileTeamEvents({
    client: request.options.client,
    list: request.snapshot.teamList,
    previous: request.snapshot.team,
    ...(selectedTeamConversationId === undefined
      ? {}
      : { selectedConversationId: selectedTeamConversationId }),
    events
  })
  const base = {
    ...request.snapshot,
    generatedAt: request.now(),
    events,
    ...(eventPosition.streamId === undefined
      ? {}
      : { eventStreamId: eventPosition.streamId }),
    eventCursor: eventPosition.cursor,
    operationStatus: request.snapshot.operationStatus,
    executionActivity,
    conversation: selectedSessionId === undefined ? conversation : { ...conversation, detailsPending: true },
    sideQuery,
    plan,
    goal,
    commandCatalog,
    pluginManagement,
    scheduleList,
    teamList: teamState.list,
    team: teamState.team,
    diagnostics: projectDiagnostics({
      descriptor: request.snapshot.descriptor,
      status: request.snapshot.status,
      home: request.snapshot.home,
      settings: request.snapshot.settings,
      modelEndpoints: request.snapshot.modelEndpoints,
      commandCatalog,
      pluginManagement,
      scheduleList,
      attachments: request.snapshot.attachments,
      teamList: teamState.list,
      events
    })
  }
  return {
    ...base,
    view: buildViewModel(base, request.options)
  }
}

function shouldRefreshCommandCatalog(
  events: SurfaceClientEventsResult
): boolean {
  return (
    !events.ok ||
    events.gap ||
    events.events.some(
      (event) =>
        event.type === "assistant.surface.command-catalog.invalidated"
    )
  )
}

function shouldRefreshPluginManagement(
  events: SurfaceClientEventsResult
): boolean {
  return (
    !events.ok ||
    events.gap ||
    events.events.some(
      (event) =>
        event.type === "assistant.surface.plugin-management.invalidated"
    )
  )
}

function shouldRefreshScheduleList(
  events: SurfaceClientEventsResult
): boolean {
  return !events.ok || events.gap || events.events.some(
    (event) => event.type === "assistant.surface.schedule.invalidated"
  )
}

function shouldRefreshExecutionActivity(
  events: SurfaceClientEventsResult,
  activity: ExecutionActivityViewModel
): boolean {
  const reference = activity.reference
  if (reference === undefined) return false
  return !events.ok ||
    events.gap ||
    events.events.some((event) =>
      event.type === "assistant.surface.command-execution.invalidated" &&
      event.commandExecution?.reference.kind === reference.kind &&
      event.commandExecution.reference.id === reference.id
    )
}

async function readSnapshot(request: {
  readonly options: CreateSurfaceOptions
  readonly now: () => number
  readonly eventStreamId: string | undefined
  readonly eventCursor: number
  readonly eventLimit: number
  readonly homeOptions: CreateSurfaceOptions["homeOptions"]
  readonly operationStatus: OperationStatusViewModel
  readonly commandPreview: CommandPreviewViewModel
  readonly commandExecution: CommandExecutionViewModel
  readonly executionActivity: ExecutionActivityViewModel
  readonly conversation: ConversationViewModel | undefined
  readonly sideQuery: SideQueryViewModel
  readonly plan: PlanViewModel
  readonly goal: GoalViewModel
  readonly team: TeamViewModel | undefined
  readonly workbench: WorkbenchViewModel | undefined
}): Promise<Snapshot> {
  const descriptor = await request.options.client.descriptor()
  const [
    status,
    home,
    settings,
    modelEndpoints,
    commandCatalog,
    teamList,
    sideQuery,
    plan,
    pluginManagement,
    scheduleList
  ] = await Promise.all([
    request.options.client.status(),
    request.options.client.readHome(request.homeOptions),
    request.options.client.readSettings(),
    request.options.client.listModelEndpoints(),
    request.options.client.readAssistantCommands(),
    request.options.client.listTeamConversations({ state: "open", limit: 100 }),
    reconcileSideQuery({
      client: request.options.client,
      previous: request.sideQuery
    }),
    reconcilePlan({
      client: request.options.client,
      previous: request.plan
    }),
    pluginManagementRead({
      client: request.options.client,
      descriptor,
      now: request.now
    }),
    request.options.client.listSchedules()
  ])
  const events = await request.options.client.readSurfaceEvents({
    afterSequence: request.eventCursor,
    ...(request.eventStreamId === undefined
      ? {}
      : { streamId: request.eventStreamId }),
    limit: request.eventLimit
  })
  const executionActivity = shouldRefreshExecutionActivity(
    events,
    request.executionActivity
  )
    ? await refreshExecutionActivity({
        client: request.options.client,
        previous: request.executionActivity,
        now: request.now
      })
    : request.executionActivity
  const eventPosition = nextEventPosition({
    streamId: request.eventStreamId,
    cursor: request.eventCursor,
    events
  })
  const selectedSessionId = status.ok
    ? sessionIdFromSelection(status.value.state.selection)
    : undefined
  const selectedTeamConversationId = status.ok
    ? teamIdFromSelection(status.value.state.selection)
    : undefined
  const [conversationResult, transcriptResult, attachments, workspaceFolders, goal, teamRead] = await Promise.all(
    [
      request.options.client.readTrackedConversationOperation({
        ...(selectedSessionId === undefined ? {} : { sessionId: selectedSessionId }),
        statisticsMode: "cached", includePresentation: false,
      }),
      request.options.client.readSessionTranscript({
        ...(selectedSessionId === undefined ? {} : { sessionId: selectedSessionId }),
        includePresentation: false,
      }),
      request.options.client.readConversationAttachments(
        selectedSessionId === undefined
          ? undefined
          : { sessionId: selectedSessionId }
      ),
      request.options.client.listWorkspaceFolders(
        selectedSessionId === undefined
          ? undefined
          : { sessionId: selectedSessionId }
      ),
      reconcileGoal({
        client: request.options.client,
        previous: request.goal,
        ...(selectedSessionId === undefined ? {} : { sessionId: selectedSessionId })
      }),
      request.options.client.readTeamConversation(
        selectedTeamConversationId === undefined
          ? undefined
          : { conversationId: selectedTeamConversationId, limit: 50 }
      )
    ]
  )
  const team = projectTeamView({
    list: teamList,
    read: teamRead,
    ...(selectedTeamConversationId === undefined
      ? {}
      : { selectedConversationId: selectedTeamConversationId }),
    ...(request.team === undefined ? {} : { previous: request.team })
  })
  const bufferedConversation =
    events.ok &&
    !events.gap &&
    !events.hasMore &&
    request.conversation !== undefined
      ? applyConversationEvents(
          request.conversation,
          events.events
        )
      : request.conversation === undefined
        ? undefined
        : discardTransientAssistantContent(request.conversation)
  const operationConversation =
    normalizeConversationForSelectedSession(
      conversationResult.ok
        ? projectConversationFromResult(
            conversationResult.value,
            bufferedConversation
          )
        : (bufferedConversation ??
            idleConversation(selectedSessionId)),
      selectedSessionId
    )
  const conversation = transcriptResult.ok
    ? applyConversationHistory(
        operationConversation,
        transcriptResult.value
      )
    : operationConversation
  const workbench = normalizeWorkbenchForSelectedSession(
    request.workbench ?? idleWorkbench(selectedSessionId),
    selectedSessionId
  )
  const base = {
    kind: "web.snapshot" as const,
    generatedAt: request.now(),
    descriptor,
    status,
    home,
    settings,
    modelEndpoints,
    commandCatalog,
    pluginManagement,
    scheduleList,
    teamList,
    events,
    ...(eventPosition.streamId === undefined
      ? {}
      : { eventStreamId: eventPosition.streamId }),
    eventCursor: eventPosition.cursor,
    operationStatus: request.operationStatus,
    commandPreview: request.commandPreview,
    commandExecution: request.commandExecution,
    executionActivity,
    conversation: selectedSessionId === undefined ? conversation : { ...conversation, detailsPending: true },
    sideQuery,
    plan,
    goal,
    team,
    attachments,
    workspaceFolders,
    workbench,
    diagnostics: projectDiagnostics({
      descriptor,
      status,
      home,
      settings,
      modelEndpoints,
      commandCatalog,
      pluginManagement,
      scheduleList,
      attachments,
      teamList,
      events
    })
  }
  return {
    ...base,
    view: buildViewModel(base, request.options)
  }
}

async function pluginManagementRead(request: {
  readonly client: CreateSurfaceOptions["client"]
  readonly descriptor: SurfaceClientDescriptorResult
  readonly now: () => number
}): Promise<Snapshot["pluginManagement"]> {
  if (
    !request.descriptor.ok ||
    request.descriptor.value.commands.some(
      ({ command }) => command === SURFACE_COMMANDS.readPluginManagement
    )
  ) {
    return await request.client.readPluginManagement()
  }
  const command = SURFACE_COMMANDS.readPluginManagement
  return {
    ok: true,
    command,
    value: {
      kind: "assistant.plugin-management.unavailable",
      reason: "not_configured",
      message: "Plugin management is unavailable through this Host."
    },
    event: {
      id: "assistant_ui_capability_projection_plugin_management",
      sequence: 0,
      type: "assistant.surface.command_completed",
      command,
      at: request.now()
    }
  }
}

function sessionIdFromSelection(
  selection: import("@wanex/assistant").StateSnapshot["selection"]
): string | undefined {
  return selection?.kind === "session" ? selection.sessionId : undefined
}

function teamIdFromSelection(
  selection: import("@wanex/assistant").StateSnapshot["selection"]
): string | undefined {
  return selection?.kind === "team" ? selection.conversationId : undefined
}

async function dispatchAction(request: {
  readonly previousSnapshot: Snapshot
  readonly options: CreateSurfaceOptions
  readonly action: Action
  readonly actionOptions?: ActionDispatchOptions
  readonly now: () => number
  readonly eventStreamId: string | undefined
  readonly eventCursor: number
  readonly eventLimit: number
  readonly commandPreview: CommandPreviewViewModel
  readonly commandExecution: CommandExecutionViewModel
  readonly executionActivity: ExecutionActivityViewModel
  readonly conversation: ConversationViewModel
  readonly sideQuery: SideQueryViewModel
  readonly plan: PlanViewModel
  readonly goal: GoalViewModel
  readonly team: TeamViewModel
  readonly workbench: WorkbenchViewModel
}): Promise<ActionResult> {
  try {
    const transition = await runSurfaceAction({
      options: request.options,
      action: request.action,
      ...(request.actionOptions === undefined
        ? {}
        : { actionOptions: request.actionOptions }),
      now: request.now,
      commandPreview: request.commandPreview,
      commandExecution: request.commandExecution,
      executionActivity: request.executionActivity,
      conversation: request.conversation,
      sideQuery: request.sideQuery,
      plan: request.plan,
      workbench: request.workbench
    })
    const { dispatched } = transition
    const pluginOutput = projectPluginManagementActionOutput(dispatched)
    const output = pluginOutput ?? projectTypedActionOutput(dispatched)
    if (
      request.action.type === "read-context-compaction" ||
      request.action.type === "compact-context" ||
      request.action.type === "cancel-context-compaction"
    ) {
      return dispatched.envelope.ok && output !== undefined
        ? { ok: true, action: request.action.type, snapshot: request.previousSnapshot, output }
        : { ok: false, action: request.action.type, snapshot: request.previousSnapshot, message: "Context compaction is unavailable" }
    }
    if (request.action.type === "read-team-execution" || request.action.type === "read-group-folders" || request.action.type === "pick-group-folder" || request.action.type === "link-group-folder" || request.action.type === "read-used-memory" || request.action.type === "read-memories" || request.action.type === "list-assistants" || request.action.type === "read-operation-detail" || request.action.type === "read-child-task-detail" || request.action.type === "read-replaced-history" || request.action.type === "read-workspace-change") {
      if (isFailedActionResult(dispatched.envelope)) return { ok: false, action: request.action.type, snapshot: request.previousSnapshot, message: dispatched.envelope.error.message };
      return {
        ok: true,
        action: request.action.type,
        snapshot: request.previousSnapshot,
        ...(output === undefined ? {} : { output })
      }
    }
    let snapshot: Snapshot
    let snapshotRefresh: ActionResult["snapshotRefresh"]
    try {
      snapshot = await readSnapshot({
        options: request.options,
        now: request.now,
        eventStreamId: request.eventStreamId,
        eventCursor: request.eventCursor,
        eventLimit: request.eventLimit,
        homeOptions: request.options.homeOptions,
        operationStatus: transition.operationStatus,
        commandPreview: transition.commandPreview,
        commandExecution: transition.commandExecution,
        executionActivity: transition.executionActivity,
        conversation: transition.conversation,
        sideQuery: transition.sideQuery,
        plan: transition.plan,
        goal: request.goal,
        team: request.team,
        workbench: transition.workbench
      })
    } catch (error) {
      // An acknowledged action and its aggregate readback are separate facts.
      // Retain the acknowledged transition, never repeat the Host command.
      snapshotRefresh = { state: "failed", message: error instanceof Error ? error.message : String(error) }
      const retained = {
        ...request.previousSnapshot,
        operationStatus: transition.operationStatus,
        commandPreview: transition.commandPreview,
        commandExecution: transition.commandExecution,
        executionActivity: transition.executionActivity,
        conversation: transition.conversation,
        sideQuery: transition.sideQuery,
        plan: transition.plan,
        workbench: transition.workbench,
      }
      snapshot = { ...retained, view: buildViewModel(retained, request.options) }
    }
    const refreshEvidence = snapshotRefresh === undefined ? {} : { snapshotRefresh }
    if (
      dispatched.action === "load-earlier-team-history" &&
      dispatched.envelope.ok &&
      request.action.type === "load-earlier-team-history"
    ) {
      const team = mergeEarlierTeamPage({
        current: snapshot.team,
        previous: request.team,
        result: dispatched.envelope.value,
        requestedConversationId: request.action.input.conversationId
      })
      const merged = { ...snapshot, team }
      snapshot = {
        ...merged,
        view: buildViewModel(merged, request.options)
      }
    }
    if (isFailedActionResult(dispatched.envelope)) {
      return {
        ok: false,
        action: request.action.type,
        message: dispatched.envelope.error.message,
        ...refreshEvidence,
        snapshot: withActionDiagnostic(
          snapshot,
          dispatched.envelope.error.message
        )
      }
    }
    const pluginRejection = pluginManagementRejectionMessage(pluginOutput)
    if (pluginRejection !== undefined) {
      return {
        ok: false,
        action: request.action.type,
        message: pluginRejection,
        ...refreshEvidence,
        ...(output === undefined ? {} : { output }),
        snapshot: withActionDiagnostic(snapshot, pluginRejection)
      }
    }
    if (transition.operationStatus.state === "blocked") {
      return {
        ok: false,
        action: request.action.type,
        message: transition.operationStatus.message,
        ...refreshEvidence,
        ...(output === undefined ? {} : { output }),
        snapshot
      }
    }
    return {
      ok: true,
      action: request.action.type,
      ...refreshEvidence,
      ...(output === undefined ? {} : { output }),
      snapshot
    }
  } catch (error) {
    if (request.action.type === "read-team-execution" || request.action.type === "read-group-folders" || request.action.type === "pick-group-folder" || request.action.type === "link-group-folder" || request.action.type === "read-used-memory" || request.action.type === "read-memories" || request.action.type === "list-assistants" || request.action.type === "read-operation-detail" || request.action.type === "read-child-task-detail" || request.action.type === "read-replaced-history") return { ok: false, action: request.action.type, snapshot: request.previousSnapshot, message: "Operation details are unavailable or access has changed." };
    const snapshot = await readSnapshot({
      options: request.options,
      now: request.now,
      eventStreamId: request.eventStreamId,
      eventCursor: request.eventCursor,
      eventLimit: request.eventLimit,
      homeOptions: request.options.homeOptions,
      operationStatus: failedOperationStatus({
        action: request.action.type,
        message: error instanceof Error ? error.message : String(error),
        updatedAt: request.now()
      }),
      commandPreview: request.commandPreview,
      commandExecution: request.commandExecution,
      executionActivity: request.executionActivity,
      conversation: request.conversation,
      sideQuery: request.sideQuery,
      plan: request.plan,
      goal: request.goal,
      team: request.team,
      workbench: request.workbench
    })
    return {
      ok: false,
      action: request.action.type,
      message: error instanceof Error ? error.message : String(error),
      snapshot: withActionDiagnostic(
        snapshot,
        error instanceof Error ? error.message : String(error)
      )
    }
  }
}

function projectTypedActionOutput(
  dispatched: DispatchedAction
): ActionResult["output"] {
  const scheduleOutput = projectScheduleActionOutput(dispatched)
  if (scheduleOutput !== undefined) return scheduleOutput
  const workspaceChangeOutput = projectWorkspaceChangeActionOutput(dispatched)
  if (workspaceChangeOutput !== undefined) return workspaceChangeOutput
  if (!dispatched.envelope.ok) return undefined
  switch (dispatched.action) {
    case "read-operation-detail":
      return { kind: "web.operation-detail", result: dispatched.envelope.value }
    case "read-child-task-detail":
      return { kind: "web.child-task-detail", result: dispatched.envelope.value }
    case "cancel-child-task":
      return { kind: "web.child-task-cancel", result: dispatched.envelope.value }
    case "read-replaced-history":
      return dispatched.envelope.value.kind === "assistant.session-transcript.found"
        ? { kind: "web.replaced-history", result: dispatched.envelope.value }
        : undefined
    case "list-assistants":
    case "save-assistant":
      return { kind: "web.assistant-library", result: dispatched.envelope.value }
    case "read-used-memory":
    case "read-memories":
    case "save-memory":
    case "decide-memory":
    case "configure-memory":
      return { kind: "web.memory", result: dispatched.envelope.value }
    case "read-group-folders":
    case "pick-group-folder":
    case "link-group-folder":
      return { kind: "web.group-folders", result: dispatched.envelope.value }
    case "read-team-execution":
      return { kind: "web.team-execution", result: dispatched.envelope.value }
    case "read-context-compaction":
    case "compact-context":
    case "cancel-context-compaction":
      return { kind: "web.context-compaction", result: dispatched.envelope.value }
    case "submit-team-round":
      return { kind: "web.team-round", result: dispatched.envelope.value }
    default:
      return undefined
  }
}

function nextEventPosition(request: {
  readonly streamId: string | undefined
  readonly cursor: number
  readonly events: Snapshot["events"]
}): { readonly streamId?: string; readonly cursor: number } {
  if (!request.events.ok) {
    return {
      ...(request.streamId === undefined ? {} : { streamId: request.streamId }),
      cursor: request.cursor
    }
  }
  return {
    streamId: request.events.streamId,
    cursor: request.events.latestSequence
  }
}

function discardTransientAssistantContent(
  conversation: Snapshot["conversation"]
): Snapshot["conversation"] {
  const { transientAssistant: _discarded, ...canonical } = conversation
  return canonical
}
