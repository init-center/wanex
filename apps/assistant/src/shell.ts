import { projectConversationPlan } from "./conversation/projection.js";
import { conversationUserInputId } from "./conversation/projection.js";
import { conversationOperationId } from "./conversation/projection.js";
import { turnReference } from "./conversation/tracking.js";
import { createGroupFolders } from "./group-folders.js";
import { createAssistantMemory } from "./memories.js";
import { createAssistantLibrary } from "./assistants.js";
import {
  BACKEND_COMMAND_PORT_COMMANDS,
  BACKEND_INTEGRATION_CONTRACT,
  createBackendShell,
} from "@wanex/assistant/backend";
import type {
  BackendShell,
  BackendCommandPortEnvelope,
  BackendSessionTranscriptReadModel,
} from "@wanex/assistant/backend";
import type {
  CancelTrackedConversationOperationRequest,
  ConversationHistoryReadModel,
  ContinueCapabilityRequestRequest,
  ArchiveSessionRequest,
  HomeOptions,
  HomeReadModel,
  OpenWorkbenchRequest,
  OpenWorkbenchResult,
  QueueGuidedFollowUpRequest,
  SteerTrackedConversationOperationRequest,
  StartSideQueryRequest,
  ReadSessionTranscriptRequest,
  SessionTranscriptReadResult,
  ReadTrackedConversationOperationRequest,
  RenameSessionRequest,
  RegenerateTrackedConversationOperationRequest,
  ResolveTrackedConversationRecoveryRequest,
  RestoreSessionRequest,
  DeleteArchivedSessionRequest,
  ForkSessionRequest,
  SelectSessionRequest,
  SetLayoutRequest,
  SetModeRequest,
  SettingsReadModel,
  Shell,
  ShellOptions,
  ShellStatus,
  StateSnapshot,
  SubmitConversationOperationRequest,
  UpdatePreferencesRequest,
  WorkbenchFailedResult,
} from "./model.js";
import { createNoopStateStore } from "./state/store.js";
import { createConversationEventHub } from "./conversation/events.js";
import { createCommandCatalogEventHub, createCommandExecutionEventHub } from "./commands/events.js";
import {
  cancelTrackedConversationOperation,
  continueCapabilityRequest,
  queueGuidedFollowUp,
  mutateQueuedMessage,
  readTrackedConversationOperation,
  projectCapabilityRequests,
  regenerateTrackedConversationOperation,
  continueTrackedConversationOperation,
  submitConversationOperation,
} from "./conversation/operation.js";
import { steerTrackedConversationOperation } from "./conversation/steering.js";
import { resolveTrackedConversationRecovery } from "./conversation/recovery.js";
import { resolveTrackedConversationApproval } from "./conversation/approval.js";
import {
  copyState,
  createState,
  createStateCoordinator,
  stateSnapshot,
  resolveSessionId,
  selectedSessionId,
  type MutableState,
  type StateCoordinator,
} from "./state/assistant.js";
import {
  dispatchCommandJsonWithPolicy,
  dispatchCommandWithPolicy,
  executeCommandWithPolicy,
  previewCommandInvocationWithPolicy,
} from "./backend/port/policy.js";
import { projectProviderReadiness } from "./provider/readiness.js";
import {
  clearAttachmentDraftsForConversation,
  prepareConversationAttachment,
  readConversationAttachments,
  removeConversationAttachment,
} from "./attachments/service.js";
import { createSideQueryCoordinator } from "./side-query/service.js";
import { createPlanShell } from "./plan/shell.js";
import { createGoalShell } from "./goal/service.js";
import { createTeamConversationService } from "./team/service.js";
import { createAssistantPluginManagementService } from "./plugin-management/service.js";
import { createScheduleService } from "./schedule/service.js";
import { createWorkspaceFolderService } from "./workspace-folders.js";
import type { TeamConversationCommands } from "./team/port.js";
import { reconcileConversationSelection } from "./state/reconciliation.js";
import {
  conversationHistoryCursor,
  conversationHistoryRowId,
  projectProcess,
  parseConversationHistoryCursor,
} from "./conversation/history-row.js";
import { projectConversationTimelineParts } from "./conversation/timeline.js";
import {
  projectForkProvenance,
  projectForkReference,
  projectHistoryState,
  projectQuestionReference,
} from "./conversation/history-reference.js";
import { attachWorkspaceChanges } from "./conversation/workspace-changes.js";
import type { WorkspaceReviewPort } from "./workspace-review.js";
import type { ConversationActivityPresentationPort } from "./conversation/model.js";
import {
  attachConversationActivityMessages,
  attachConversationOperationActivityMessages,
} from "./conversation/activity-localization.js";

const availableLayouts = ["single", "split", "diagnostics"] as const;
const availableModes = ["chat", "workbench", "diagnostics"] as const;
const availableThemes = ["system", "light", "dark"] as const;
const availableDensities = ["comfortable", "compact"] as const;

export async function createShell(options: ShellOptions): Promise<Shell> {
  const conversationAssistants = options.conversationAssistants;
  const documentsExtracted = options.documentExtractor !== undefined;
  const stateStore = options.stateStore ?? createNoopStateStore();
  const loadedState = await stateStore.load();
  const backend = await createBackendShell(options);
  const state = createState(loadedState.found ? loadedState.state : undefined, options.state);
  const stateCoordinator = createStateCoordinator({
    store: stateStore,
    state,
  });
  const conversationEvents = createConversationEventHub({
    backend,
    ...(options.conversationTasks === undefined ? {} : { tasks: options.conversationTasks }),
    ...(options.readAttentionTarget === undefined
      ? {}
      : { readAttentionTarget: options.readAttentionTarget }),
  });
  const commandCatalogEvents = createCommandCatalogEventHub({
    ...(options.extensions?.source === undefined ? {} : { source: options.extensions.source }),
  });
  const commandExecutionEvents = createCommandExecutionEventHub({
    ...(options.assistantCommands?.executionInvalidations === undefined
      ? {}
      : { source: options.assistantCommands.executionInvalidations }),
  });
  const sideQueries = createSideQueryCoordinator({
    backend,
    state,
  });
  const plans = createPlanShell({
    ...(options.conversationAssistants === undefined ? {} : { assistants: options.conversationAssistants }),
    backend,
    state: stateCoordinator,
  });
  const goals = createGoalShell({ backend, state, coordinator: stateCoordinator, ...(options.conversationAssistants === undefined ? {} : { assistants: options.conversationAssistants }) });
  const teams = createTeamConversationService({
    state: stateCoordinator,
    ...(options.teamConversations === undefined ? {} : { port: options.teamConversations }),
  });
  const pluginManagement = createAssistantPluginManagementService({
    ...(options.pluginManagement === undefined ? {} : { port: options.pluginManagement }),
  });
  const schedules = createScheduleService({
    ...(options.schedules === undefined ? {} : { port: options.schedules }),
  });
  const workspaceFolders = createWorkspaceFolderService({
    state: stateCoordinator,
    ...(options.workspaceFolders === undefined ? {} : { port: options.workspaceFolders }),
  });

  const unsubscribePredictions = conversationEvents.subscribeConversationEvents((event) => {
    if (
      event.kind === "assistant.conversation.assistant-part-delta" ||
      event.cause === "queue_changed"
    )
      options.composerPredictions?.invalidate(event.sessionId);
  });

  async function withConversationAssistant<
    T extends
      | import("./conversation/model.js").SubmitConversationOperationResult
      | import("./conversation/model.js").ReadTrackedConversationOperationResult,
  >(result: T, turnId?: string): Promise<T> {
    if (
      (conversationAssistants === undefined && options.conversationTasks === undefined) ||
      result.kind !== "assistant.conversation-operation.found"
    )
      return result;
    const reference = state.trackedConversationOperations[result.operation.sessionId];
    const exactTurn =
      turnId ??
      (reference && conversationOperationId(reference) === result.operation.operationId
        ? reference.turnId
        : undefined);
    if (exactTurn === undefined) return result;
    const referenceForRead = { sessionId: result.operation.sessionId, turnId: exactTurn };
    const [selection, childTasks] = await Promise.all([
      conversationAssistants?.read(referenceForRead),
      options.conversationTasks?.read(referenceForRead),
    ]);
    const assistant = selection?.assistant;
    const additions = {
      ...(assistant ? { assistant } : {}),
      ...(childTasks?.length ? { childTasks } : {}),
    };
    return {
      ...result,
      operation: {
        ...result.operation,
        ...additions,
        transcript: {
          ...result.operation.transcript,
          rows: result.operation.transcript.rows.map((row) =>
            row.role === "assistant" ? { ...row, ...additions } : row,
          ),
        },
      },
    };
  }

  return {
    ...(options.sessionTitles === undefined ? {} : { sessionTitles: options.sessionTitles }),
    async requestComposerPrediction(input) {
      const absent = {
        kind: "assistant.composer-prediction" as const,
        operationId: input.operationId,
        text: null,
      };
      if (
        !state.preferences.composerPredictions ||
        selectedSessionId(state) !== input.sessionId ||
        options.composerPredictions === undefined
      )
        return absent;
      const reference = state.trackedConversationOperations[input.sessionId];
      if (reference === undefined || conversationOperationId(reference) !== input.operationId)
        return absent;
      const current = await backend.commands.readConversationOperation(reference);
      if (
        current.kind !== "found" ||
        current.operation.state !== "succeeded" ||
        !state.preferences.composerPredictions
      )
        return absent;
      const result = await options.composerPredictions.request({
        ...input,
        turnId: reference.turnId,
      });
      return selectedSessionId(state) !== input.sessionId || !state.preferences.composerPredictions
        ? absent
        : result;
    },
    cancelComposerPrediction(input) {
      options.composerPredictions?.cancel(input.requestId);
      return { kind: "assistant.composer-prediction.canceled" };
    },
    ...(options.workspaceReview === undefined ? {} : { workspaceReview: options.workspaceReview }),
    ...(options.operationDetails === undefined
      ? {}
      : { operationDetails: options.operationDetails }),
    workspaceFolders,
    commandCatalogEvents,
    commandExecutionEvents,
    events: conversationEvents,
    sideQueryEvents: sideQueries.events,
    planEvents: plans.events,
    goalEvents: goals.events,
    teamEvents: teams.events,
    contextCompaction: options.contextCompaction ?? {
      async read({ sessionId }) { return { kind: "assistant.context-compaction", sessionId, state: "idle", canCompact: false, reason: "unavailable" }; },
      async compact({ sessionId }) { return { kind: "assistant.context-compaction", sessionId, state: "idle", canCompact: false, reason: "unavailable" }; },
      async cancel({ sessionId }) { return { kind: "assistant.context-compaction", sessionId, state: "idle", canCompact: false, reason: "unavailable" }; },
    },
    groupFolders: createGroupFolders(options.groupFolders),
    assistants: createAssistantLibrary(options.assistants),
    memory: createAssistantMemory(options.memory),
    teamConversations: teams.commands,
    pluginManagementEvents: pluginManagement.events,
    pluginManagement: pluginManagement.commands,
    scheduleEvents: schedules.events,
    schedules: schedules.commands,
    trustedResources: {
      ingestResource: backend.commands.ingestResource,
      readResource: backend.commands.readResource,
      readResourceContent: backend.commands.readResourceContent,
    },
    trustedExecution: backend.trustedExecution,
    status() {
      return {
        kind: "assistant.status",
        disposed: backend.status().disposed,
        state: stateSnapshot(state),
        assistant: backend.status(),
        integrationContractKind: BACKEND_INTEGRATION_CONTRACT.kind,
      };
    },
    async readHome(options) {
      const home = await readHome(
        backend,
        stateCoordinator,
        teams.commands,
        options,
        documentsExtracted,
      );
      return {
        ...home,
        ...(conversationAssistants === undefined || home.state.selection?.kind === "team"
          ? {}
          : {
              conversationAssistant: await conversationAssistants.read(
                selectedSessionId(state) === undefined
                  ? {}
                  : { sessionId: selectedSessionId(state)! },
              ),
            }),
      };
    },
    readSettings() {
      return readSettings(backend, state);
    },
    async selectSession(request) {
      if (selectedSessionId(state) !== request.sessionId) options.composerPredictions?.invalidate();
      const sessionId = normalizeRequiredString(request.sessionId, "sessionId");
      const session = await backend.commands.readSession({ sessionId });
      if (session.kind === "wanex-app.session.missing") {
        throw new Error(`session does not exist: ${sessionId}`);
      }
      if (session.session.status !== "active") {
        throw new Error(`session is archived: ${sessionId}`);
      }
      return await stateCoordinator.mutate(async (current) => {
        const next = copyState(current);
        next.selection = { kind: "session", sessionId };
        delete next.selectedPlanProposalId;
        return {
          value: stateSnapshot(next),
          next,
        };
      });
    },
    async searchSessions(request) {
      return await backend.commands.searchSessions(request);
    },
    async readUsageSummary(request) {
      return await backend.commands.readUsageSummary(request);
    },
    async renameSession(request: RenameSessionRequest) {
      options.sessionTitles?.cancel(request.sessionId);
      return await backend.commands.renameSession(request);
    },
    async archiveSession(request: ArchiveSessionRequest) {
      options.sessionTitles?.cancel(request.sessionId);
      const session = await backend.commands.archiveSession(request);
      if (selectedSessionId(stateCoordinator.state) === request.sessionId) {
        await stateCoordinator.mutate(async (current) => {
          const next = copyState(current);
          delete next.selection;
          delete next.selectedPlanProposalId;
          next.mode = "chat";
          return { value: undefined, next };
        });
      }
      return session;
    },
    async deleteArchivedSession(request: DeleteArchivedSessionRequest) {
      return await stateCoordinator.mutate(async (current) => {
        const value = await backend.commands.deleteArchivedSession(request);
        const id = request.sessionId;
        const pinnedSessions = current.preferences.pinnedSessions;
        if (current.trackedConversationOperations[id] === undefined &&
            current.conversationAttachmentDrafts[id] === undefined &&
            !pinnedSessions?.includes(id) && selectedSessionId(current) !== id) return { value };
        const withoutDrafts = clearAttachmentDraftsForConversation(current, id);
        const next = withoutDrafts === current ? copyState(current) : withoutDrafts;
        delete next.trackedConversationOperations[id];
        if (pinnedSessions?.includes(id)) next.preferences = { ...next.preferences, pinnedSessions: pinnedSessions.filter(sessionId => sessionId !== id) };
        if (selectedSessionId(next) === id) {
          delete next.selection;
          delete next.selectedPlanProposalId;
          next.mode = "chat";
        }
        return { value, next };
      });
    },
    async restoreSession(request: RestoreSessionRequest) {
      return await backend.commands.restoreSession(request);
    },
    async forkSession(request: ForkSessionRequest) {
      options.composerPredictions?.invalidate(request.sessionId);
      let throughMessageId: string | undefined;
      if (request.cursor !== undefined) {
        const sequence = parseConversationHistoryCursor(request.sessionId, request.cursor) - 1;
        const exact = await backend.commands.readSessionTranscript({
          sessionId: request.sessionId,
          atSequence: sequence,
          includeSuperseded: false,
        });
        const match = exact.rows.find(
          (row) => row.kind === "message" && row.sequence === sequence && !row.superseded,
        );
        if (match === undefined) {
          throw new Error("The selected branch point is no longer available. Refresh and try again.");
        }
        throughMessageId = match.recordId;
      }
      const idempotencyKey = request.idempotencyKey ?? `fork_${globalThis.crypto.randomUUID()}`;
      const receipt = await backend.commands.forkSession({
        sourceSessionId: request.sessionId,
        ...(throughMessageId === undefined ? {} : { throughMessageId }),
        idempotencyKey,
        ...(request.title === undefined ? {} : { title: request.title }),
      });
      let inheritedFolderCount = 0;
      if (
        (request.inheritWorkspaceFolders === "read" ||
          request.inheritWorkspaceFolders === "same") &&
        options.workspaceFolders?.inheritFolders !== undefined
      ) {
        const inherited = await options.workspaceFolders.inheritFolders({
          sourceSessionId: request.sessionId,
          targetSessionId: receipt.session.sessionId,
          mode: request.inheritWorkspaceFolders,
          idempotencyKey: `fork_folders:${idempotencyKey}`,
        });
        inheritedFolderCount = inherited.length;
      }
      const state = await stateCoordinator.mutate(async (current) => {
        const next = copyState(current);
        next.selection = { kind: "session", sessionId: receipt.session.sessionId };
        delete next.selectedPlanProposalId;
        next.mode = "chat";
        return { value: stateSnapshot(next), next };
      });
      return {
        kind: "assistant.session.forked" as const,
        session: receipt.session,
        fork: projectForkProvenance(receipt.fork),
        copiedMessageCount: receipt.copiedMessageCount,
        repeated: receipt.repeated,
        inheritedFolderCount,
        state,
      };
    },
    async startNewConversation() {
      options.composerPredictions?.invalidate();
      return await stateCoordinator.mutate(async (current) => {
        const next = copyState(current);
        delete next.selection;
        delete next.selectedPlanProposalId;
        next.mode = "chat";
        return {
          value: stateSnapshot(next),
          next,
        };
      });
    },
    async setLayout(request) {
      return await stateCoordinator.mutate(async (current) => {
        const next = {
          ...copyState(current),
          layout: request.layout,
        };
        return { value: stateSnapshot(next), next };
      });
    },
    async setMode(request) {
      return await stateCoordinator.mutate(async (current) => {
        const next = { ...copyState(current), mode: request.mode };
        return { value: stateSnapshot(next), next };
      });
    },
    async updatePreferences(request) {
      if (request.preferences.composerPredictions === false)
        options.composerPredictions?.invalidate();
      return await stateCoordinator.mutate(async (current) => {
        const merged: Record<string, unknown> = {
          ...current.preferences,
          ...request.preferences,
        };
        if (request.preferences.workbenchPanelWidth === null) {
          delete merged.workbenchPanelWidth;
        }
        if (request.preferences.monthlyBudgetUsd === null) {
          delete merged.monthlyBudgetUsd;
        }
        const next = {
          ...copyState(current),
          preferences: merged as unknown as typeof current.preferences,
        };
        return { value: stateSnapshot(next), next };
      });
    },
    modelEndpoints: {
      listProviderConnections: backend.commands.listProviderConnections,
      readProviderModels: backend.commands.readProviderModels,
      readModelPurposes: backend.commands.readModelPurposes,
      setModelPurpose: backend.commands.setModelPurpose,
      readActiveModelEndpoint: backend.commands.readActiveModelEndpoint,
      setActiveModelEndpoint: async (request) => {
        options.composerPredictions?.invalidate();
        return backend.commands.setActiveModelEndpoint(request);
      },
      upsertModelEndpoint: backend.commands.upsertModelEndpoint,
      replaceConnectedModelEndpoints: backend.commands.replaceConnectedModelEndpoints,
      removeModelEndpointConnection: backend.commands.removeModelEndpointConnection,
      upsertSiblingModelEndpoint: backend.commands.upsertSiblingModelEndpoint,
      readModelEndpoint: backend.commands.readModelEndpoint,
      listModelEndpoints: backend.commands.listModelEndpoints,
      setImageUnderstandingEndpoint: backend.commands.setImageUnderstandingEndpoint,
    },
    modelCapabilities: {
      listModelCapabilityRoutes: backend.commands.listModelCapabilityRoutes,
      setModelCapabilityRoute: backend.commands.setModelCapabilityRoute,
      clearModelCapabilityRoute: backend.commands.clearModelCapabilityRoute,
      readModelCapabilityReadiness: backend.commands.readModelCapabilityReadiness,
    },
    readAssistantCommands() {
      return backend.commands.readAssistantCommands();
    },
    async dispatchAssistantCommand(request) {
      return await dispatchCommandWithPolicy({
        backend,
        command: request,
      });
    },
    async dispatchAssistantCommandJson(body) {
      return await dispatchCommandJsonWithPolicy({
        backend,
        body,
      });
    },
    async previewAssistantCommandInvocation(request) {
      return await previewCommandInvocationWithPolicy({
        backend,
        request,
      });
    },
    async executeAssistantCommand(request) {
      return await executeCommandWithPolicy({
        backend,
        command: request,
      });
    },
    async readExecutionReference(request) {
      return await backend.commands.readExecutionReference(request);
    },
    async openWorkbench(request) {
      return await openWorkbench(backend, stateCoordinator, request);
    },
    async readSessionTranscript(request) {
      return await readSessionTranscript(
        backend,
        state,
        options.workspaceReview,
        options.activityPresentation,
        request,
        conversationAssistants,
        options.conversationTasks,
      );
    },
    async prepareConversationAttachment(request) {
      return await prepareConversationAttachment({
        backend,
        state: stateCoordinator,
        input: request,
      });
    },
    readConversationAttachments(request = {}) {
      return readConversationAttachments({
        state,
        input: request,
      });
    },
    async removeConversationAttachment(request) {
      return await removeConversationAttachment({
        state: stateCoordinator,
        input: request,
      });
    },
    async submitConversationOperation(request) {
      options.composerPredictions?.invalidate(request.sessionId);
      const result = await submitConversationOperation({
        ...(options.conversationAssistants === undefined
          ? {}
          : { assistants: options.conversationAssistants }),
        ...(documentsExtracted ? { documentsExtracted: true } : {}),
        backend,
        state: stateCoordinator,
        input: request,
      });
      return await withConversationAssistant(result);
    },
    async mutateQueuedMessage(input) {
      const result = await mutateQueuedMessage({ backend, state: stateCoordinator, input });
      return { ...result, conversation: await withConversationAssistant(result.conversation) };
    },
    async queueGuidedFollowUp(request: QueueGuidedFollowUpRequest) {
      return await withConversationAssistant(
        await queueGuidedFollowUp({
          backend,
          state: stateCoordinator,
          input: request,
          ...(documentsExtracted ? { documentsExtracted: true } : {}),
          ...(conversationAssistants === undefined ? {} : { assistants: conversationAssistants }),
        }),
      );
    },
    async steerTrackedConversationOperation(request: SteerTrackedConversationOperationRequest) {
      return await withConversationAssistant(
        await steerTrackedConversationOperation({
          backend,
          state: stateCoordinator,
          input: request,
        }),
      );
    },
    async startSideQuery(request: StartSideQueryRequest) {
      return await sideQueries.start(request);
    },
    readSideQuery(request) {
      return sideQueries.read(request);
    },
    async cancelSideQuery(request) {
      return await sideQueries.cancel(request);
    },
    async dismissSideQuery(request) {
      return await sideQueries.dismiss(request);
    },
    ...plans.commands,
    async readGoal(request) {
      return await goals.read(request);
    },
    async startGoal(request) {
      return await goals.start(request);
    },
    async pauseGoal(request) {
      return await goals.pause(request);
    },
    async resumeGoal(request) {
      return await goals.resume(request);
    },
    async cancelGoal(request) {
      return await goals.cancel(request);
    },
    async readTrackedConversationOperation(request = {}) {
      const result = await readTrackedConversationOperation({
        ...(options.workspaceReview === undefined
          ? {}
          : { workspaceReview: options.workspaceReview }),
        backend,
        state: stateCoordinator,
        input: request,
      });
      if (result.kind !== "assistant.conversation-operation.found") return result;
      const exact =
        request.turnId === undefined
          ? undefined
          : (
              await backend.commands.readConversationQueue({
                sessionId: result.operation.sessionId,
                lookupTurnId: request.turnId,
              })
            ).lookup;
      if (request.turnId !== undefined && exact === undefined)
        throw new Error("Requested conversation execution is unavailable");
      const reference =
        exact === undefined
          ? state.trackedConversationOperations[result.operation.sessionId]
          : turnReference(exact.turn);
      // Identity and delegated progress are core conversation content. Only
      // tool/file presentation can wait until the first readable frame.
      if (request.includePresentation === false) return await withConversationAssistant(result, reference?.turnId);
      const [authored, operation] = await Promise.all([
        withConversationAssistant(result, reference?.turnId),
        attachConversationOperationActivityMessages(result.operation, reference, options.activityPresentation),
      ]);
      return {
        ...authored,
        operation: {
          ...operation,
          ...(authored.operation.assistant ? { assistant: authored.operation.assistant } : {}),
          ...(authored.operation.childTasks ? { childTasks: authored.operation.childTasks } : {}),
          transcript: { ...operation.transcript, rows: operation.transcript.rows.map((row, index) => {
            const author = authored.operation.transcript.rows[index];
            return { ...row, ...(author?.assistant ? { assistant: author.assistant } : {}), ...(author?.childTasks ? { childTasks: author.childTasks } : {}) };
          }) },
        },
      };
    },
    async cancelTrackedConversationOperation(request) {
      const result = await cancelTrackedConversationOperation({
        backend,
        state,
        input: request,
      });
      return { ...result, operation: await withConversationAssistant(result.operation) };
    },
    async readChildTaskDetail(request) {
      if (options.conversationTasks?.readDetail === undefined) {
        return { kind: "assistant.child-task.missing", taskId: request.taskId };
      }
      return await options.conversationTasks.readDetail(request);
    },
    async cancelChildTask(request) {
      if (options.conversationTasks?.resolveCancelTarget === undefined) {
        return { kind: "assistant.child-task.cancel", taskId: request.taskId, status: "missing" };
      }
      const target = await options.conversationTasks.resolveCancelTarget({
        sessionId: request.sessionId,
        taskId: request.taskId,
      });
      if (target === undefined) {
        return { kind: "assistant.child-task.cancel", taskId: request.taskId, status: "missing" };
      }
      const receipt = await backend.commands.cancelConversationOperation({
        ...target,
        reason: request.reason?.trim() || "Cancelled by user",
      });
      return {
        kind: "assistant.child-task.cancel",
        taskId: request.taskId,
        status: receipt.status,
      };
    },
    async regenerateTrackedConversationOperation(request) {
      return await withConversationAssistant(
        await regenerateTrackedConversationOperation({
          backend,
          state: stateCoordinator,
          input: request,
          ...(conversationAssistants === undefined ? {} : { assistants: conversationAssistants }),
        }),
      );
    },
    async continueTrackedConversationOperation(request) {
      return await withConversationAssistant(
        await continueTrackedConversationOperation({
          backend,
          state: stateCoordinator,
          input: request,
          ...(conversationAssistants === undefined ? {} : { assistants: conversationAssistants }),
        }),
      );
    },
    async continueCapabilityRequest(request: ContinueCapabilityRequestRequest) {
      return await withConversationAssistant(
        await continueCapabilityRequest({
          backend,
          state: stateCoordinator,
          input: request,
          ...(conversationAssistants === undefined ? {} : { assistants: conversationAssistants }),
        }),
      );
    },
    async resolveTrackedConversationRecovery(request: ResolveTrackedConversationRecoveryRequest) {
      const result = await resolveTrackedConversationRecovery({
        backend,
        state: stateCoordinator,
        input: request,
      });
      return result.kind !== "assistant.conversation-recovery.resolved"
        ? result
        : { ...result, operation: await withConversationAssistant(result.operation) };
    },
    async answerConversationUserInput(request) {
      const reference = stateCoordinator.state.trackedConversationOperations[request.sessionId];
      if (!reference) throw new Error("Question is no longer available");
      const source = await backend.commands.readConversationOperation(reference);
      if (source.kind !== "found") throw new Error("Question is no longer available");
      const execution = source.operation.userInputs?.find(item =>
        conversationUserInputId(reference, item.requestId) === request.requestId);
      if (!execution) throw new Error("Question is no longer available");
      await backend.commands.answerConversationUserInput({ ...reference, executionId: execution.requestId, response: request.response });
      return await readTrackedConversationOperation({ backend, state: stateCoordinator, input: { sessionId: request.sessionId } });
    },
    async resolveTrackedConversationApproval(request) {
      const result = await resolveTrackedConversationApproval({
        backend,
        state: stateCoordinator,
        input: request,
        ...(options.workspaceFolders?.runApproval === undefined
          ? {}
          : { runApproval: options.workspaceFolders.runApproval }),
        ...(options.rememberApprovalRule === undefined
          ? {}
          : { rememberApprovalRule: options.rememberApprovalRule }),
      });
      return result.kind !== "assistant.conversation-approval.resolved"
        ? result
        : { ...result, operation: await withConversationAssistant(result.operation) };
    },
    async dispose() {
      await options.sessionTitles?.close();
      unsubscribePredictions();
      options.composerPredictions?.invalidate();
      commandCatalogEvents.dispose();
      commandExecutionEvents.dispose();
      await conversationEvents.dispose();
      await sideQueries.dispose();
      await plans.dispose();
      await goals.dispose();
      teams.dispose();
      pluginManagement.dispose();
      schedules.dispose();
      await backend.dispose();
    },
  };
}

async function readHome(
  backend: BackendShell,
  state: StateCoordinator,
  teams: TeamConversationCommands,
  options?: HomeOptions,
  documentsExtracted = false,
): Promise<HomeReadModel> {
  await reconcileConversationSelection({ backend, state, teams });
  const [assistant, modelEndpoints] = await Promise.all([
    backend.commands.readAssistantOverview(options?.overview),
    backend.commands.listModelEndpoints(),
  ]);
  return {
    kind: "assistant.home",
    state: stateSnapshot(state.state),
    assistant,
    providerReadiness: projectProviderReadiness(
      modelEndpoints,
      documentsExtracted ? { documentsExtracted: true } : undefined,
    ),
    integration: BACKEND_INTEGRATION_CONTRACT,
    rendererBoundary: BACKEND_INTEGRATION_CONTRACT.rendererBoundary,
    commandPort: {
      adapter: "app-owned-command-port",
      commandCount: Object.keys(BACKEND_COMMAND_PORT_COMMANDS).length,
    },
  };
}

function readSettings(backend: BackendShell, state: MutableState): SettingsReadModel {
  const assistant = backend.status();
  const rendererBoundary = BACKEND_INTEGRATION_CONTRACT.rendererBoundary;
  return {
    kind: "assistant.settings",
    state: stateSnapshot(state),
    profile: {
      ...(assistant.activeModelEndpointId === undefined
        ? {}
        : { activeModelEndpointId: assistant.activeModelEndpointId }),
      agentContextConfigured: assistant.agentContext.configured,
      agentContextRevision: assistant.agentContext.revision,
    },
    renderer: {
      layout: state.layout,
      mode: state.mode,
      preferences: { ...state.preferences },
      availableLayouts,
      availableModes,
      availableThemes,
      availableDensities,
    },
    privacy: {
      exposesStorePath: false,
      exposesServiceBinaryPath: false,
      exposesSecrets: false,
    },
    integration: {
      rendererCalls: rendererBoundary.rendererCalls,
      rendererMayOpenStorage: false,
      rendererMayReceiveStorePath: false,
      rendererMayReceiveServiceBinaryPath: false,
    },
  };
}

async function openWorkbench(
  backend: BackendShell,
  state: StateCoordinator,
  request?: OpenWorkbenchRequest,
): Promise<OpenWorkbenchResult> {
  const sessionId = resolveSessionId(state.state, request?.sessionId);
  if (sessionId === undefined) {
    return noSession();
  }
  await state.mutate(async (current) => {
    const next = copyState(current);
    next.selection = { kind: "session", sessionId };
    return { value: undefined, next };
  });
  const envelope = await backend.dispatch({
    command: BACKEND_COMMAND_PORT_COMMANDS.readAssistantWorkbench,
    input: { sessionId },
  });
  if (!envelope.ok) {
    return failedWorkbench(sessionId, envelope);
  }
  return {
    kind: "assistant.workbench.opened",
    sessionId,
    workbench: envelope.value as OpenWorkbenchResult extends {
      readonly workbench: infer T;
    }
      ? T
      : never,
  };
}

async function readSessionTranscript(
  backend: BackendShell,
  state: MutableState,
  workspaceReview: WorkspaceReviewPort | undefined,
  activityPresentation: ConversationActivityPresentationPort | undefined,
  request?: ReadSessionTranscriptRequest,
  assistants?: import("./assistants.js").ConversationAssistantPort,
  tasks?: import("./conversation/tasks.js").ConversationTaskPort,
): Promise<SessionTranscriptReadResult> {
  const sessionId = resolveSessionId(state, request?.sessionId);
  if (sessionId === undefined) {
    return {
      kind: "assistant.session-transcript.no-session",
      message: "select a session before reading its transcript",
    };
  }
  const transcript = await backend.commands.readSessionTranscript({
    sessionId,
    ...(request?.includeSuperseded === undefined
      ? {}
      : { includeSuperseded: request.includeSuperseded }),
    ...(request?.cursor === undefined
      ? {}
      : {
          beforeSequence: parseConversationHistoryCursor(sessionId, request.cursor),
        }),
    ...(request?.limit === undefined ? {} : { limit: request.limit }),
  });
  const projected = projectConversationHistory(transcript);
  if (request?.includePresentation === false) return {
    kind: "assistant.session-transcript.found", sessionId, transcript: projected,
  };
  const authors = new Map<string, import("./assistants.js").AssistantSummary | null>();
  const tasksByTurn = new Map<
    string,
    readonly import("./conversation/tasks.js").ConversationTask[]
  >();
  const turnIds = [
    ...new Set(
      transcript.rows
        .filter((row) => row.role === "assistant" && row.turnId !== undefined)
        .map((row) => row.turnId!),
    ),
  ];
  const [changedHistory, localizedHistory] = await Promise.all([
    attachWorkspaceChanges(projected, transcript, workspaceReview),
    attachConversationActivityMessages(sessionId, projected, activityPresentation),
    (async () => {
      if (turnIds.length === 0) return;
      const [assistantSelections, taskGroups] = await Promise.all([
        assistants?.readMany
          ? assistants.readMany({ sessionId, turnIds })
          : assistants
            ? Promise.all(
                turnIds.map(async (turnId) => [turnId, await assistants.read({ sessionId, turnId })] as const),
              ).then((entries) => new Map(entries))
            : undefined,
        tasks?.readMany
          ? tasks.readMany({ sessionId, turnIds })
          : tasks
            ? Promise.all(
                turnIds.map(async (turnId) => [turnId, await tasks.read({ sessionId, turnId })] as const),
              ).then((entries) => new Map(entries))
            : undefined,
      ]);
      if (assistantSelections) {
        for (const [turnId, selection] of assistantSelections) {
          authors.set(turnId, selection.assistant);
        }
      }
      if (taskGroups) {
        for (const [turnId, childTasks] of taskGroups) {
          if (childTasks.length) tasksByTurn.set(turnId, childTasks);
        }
      }
    })(),
  ]);
  const sourceById = new Map(
    transcript.rows.map((row) => [conversationHistoryRowId(sessionId, row), row]),
  );
  const changesById = new Map(changedHistory.rows.map(row => [row.id, row.workspaceChanges]));
  const history = {
    ...localizedHistory,
    rows: localizedHistory.rows.map((row) => {
      const turnId = sourceById.get(row.id)?.turnId;
      const assistant = turnId === undefined ? undefined : authors.get(turnId);
      const childTasks = turnId === undefined ? undefined : tasksByTurn.get(turnId);
      const workspaceChanges = changesById.get(row.id);
      return row.role === "assistant"
        ? { ...row, ...(workspaceChanges ? { workspaceChanges } : {}), ...(assistant ? { assistant } : {}), ...(childTasks ? { childTasks } : {}) }
        : row;
    }),
  };
  return {
    kind: "assistant.session-transcript.found",
    sessionId,
    transcript: history,
  };
}

function projectConversationHistory(
  transcript: BackendSessionTranscriptReadModel,
): ConversationHistoryReadModel {
  const rows = transcript.rows.filter(
    (row) => !(row.role === "user" && row.regeneratesTurnId !== undefined),
  );
  const timelineParts = projectConversationTimelineParts(transcript.sessionId, rows);
  const forkProvenance =
    transcript.history?.fork === undefined
      ? undefined
      : projectForkProvenance(transcript.history.fork);
  const branchesByMessageId = new Map<
    string,
    import("./conversation/model.js").ConversationBranchLink[]
  >();
  for (const child of transcript.history?.childForks ?? []) {
    const existing = branchesByMessageId.get(child.sourceMessageId) ?? [];
    existing.push({
      sessionId: child.sessionId,
      ...(child.title === undefined ? {} : { title: child.title }),
      status: child.status,
      createdAt: child.createdAt,
    });
    branchesByMessageId.set(child.sourceMessageId, existing);
  }
  const projectedRows = rows.flatMap((row, rowIndex) => {
    const parts = row.presentation !== undefined ? [] : timelineParts[rowIndex] ?? [];
    const capabilityRequests = projectCapabilityRequests(row.parts);
    if (parts.length === 0 && capabilityRequests.length === 0 && row.presentation === undefined) return [];
    const editSource = projectQuestionReference(transcript.sessionId, row);
    const forkSource = projectForkReference(transcript.sessionId, row);
    const forkOrigin =
      forkProvenance !== undefined &&
      row.kind === "message" &&
      row.sequence === forkProvenance.forkedMessageCount
        ? forkProvenance
        : undefined;
    const branches = row.kind === "message" ? branchesByMessageId.get(row.recordId) : undefined;
    return [
      {
        ...(row.presentation === undefined ? {} : { presentation: row.presentation }),
        ...(editSource === undefined ? {} : { editSource }),
        ...(forkSource === undefined ? {} : { forkSource }),
        ...(forkOrigin === undefined ? {} : { forkOrigin }),
        ...(branches === undefined || branches.length === 0 ? {} : { branches }),
        ...(row.superseded === undefined ? {} : { superseded: row.superseded }),
        ...(row.plan === undefined ? {} : { plan: projectConversationPlan(transcript.sessionId, row.plan) }),
        id: conversationHistoryRowId(transcript.sessionId, row),
        ...(row.kind === "message" && row.sequence !== undefined ? { sequence: row.sequence } : {}),
        kind: row.kind,
        role: row.role,
        status: row.status,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
        ...projectProcess(transcript.sessionId, row.process),
        parts,
        capabilityRequests,
      },
    ];
  });
  return {
    ...(transcript.history === undefined
      ? {}
      : { history: projectHistoryState(transcript.history) }),
    sessionId: transcript.sessionId,
    page: {
      limit: transcript.page.limit,
      hasMore: transcript.page.hasMore,
      ...(transcript.page.nextBeforeSequence === undefined
        ? {}
        : {
            nextCursor: conversationHistoryCursor(
              transcript.sessionId,
              transcript.page.nextBeforeSequence,
            ),
          }),
      liveRowsTruncated: transcript.page.liveInputsTruncated,
    },
    rows: projectedRows,
  };
}

function failedWorkbench(
  sessionId: string,
  envelope: BackendCommandPortEnvelope,
): WorkbenchFailedResult {
  if (envelope.ok) {
    throw new Error("expected failed workbench envelope");
  }
  return {
    kind: "assistant.workbench.failed",
    sessionId,
    error: envelope.error,
  };
}

function noSession(): OpenWorkbenchResult {
  return {
    kind: "assistant.workbench.no-session",
    message: "select a session before opening the workbench",
  };
}

function normalizeRequiredString(value: string, name: string): string {
  if (value.trim().length === 0) {
    throw new Error(`${name} must not be empty`);
  }
  return value;
}
