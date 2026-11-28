import { useCallback, useRef, useState, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import type { ForkSessionWorkspaceFoldersMode } from "@wanex/assistant";
import { summarizeAssistant } from "@wanex/assistant/assistants";
import type { MemoryScope } from "@wanex/assistant/memories";
import type { Action, Snapshot } from "../../application/model.js";
import type { AppProps, Client } from "../../client/contracts.js";
import type { useAppTranslation } from "../../i18n/provider.js";
import type { AssistantDraft } from "../composer/assistant-model.js";
import type { DispatchAction, DispatchActionResult } from "../shared/action.js";
import { requestKey } from "../shared/request-key.js";
import type { ForkToastState, PendingForkState } from "./shell-overlays.js";
import { createRequestId, inFlightActionKey, isTeamFailurePresented } from "./shell-helpers.js";

export interface UseShellActionsOptions {
  readonly client: Client;
  readonly lifetime: { readonly active: boolean };
  readonly snapshot: Snapshot | undefined;
  readonly connectionUnavailable: boolean;
  readonly showSettings: boolean;
  readonly drafts: NonNullable<AppProps["drafts"]>;
  readonly draftKey: string;
  readonly draftSession: MutableRefObject<string | undefined>;
  readonly draftRevision: MutableRefObject<number>;
  readonly renderDraft: Dispatch<SetStateAction<number>>;
  readonly assistantDrafts: ReadonlyMap<string, AssistantDraft>;
  readonly setAssistantDrafts: Dispatch<SetStateAction<ReadonlyMap<string, AssistantDraft>>>;
  readonly workflowDrafts: NonNullable<AppProps["workflowDrafts"]>;
  readonly modeScope: string;
  readonly renderWorkflowDrafts: Dispatch<SetStateAction<number>>;
  readonly beginSnapshotRequest: () => number;
  readonly adoptSnapshot: (snapshot: Snapshot, generation: number) => void;
  readonly reportRefreshFailure: (message: string, generation: number) => void;
  readonly appearanceTransition: (
    commit: () => void,
    origin: DOMRect,
    dark: boolean,
  ) => Promise<void>;
  readonly onPredictionAdmission: (snapshot: Snapshot) => void;
  readonly notifyMemoryChange: (scope: MemoryScope) => void;
  readonly setError: (message: string | undefined) => void;
  readonly clearNavigationLayers: () => void;
  readonly t: ReturnType<typeof useAppTranslation<"shell">>["t"];
  readonly conversationT: ReturnType<typeof useAppTranslation<"conversation">>["t"];
  readonly workflowT: ReturnType<typeof useAppTranslation<"workflows">>["t"];
}

export function useShellActions(options: UseShellActionsOptions) {
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const inFlightActions = useRef(new Map<string, Action["type"]>());
  const projectReads = useRef(new Map<string, ReturnType<DispatchActionResult>>());
  const queueAdmission = useRef<
    | {
        key: string;
        requestId: string;
        action: Extract<Action, { type: "queue-guided-follow-up" }>;
      }
    | undefined
  >(undefined);
  const retryAdmission = useRef<{ key: string; requestId: string } | undefined>(undefined);
  const goalAdmission = useRef<
    { key: string; action: Extract<Action, { type: "start-goal" }> } | undefined
  >(undefined);

  const [pendingActionTypes, setPendingActionTypes] = useState<ReadonlySet<Action["type"]>>(
    () => new Set(),
  );
  const [pendingFork, setPendingFork] = useState<PendingForkState>();
  const [forking, setForking] = useState(false);
  const forkingRef = useRef(false);
  forkingRef.current = forking;
  const [forkError, setForkError] = useState<string>();
  const [forkToast, setForkToast] = useState<ForkToastState>();

  const performAction = useCallback(
    async (
      action: Action,
      clearDraftRevision?: number,
      inlineFailure = false,
    ): ReturnType<DispatchActionResult> => {
      const ctx = optionsRef.current;
      if (!ctx.lifetime.active || ctx.connectionUnavailable || ctx.snapshot === undefined) {
        return undefined;
      }
      const appearanceOrigin =
        action.type === "update-preferences" &&
        (action.input.preferences.theme || action.input.preferences.palette)
          ? document
              .querySelector(
                `[data-ui-preference="${action.input.preferences.theme ? "theme" : "palette"}"][data-ui-preference-value="${action.input.preferences.theme ?? action.input.preferences.palette}"]`,
              )
              ?.getBoundingClientRect() ??
            (action.input.preferences.theme
              ? document.querySelector('[data-ui-action="toggle-theme"]')?.getBoundingClientRect()
              : undefined)
          : undefined;
      const actionKey = inFlightActionKey(action);
      if (inFlightActions.current.has(actionKey)) return undefined;
      inFlightActions.current.set(actionKey, action.type);
      setPendingActionTypes(new Set(inFlightActions.current.values()));
      const ownsFailure =
        inlineFailure ||
        action.type === "regenerate-conversation" ||
        action.type === "continue-conversation" ||
        action.type === "edit-conversation";
      const retryKey =
        action.type === "regenerate-conversation" || action.type === "continue-conversation"
          ? JSON.stringify([action.type, action.input])
          : undefined;
      if (retryKey !== undefined && retryAdmission.current?.key !== retryKey) {
        retryAdmission.current = { key: retryKey, requestId: createRequestId() };
      }
      ctx.setError(undefined);
      const requestGeneration = ctx.beginSnapshotRequest();
      const submittedSession = ctx.draftSession.current;
      const submittedDraftKey = ctx.draftKey;
      const submittedDraft = ctx.drafts.get(submittedDraftKey);
      const submittedAssistantDraft = ctx.assistantDrafts.get(submittedDraftKey);
      const submittedModeScope = ctx.modeScope;
      const submittedModeDraft = ctx.workflowDrafts.get(submittedModeScope);
      const admissionKey =
        action.type === "queue-guided-follow-up" && clearDraftRevision !== undefined
          ? JSON.stringify([submittedSession, clearDraftRevision, action.input.text])
          : undefined;
      if (
        admissionKey !== undefined &&
        action.type === "queue-guided-follow-up" &&
        queueAdmission.current?.key !== admissionKey
      ) {
        queueAdmission.current = { key: admissionKey, requestId: createRequestId(), action };
      }
      try {
        let result;
        try {
          result = await ctx.client.dispatchAction(
            admissionKey === undefined ? action : queueAdmission.current!.action,
            {
              requestId:
                retryKey !== undefined
                  ? retryAdmission.current!.requestId
                  : admissionKey === undefined
                    ? createRequestId()
                    : queueAdmission.current!.requestId,
            },
          );
        } catch (reason) {
          if (!ctx.lifetime.active) return undefined;
          const message = reason instanceof Error ? reason.message : ctx.t("requestFailed");
          if (!ownsFailure) ctx.setError(message);
          return { ok: false, action: action.type, message, snapshot: ctx.snapshot };
        }
        // Clear only the submitted draft, even when navigation unmounted this view.
        if (
          result.ok &&
          clearDraftRevision !== undefined &&
          ctx.drafts.get(submittedDraftKey) === submittedDraft &&
          ctx.draftRevision.current === clearDraftRevision
        ) {
          ctx.drafts.delete(submittedDraftKey);
          if (ctx.lifetime.active) ctx.renderDraft((value) => value + 1);
        }
        if (!ctx.lifetime.active) return undefined;
        if (retryKey !== undefined && retryAdmission.current?.key === retryKey) {
          retryAdmission.current = undefined;
        }
        if (
          result.ok &&
          ctx.draftSession.current === submittedSession &&
          (action.type === "submit-conversation" ||
            action.type === "edit-conversation" ||
            action.type === "regenerate-conversation" ||
            action.type === "continue-conversation")
        ) {
          optionsRef.current.onPredictionAdmission(result.snapshot);
        }
        if (result.ok && appearanceOrigin) {
          const mode = result.snapshot.view.theme;
          const dark =
            mode === "dark" ||
            (mode === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
          await ctx.appearanceTransition(
            () => {
              if (ctx.lifetime.active) ctx.adoptSnapshot(result.snapshot, requestGeneration);
            },
            appearanceOrigin,
            dark,
          );
        } else {
          ctx.adoptSnapshot(result.snapshot, requestGeneration);
        }
        if (result.snapshotRefresh !== undefined) {
          ctx.reportRefreshFailure(
            ctx.t("refreshFailed", { message: result.snapshotRefresh.message }),
            requestGeneration,
          );
        }
        if (!result.ok) {
          if (admissionKey !== undefined && queueAdmission.current?.key === admissionKey) {
            queueAdmission.current = undefined;
          }
          if (!ownsFailure && !isTeamFailurePresented(result.snapshot, result.message)) {
            ctx.setError(result.message);
          }
          return result;
        }
        if (
          (action.type === "save-memory" ||
            action.type === "decide-memory" ||
            action.type === "configure-memory") &&
          result.output?.kind === "web.memory"
        ) {
          ctx.notifyMemoryChange(action.input.scope);
        }
        if (
          action.type === "save-assistant" &&
          result.output?.kind === "web.assistant-library" &&
          result.output.result.kind === "assistant.saved"
        ) {
          const saved = summarizeAssistant(result.output.result.assistant);
          ctx.setAssistantDrafts(
            (current) =>
              new Map(
                [...current].map(([key, draft]) => [
                  key,
                  draft.assistant?.id === saved.id ? { ...draft, assistant: saved } : draft,
                ]),
              ),
          );
        }
        if (
          action.type === "start-goal" &&
          ctx.workflowDrafts.get(submittedModeScope) === submittedModeDraft
        ) {
          const nextModeDraft: Record<string, string> = { ...submittedModeDraft, goalMode: "off" };
          delete nextModeDraft.goalConfig;
          ctx.workflowDrafts.set(submittedModeScope, nextModeDraft);
          goalAdmission.current = undefined;
          ctx.renderWorkflowDrafts((value) => value + 1);
        }
        if (
          action.type === "submit-conversation" ||
          action.type === "edit-conversation" ||
          action.type === "start-goal"
        ) {
          ctx.setAssistantDrafts((current) => {
            if (current.get(submittedDraftKey) !== submittedAssistantDraft) return current;
            const next = new Map(current);
            next.delete(submittedDraftKey);
            return next;
          });
        }
        if (action.type === "start-new-conversation") {
          const nextDraft = { ...ctx.workflowDrafts.get("new") };
          delete nextDraft.planMode;
          delete nextDraft.goalMode;
          ctx.workflowDrafts.set("new", nextDraft);
          ctx.setAssistantDrafts((current) => {
            const next = new Map(current);
            next.delete("__new__");
            return next;
          });
        }
        if (admissionKey !== undefined && queueAdmission.current?.key === admissionKey) {
          queueAdmission.current = undefined;
        }
        return result;
      } finally {
        inFlightActions.current.delete(actionKey);
        if (ctx.lifetime.active) setPendingActionTypes(new Set(inFlightActions.current.values()));
      }
    },
    [],
  );

  const dispatchResult: DispatchActionResult = useCallback(
    (action, clearDraftRevision) => {
      const ctx = optionsRef.current;
      // Library editors and pickers own their safe error and retry presentation.
      if (action.type === "list-assistants" || action.type === "read-memories") {
        // A library observation must not replace transcript/reader state or enter
        // the snapshot generation race. Its caller owns loading and errors.
        if (!ctx.lifetime.active || ctx.connectionUnavailable) return Promise.resolve(undefined);
        return ctx.client.dispatchAction(action).catch(() => undefined);
      }
      if (
        action.type === "resolve-conversation-approval" ||
        action.type === "answer-conversation-question"
      ) {
        const sessionId = action.input.sessionId ?? ctx.snapshot?.conversation.sessionId;
        return performAction(action, clearDraftRevision, true).then((result) => {
          if (
            result?.ok !== false ||
            !ctx.lifetime.active ||
            ctx.draftSession.current !== sessionId
          ) {
            return result;
          }
          const current = result.snapshot.conversation;
          const retained =
            current.sessionId === sessionId &&
            (action.type === "resolve-conversation-approval"
              ? current.operation?.approvals?.items.some(
                  (item) =>
                    item.approvalId === action.input.approvalId &&
                    item.approvalRevision === action.input.expectedApprovalRevision,
                )
              : current.operation?.userInputs?.some(
                  (item) =>
                    item.requestId === action.input.requestId && item.state === "pending",
                ));
          // A changed canonical request can retire the card that owned this error.
          if (!retained) {
            ctx.setError(
              ctx.conversationT(
                action.type === "resolve-conversation-approval"
                  ? "approvalDecisionFailed"
                  : "questionSendFailed",
              ),
            );
          }
          return result;
        });
      }
      if (
        action.type === "start-side-query" ||
        action.type === "cancel-side-query" ||
        action.type === "dismiss-side-query"
      ) {
        const sessionId = ctx.snapshot?.conversation.sessionId;
        const query = ctx.snapshot?.sideQuery;
        return performAction(action, clearDraftRevision, true).then((result) => {
          if (
            result?.ok === false &&
            ctx.lifetime.active &&
            ctx.draftSession.current === sessionId &&
            query !== undefined &&
            (result.snapshot.sideQuery.queryId !== query.queryId ||
              result.snapshot.sideQuery.state !== query.state)
          ) {
            ctx.setError(ctx.workflowT("asideActionFailed"));
          }
          return result;
        });
      }
      if (
        action.type === "save-assistant" ||
        action.type === "save-memory" ||
        action.type === "decide-memory" ||
        action.type === "configure-memory" ||
        action.type === "preview-command" ||
        action.type === "execute-command" ||
        action.type === "create-team-conversation" ||
        action.type === "set-team-coordinator" ||
        action.type === "update-team-participant" ||
        action.type === "add-team-participant" ||
        action.type === "close-team-conversation" ||
        action.type === "link-group-folder" ||
        action.type === "pick-group-folder" ||
        action.type === "mutate-queued-message" ||
        (action.type === "update-preferences" && ctx.showSettings)
      ) {
        return performAction(action, clearDraftRevision, true);
      }
      if (
        (action.type === "execute-plan-proposal" ||
          action.type === "revise-plan-proposal" ||
          action.type === "decide-plan-proposal") &&
        action.input.conversation !== undefined
      ) {
        const proposal = action.input.conversation;
        const failureKey =
          action.type === "revise-plan-proposal"
            ? "planRevisionFailed"
            : action.type === "decide-plan-proposal"
              ? "planRejectionFailed"
              : "planExecutionFailed";
        // The card/dialog owns feedback unless the canonical response retires that proposal.
        return performAction(action, clearDraftRevision, true).then((result) => {
          const conversation = result?.snapshot.conversation;
          if (
            result?.ok === false &&
            ctx.lifetime.active &&
            ctx.draftSession.current === proposal.sessionId &&
            !(
              conversation?.sessionId === proposal.sessionId &&
              conversation.operationId === proposal.operationId &&
              conversation.operation?.plan?.ready
            )
          ) {
            ctx.setError(ctx.workflowT(failureKey));
          }
          return result;
        });
      }
      if (action.type !== "read-group-folders") return performAction(action, clearDraftRevision);
      const id = action.input.conversationId;
      const current = projectReads.current.get(id);
      if (current) return current;
      // Sibling readers share one in-flight result, never a retained project cache.
      const pending = performAction(action, clearDraftRevision, true).finally(() => {
        if (projectReads.current.get(id) === pending) projectReads.current.delete(id);
      });
      projectReads.current.set(id, pending);
      return pending;
    },
    [performAction],
  );

  const dispatch: DispatchAction = useCallback(
    async (action, clearDraftRevision) => (await dispatchResult(action, clearDraftRevision))?.ok === true,
    [dispatchResult],
  );

  const dispatchFolderEditor: DispatchAction = useCallback(
    async (action) =>
      (
        await performAction(
          action,
          undefined,
          action.type === "grant-workspace-folder" ||
            action.type === "set-workspace-folder-access" ||
            action.type === "revoke-workspace-folder" ||
            (action.type === "configure-workspace-permissions" &&
              action.input.confirmFullAccess === true),
        )
      )?.ok === true,
    [performAction],
  );

  const executeFork = useCallback(
    async (request: {
      readonly sessionId: string;
      readonly cursor?: string;
      readonly inheritWorkspaceFolders: ForkSessionWorkspaceFoldersMode;
      readonly dispatchAction?: DispatchAction;
    }): Promise<void> => {
      if (forkingRef.current) return;
      const ctx = optionsRef.current;
      setForking(true);
      setForkError(undefined);
      try {
        const action: Action = {
          type: "fork-session",
          input: {
            sessionId: request.sessionId,
            ...(request.cursor === undefined ? {} : { cursor: request.cursor }),
            idempotencyKey: requestKey("fork"),
            inheritWorkspaceFolders: request.inheritWorkspaceFolders,
          },
        };
        const succeeded = request.dispatchAction
          ? await request.dispatchAction(action)
          : (await dispatchResult(action))?.ok === true;
        if (!ctx.lifetime.active) return;
        if (succeeded) {
          setPendingFork(undefined);
          setForkToast({ sourceSessionId: request.sessionId, variant: "created" });
          optionsRef.current.clearNavigationLayers();
        } else {
          setForkError(ctx.conversationT("branchFailed"));
        }
      } catch {
        if (ctx.lifetime.active) setForkError(ctx.conversationT("branchFailed"));
      } finally {
        if (ctx.lifetime.active) setForking(false);
      }
    },
    [dispatchResult],
  );

  const branchAndSubmit = useCallback(
    async (request: { readonly cursor: string; readonly text: string }): Promise<boolean> => {
      const ctx = optionsRef.current;
      const sourceSessionId = ctx.snapshot?.conversation.sessionId;
      if (forkingRef.current || sourceSessionId === undefined) return false;
      setForking(true);
      try {
        const forkResult = await dispatchResult({
          type: "fork-session",
          input: {
            sessionId: sourceSessionId,
            cursor: request.cursor,
            idempotencyKey: requestKey("fork-edit"),
            inheritWorkspaceFolders: "none",
          },
        });
        if (!forkResult?.ok || !ctx.lifetime.active) return false;
        const newSessionId = forkResult.snapshot.conversation.sessionId;
        if (newSessionId === undefined || newSessionId === sourceSessionId) return false;
        const submitResult = await dispatchResult({
          type: "submit-conversation",
          input: {
            sessionId: newSessionId,
            text: request.text,
          },
        });
        if (!ctx.lifetime.active) return false;
        if (submitResult?.ok) {
          setForkToast({ sourceSessionId, variant: "edited" });
          optionsRef.current.clearNavigationLayers();
          return true;
        }
        return false;
      } finally {
        if (ctx.lifetime.active) setForking(false);
      }
    },
    [dispatchResult],
  );

  const requestFork = useCallback(
    (request: {
      readonly sessionId: string;
      readonly cursor?: string;
      readonly effectsPossible: boolean;
      readonly dispatchAction?: DispatchAction;
    }): void => {
      const ctx = optionsRef.current;
      const snapshot = ctx.snapshot;
      const folders =
        snapshot !== undefined &&
        request.sessionId === snapshot.conversation.sessionId &&
        snapshot.view.workspaceFolders.available
          ? snapshot.view.workspaceFolders.folders
          : [];
      if (request.effectsPossible || folders.length > 0) {
        setForkError(undefined);
        setPendingFork({ ...request, folders });
        return;
      }
      void executeFork({
        sessionId: request.sessionId,
        ...(request.cursor === undefined ? {} : { cursor: request.cursor }),
        inheritWorkspaceFolders: "none",
        ...(request.dispatchAction === undefined ? {} : { dispatchAction: request.dispatchAction }),
      });
    },
    [executeFork],
  );

  return {
    pendingActionTypes,
    queueAdmission,
    goalAdmission,
    pendingFork,
    setPendingFork,
    forking,
    forkError,
    setForkError,
    forkToast,
    setForkToast,
    dispatch,
    dispatchResult,
    dispatchFolderEditor,
    performAction,
    executeFork,
    branchAndSubmit,
    requestFork,
  };
}
