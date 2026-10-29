import composerStyles from "../composer/styles.module.css";
import sharedStyles from "../shared/styles.module.css";
import shellStyles from "./styles.module.css";
import navigationStyles from "../navigation/styles.module.css";
import contextStyles from "../context/styles.module.css";
import conversationStyles from "../conversation/styles.module.css";
import { RotateCcw, ArrowUp, Square, X } from "../icons/index.js";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type DragEvent,
  type ClipboardEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import { conversationModelEndpoints } from "../../application/conversation/endpoints.js";
import type { Action, Snapshot } from "../../application/model.js";
import type { AppProps, Client } from "../../client/contracts.js";
import { SettingsPage, type SettingsSectionId } from "../settings/page.js";
import { WorkflowsPanel } from "../workflows/panel.js";
import { CommandPalette } from "../commands/palette.js";
import { ConversationStatistics } from "../conversation/statistics.js";
import { useFocusBoundary } from "../shared/focus-boundary.js";
import { AvailabilityNotice, InitialLoading, InitialUnavailable } from "../shared/availability.js";
import {
  AttachmentTray,
  ComposerModelPicker,
  ComposerReasoningPicker,
  ComposerReasoningNotice,
  ComposerAddMenu,
} from "../composer/controls.js";
import { PermissionSelector } from "../composer/permissions.js";
import { ConversationQueue } from "../composer/queue.js";
import {
  actionType as composerActionType,
  placeholder as composerPlaceholder,
  type ComposerMode,
} from "../composer/model.js";
import { TeamContext } from "../team/context.js";
import { ConversationTimeline, EmptyGreeting, QuickStarts } from "../conversation/timeline.js";
import { Sidebar } from "../navigation/sidebar.js";
import { Topbar } from "../navigation/topbar.js";
import { TeamComposer } from "../team/composer.js";
import { TeamTimeline } from "../team/timeline.js";
import type { DispatchAction, DispatchActionResult } from "../shared/action.js";
import { cx } from "../cx.js";
import { PortalContainerProvider } from "../primitives/portal.js";
import { useSnapshotSync } from "./use-snapshot-sync.js";
import {
  useAttachmentUpload,
  attachmentUploadMessageText,
  type AttachmentUploadMessage,
} from "../composer/use-attachment-upload.js";
import { AppLanguageProvider, useAppTranslation } from "../../i18n/provider.js";
import { resolveLocale } from "../../i18n/locale.js";
import type { LanguagePreference } from "@wanex/assistant";

export function App(props: AppProps): ReactNode {
  const [view, setView] = useState({
    client: props.client,
    generation: 0,
    preference: languagePreference(props.initialSnapshot),
  });
  const [deviceLanguages, setDeviceLanguages] = useState<readonly string[]>(browserLanguages);
  useEffect(() => {
    if (props.clientLanguages !== undefined || typeof window === "undefined") return;
    const update = () => setDeviceLanguages(browserLanguages());
    update();
    window.addEventListener("languagechange", update);
    return () => window.removeEventListener("languagechange", update);
  }, [props.clientLanguages]);
  // A Client is one borrowed Host connection. Never reuse its transcript or
  // pending view state for a replacement connection, even before its first read.
  if (view.client !== props.client) {
    setView({
      client: props.client,
      generation: view.generation + 1,
      preference: languagePreference(props.initialSnapshot),
    });
  }
  const locale = resolveLocale(view.preference, props.clientLanguages ?? deviceLanguages);
  const owner = props.client;
  const onLanguagePreference = useCallback(
    (preference: LanguagePreference | undefined) => {
      setView((current) =>
        current.client !== owner || current.preference === preference
          ? current
          : { ...current, preference },
      );
    },
    [owner],
  );
  useLayoutEffect(() => {
    props.onLanguageChange?.(locale);
  }, [props.onLanguageChange, locale]);
  return (
    <AppLanguageProvider locale={locale}>
      <AppView key={view.generation} {...props} onLanguagePreference={onLanguagePreference} />
    </AppLanguageProvider>
  );
}

function browserLanguages(): readonly string[] {
  return typeof navigator === "undefined" ? [] : [...navigator.languages];
}

function languagePreference(snapshot: Snapshot | undefined): LanguagePreference | undefined {
  return snapshot?.status.ok
    ? snapshot.status.value?.state?.preferences?.language
    : snapshot?.settings.ok
      ? snapshot.settings.value?.renderer?.preferences?.language
      : undefined;
}

function AppView({
  client,
  initialSnapshot,
  openSettingsRequest,
  onThemeChange,
  headerActions,
  navigationFooter,
  connectionUnavailable = false,
  navigationPending = false,
  navigationSnapshot,
  composerContext,
  conversationLocation,
  sessionNavigation,
  connectionSettings,
  openSettingsSection,
  onSettingsRequestHandled,
  drafts: suppliedDrafts,
  workflowDrafts: suppliedWorkflowDrafts,
  onLanguagePreference,
}: AppProps & {
  readonly onLanguagePreference: (preference: LanguagePreference | undefined) => void;
}): ReactNode {
  const { t, i18n } = useAppTranslation("shell");
  const { t: controlsT } = useAppTranslation("controls");
  const lifetime = useMemo(() => ({ active: false }), []);
  useLayoutEffect(() => {
    lifetime.active = true;
    return () => {
      lifetime.active = false;
    };
  }, [lifetime]);
  const bootstrapSnapshot = useRef(initialSnapshot).current;
  const {
    snapshot,
    snapshotError: rawSnapshotError,
    snapshotErrorIsFallback,
    snapshotRetrying,
    streamAvailable,
    streamReconnecting,
    beginRequest: beginSnapshotRequest,
    adoptSnapshot,
    adoptArrivedSnapshot,
    retrySnapshot,
    reportRefreshFailure,
  } = useSnapshotSync(client, bootstrapSnapshot);
  useLayoutEffect(() => {
    if (navigationSnapshot !== undefined) adoptArrivedSnapshot(navigationSnapshot);
  }, [navigationSnapshot, adoptArrivedSnapshot]);
  const snapshotError = snapshotErrorIsFallback ? t("webRequestFailed") : rawSnapshotError;
  const canonicalLanguage = languagePreference(snapshot);
  const languageAvailable = snapshot?.status.ok === true || snapshot?.settings.ok === true;
  useLayoutEffect(() => {
    if (languageAvailable) onLanguagePreference(canonicalLanguage);
  }, [canonicalLanguage, languageAvailable, onLanguagePreference]);
  const [ownedDrafts] = useState(() => new Map<string, { readonly text: string }>());
  const drafts = suppliedDrafts ?? ownedDrafts;
  const draftKey = snapshot?.conversation.sessionId ?? "__new__";
  const [, renderDraft] = useState(0);
  const draft = drafts.get(draftKey)?.text ?? "";
  const setDraft = (value: string): void => {
    drafts.set(draftKey, { text: value });
    renderDraft((value) => value + 1);
  };
  const draftRevision = useRef(0);
  const queueAdmission = useRef<
    | {
        key: string;
        requestId: string;
        action: Extract<Action, { type: "queue-guided-follow-up" }>;
      }
    | undefined
  >(undefined);
  const retryAdmission = useRef<{ key: string; requestId: string } | undefined>(undefined);
  const draftSession = useRef<string | undefined>(undefined);
  draftSession.current = snapshot?.conversation.sessionId;
  const inFlightActions = useRef(new Map<string, Action["type"]>());
  const projectReads = useRef(new Map<string, ReturnType<DispatchActionResult>>());
  const [pendingActionTypes, setPendingActionTypes] = useState<ReadonlySet<Action["type"]>>(
    () => new Set(),
  );
  const [error, setErrorText] = useState<string | undefined>();
  const [uploadError, setUploadError] = useState<AttachmentUploadMessage>();
  const setError = useCallback((message: string | undefined) => {
    setUploadError(undefined);
    setErrorText(message);
  }, []);
  const [shellElement, setShellElement] = useState<HTMLElement | null>(null);
  const [showContext, setShowContext] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [settingsSection, setSettingsSection] = useState<SettingsSectionId>();
  const [settingsSelectionRequest, setSettingsSelectionRequest] = useState<{
    id: number;
    section: "models" | "connections";
  }>();
  const [showSessions, setShowSessions] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [showWorkflows, setShowWorkflows] = useState(false);
  const [ownedWorkflowDrafts] = useState(() => new Map<string, Readonly<Record<string, string>>>());
  const workflowDrafts = suppliedWorkflowDrafts ?? ownedWorkflowDrafts;
  const [, renderWorkflowDrafts] = useState(0);
  const [showCommands, setShowCommands] = useState(false);
  const handledSettingsRequest = useRef<number | undefined>(undefined);
  const composerRef = useRef<HTMLTextAreaElement | null>(null);
  const sessionDrawerRef = useRef<HTMLElement | null>(null);
  const sessionReturnFocusRef = useRef<HTMLElement | null>(null);
  const teamContextRef = useRef<HTMLElement | null>(null);
  const teamContextReturnFocusRef = useRef<HTMLElement | null>(null);
  const settingsPageRef = useRef<HTMLElement | null>(null);
  const settingsReturnFocusRef = useRef<HTMLElement | null>(null);
  const commandReturnFocusRef = useRef<HTMLElement | null>(null);
  const [narrowTeamContext, setNarrowTeamContext] = useState(
    () => typeof window !== "undefined" && window.matchMedia("(max-width: 1100px)").matches,
  );

  const { uploading, isUploading, uploadFiles } = useAttachmentUpload({
    client,
    ...(snapshot?.conversation.sessionId === undefined
      ? {}
      : { sessionId: snapshot.conversation.sessionId }),
    canUpload:
      !connectionUnavailable &&
      snapshot?.view.conversationAttachmentCanUpload === true &&
      snapshot.view.selection?.kind !== "team",
    unavailableMessage:
      snapshot?.view.selection?.kind === "team"
        ? t("attachmentGroup")
        : (snapshot?.view.conversationAttachmentMessage ?? t("attachmentConversation")),
    ...(snapshot?.view.selection?.kind !== "team" &&
    snapshot?.view.conversationAttachmentMessageCode !== undefined
      ? {
          unavailableDisplayMessage: {
            key: `attachmentGate.${snapshot.view.conversationAttachmentMessageCode}` as const,
          },
        }
      : {}),
    beginRequest: beginSnapshotRequest,
    onSnapshot: adoptSnapshot,
    onError: setError,
    onErrorMessage: setUploadError,
  });

  const theme = snapshot?.view.theme;
  useEffect(() => {
    if (theme !== undefined) onThemeChange?.(theme);
  }, [onThemeChange, theme]);

  useEffect(() => {
    if (
      openSettingsRequest === undefined ||
      handledSettingsRequest.current === openSettingsRequest
    ) {
      return;
    }
    handledSettingsRequest.current = openSettingsRequest;
    settingsReturnFocusRef.current = activeElement();
    if (!showSettings && openSettingsSection !== undefined) setSettingsSection(openSettingsSection);
    setSettingsSelectionRequest(openSettingsSection === undefined
      ? undefined
      : { id: openSettingsRequest, section: openSettingsSection });
    setShowSessions(false);
    setShowSettings(true);
    onSettingsRequestHandled?.();
  }, [openSettingsRequest, openSettingsSection, onSettingsRequestHandled, showSettings]);

  useEffect(() => {
    if (!showSessions && !showSettings && !showContext) return;
    function closeTopLayer(event: KeyboardEvent): void {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (showSettings) {
        // Escape belongs to whatever layered control is open inside Settings first.
        if (
          hasOpenSettingsLayer(settingsPageRef.current?.parentElement) ||
          connectionSettings?.canLeave() === false
        )
          return;
        if (event.target instanceof Element && event.target.closest(LAYERED_CONTROL) !== null)
          return;
        setShowSettings(false);
        return;
      }
      if (showContext && narrowTeamContext) {
        if (
          event.target instanceof Element &&
          event.target.closest('[role="listbox"], [role="menu"], [role="alertdialog"]') !== null
        )
          return;
        setShowContext(false);
        return;
      }
      setShowSessions(false);
    }
    document.addEventListener("keydown", closeTopLayer);
    return () => document.removeEventListener("keydown", closeTopLayer);
  }, [narrowTeamContext, showContext, showSessions, showSettings, connectionSettings?.canLeave]);

  const sessionFocusBoundary = useFocusBoundary({
    active: showSessions,
    containerRef: sessionDrawerRef,
    returnFocusRef: sessionReturnFocusRef,
    initialFocusSelector: "[data-ui-initial-focus]",
  });
  const settingsFocusBoundary = useFocusBoundary({
    active: showSettings,
    containerRef: settingsPageRef,
    returnFocusRef: settingsReturnFocusRef,
    initialFocusSelector: "[data-ui-initial-focus]",
  });
  const teamContextFocusBoundary = useFocusBoundary({
    active: showContext && narrowTeamContext,
    containerRef: teamContextRef,
    returnFocusRef: teamContextReturnFocusRef,
    initialFocusSelector: '[data-ui-action="team-context-close"]',
  });

  useEffect(() => {
    const mobile = window.matchMedia("(max-width: 780px)");
    const closeDesktopDrawer = () => {
      if (!mobile.matches) setShowSessions(false);
    };
    mobile.addEventListener("change", closeDesktopDrawer);
    return () => mobile.removeEventListener("change", closeDesktopDrawer);
  }, []);
  useEffect(() => {
    const media = window.matchMedia("(max-width: 1100px)");
    const update = () => setNarrowTeamContext(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);

  const endpoints = useMemo(
    () => (snapshot === undefined ? [] : conversationModelEndpoints(snapshot, false)),
    [snapshot],
  );

  if (snapshot === undefined) {
    return snapshotError === undefined ? (
      <InitialLoading />
    ) : (
      <InitialUnavailable
        message={snapshotError}
        retrying={snapshotRetrying}
        retry={retrySnapshot}
      />
    );
  }

  const state = snapshot.view;
  const conversation = snapshot.conversation;
  const teamSelected = state.selection?.kind === "team";
  const conversationIsEmpty =
    conversation.historyRows.length === 0 &&
    conversation.transientAssistant === undefined &&
    conversation.state !== "running" &&
    conversation.state !== "queued";
  const selectedViewIsEmpty = teamSelected
    ? (snapshot.team.page?.messages.length ?? 0) === 0
    : conversationIsEmpty;
  const canQueue = conversation.canQueueFollowUp;
  const composerMode: ComposerMode = canQueue ? "queue" : "submit";
  const actionEnabled =
    composerMode === "submit"
      ? state.conversationCanSubmit
      : state.conversationCanQueueFollowUp && canQueue;
  const draftEnabled = conversation.state !== "recovery_required";
  const hasDraft = draft.trim().length > 0 || state.conversationAttachments.length > 0 || uploading;
  const showStop = conversation.canCancel && !hasDraft;

  async function dispatch(action: Action, clearDraftRevision?: number): Promise<boolean> {
    return (await dispatchResult(action, clearDraftRevision))?.ok === true;
  }

  const dispatchResult: DispatchActionResult = (action, clearDraftRevision) => {
    if (action.type !== "read-projects") return performAction(action, clearDraftRevision);
    const id = action.input.conversationId;
    const current = projectReads.current.get(id);
    if (current) return current;
    // Sibling readers share one in-flight result, never a retained project cache.
    const pending = performAction(action, clearDraftRevision).finally(() => {
      if (projectReads.current.get(id) === pending) projectReads.current.delete(id);
    });
    projectReads.current.set(id, pending);
    return pending;
  };
  // The folder editor owns safe, actionable failures beside its controls.
  const dispatchFolderEditor: DispatchAction = async (action) =>
    (
      await performAction(
        action,
        undefined,
        action.type === "grant-workspace-folder" ||
          action.type === "set-workspace-folder-access" ||
          action.type === "revoke-workspace-folder",
      )
    )?.ok === true;

  const performAction = async (
    action: Action,
    clearDraftRevision?: number,
    inlineFailure = false,
  ): ReturnType<DispatchActionResult> => {
    if (!lifetime.active || connectionUnavailable) return undefined;
    const actionKey = inFlightActionKey(action);
    if (inFlightActions.current.has(actionKey)) return undefined;
    inFlightActions.current.set(actionKey, action.type);
    setPendingActionTypes(new Set(inFlightActions.current.values()));
    const ownsFailure =
      inlineFailure ||
      action.type === "regenerate-conversation" ||
      action.type === "edit-conversation";
    const retryKey =
      action.type === "regenerate-conversation" ? JSON.stringify(action.input) : undefined;
    if (retryKey !== undefined && retryAdmission.current?.key !== retryKey) {
      retryAdmission.current = { key: retryKey, requestId: createRequestId() };
    }
    setError(undefined);
    const requestGeneration = beginSnapshotRequest();
    const submittedSession = draftSession.current;
    const submittedDraft = drafts.get(draftKey);
    const submittedDraftKey = draftKey;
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
        result = await client.dispatchAction(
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
        if (!lifetime.active) return undefined;
        const message = reason instanceof Error ? reason.message : t("requestFailed");
        if (!ownsFailure) setError(message);
        return { ok: false, action: action.type, message, snapshot };
      }
      // Clear only the submitted draft, even when navigation unmounted this view.
      if (
        result.ok &&
        clearDraftRevision !== undefined &&
        drafts.get(submittedDraftKey) === submittedDraft &&
        draftRevision.current === clearDraftRevision
      ) {
        drafts.delete(submittedDraftKey);
        if (lifetime.active) renderDraft((value) => value + 1);
      }
      if (!lifetime.active) return undefined;
      if (retryKey !== undefined && retryAdmission.current?.key === retryKey)
        retryAdmission.current = undefined;
      adoptSnapshot(result.snapshot, requestGeneration);
      if (result.snapshotRefresh !== undefined) {
        reportRefreshFailure(
          t("refreshFailed", { message: result.snapshotRefresh.message }),
          requestGeneration,
        );
      }
      if (!result.ok) {
        if (admissionKey !== undefined && queueAdmission.current?.key === admissionKey)
          queueAdmission.current = undefined;
        if (!ownsFailure) setError(result.message);
        return result;
      }
      if (admissionKey !== undefined && queueAdmission.current?.key === admissionKey)
        queueAdmission.current = undefined;
      return result;
    } finally {
      inFlightActions.current.delete(actionKey);
      if (lifetime.active) setPendingActionTypes(new Set(inFlightActions.current.values()));
    }
  };

  function pasteAttachments(event: ClipboardEvent<HTMLElement>): void {
    const files = Array.from(event.clipboardData.files);
    if (files.length === 0) return;
    event.preventDefault();
    void uploadFiles(files);
  }

  function dropAttachments(event: DragEvent<HTMLElement>): void {
    const files = Array.from(event.dataTransfer.files);
    if (files.length === 0) return;
    event.preventDefault();
    void uploadFiles(files);
  }

  function submit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    submitDraft();
  }

  function submitFromKeyboard(event: ReactKeyboardEvent<HTMLTextAreaElement>): void {
    if (
      event.key === "/" &&
      draft.length === 0 &&
      composerMode === "submit" &&
      state.commandPalette.state === "ready" &&
      state.commandPalette.rows.length > 0
    ) {
      event.preventDefault();
      openCommandPalette(event.currentTarget);
      return;
    }
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    submitDraft();
  }

  function submitDraft(): void {
    const text = draft.trim();
    const submittedDraftRevision = draftRevision.current;
    const actionType = composerActionType(composerMode);
    const uncertain = queueAdmission.current;
    if (
      uncertain?.key === JSON.stringify([conversation.sessionId, submittedDraftRevision, text]) &&
      !pendingActionTypes.has("queue-guided-follow-up") &&
      !isUploading()
    ) {
      void dispatch(uncertain.action, submittedDraftRevision);
      return;
    }
    if (
      connectionUnavailable ||
      !actionEnabled ||
      !hasDraft ||
      pendingActionTypes.has(actionType) ||
      isUploading()
    )
      return;
    const session =
      conversation.sessionId === undefined ? {} : { sessionId: conversation.sessionId };
    if (composerMode === "queue" && conversation.operationId !== undefined) {
      void dispatch(
        {
          type: "queue-guided-follow-up",
          input: {
            operationId: conversation.operationId,
            ...session,
            text,
          },
        },
        submittedDraftRevision,
      );
      return;
    }
    void dispatch(
      {
        type: "submit-conversation",
        input: { ...session, text },
      },
      submittedDraftRevision,
    );
  }

  function selectQuickStart(prompt: string): void {
    draftRevision.current += 1;
    setDraft(prompt);
    setTimeout(() => composerRef.current?.focus(), 0);
  }

  const composerBusy = pendingActionTypes.has(composerActionType(composerMode));
  const workflowBusy = [...pendingActionTypes].some(isWorkflowActionType);

  function openSessionNavigation(): void {
    sessionReturnFocusRef.current = activeElement();
    setShowContext(false);
    setShowWorkflows(false);
    setShowCommands(false);
    setShowSessions(true);
  }

  function closeSessionNavigation(): void {
    setShowSessions(false);
  }

  function openSettingsPanel(returnTarget?: HTMLElement | null, section?: SettingsSectionId): void {
    settingsReturnFocusRef.current = returnTarget ?? activeElement();
    setSettingsSelectionRequest(undefined);
    if (section !== undefined) setSettingsSection(section);
    setShowSessions(false);
    setShowContext(false);
    setShowWorkflows(false);
    setShowCommands(false);
    setShowSettings(true);
  }

  function closeSettingsPanel(): void {
    if (hasOpenSettingsLayer(shellElement) || connectionSettings?.canLeave() === false) return;
    setShowSettings(false);
  }

  function openCommandPalette(returnTarget?: HTMLElement | null): void {
    commandReturnFocusRef.current = returnTarget ?? activeElement();
    setShowCommands(true);
  }

  const sessionInput =
    conversation.sessionId === undefined ? {} : { sessionId: conversation.sessionId };
  const stopResponse = () =>
    void dispatch({
      type: "cancel-conversation",
      input: {
        ...sessionInput,
        operationId: conversation.operationId!,
        reason: "user requested cancellation",
      },
    });
  const composerDock = (
    <div
      className={composerStyles["composer-dock"]}
      data-ui-composer-dock
      onPaste={pasteAttachments}
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes("Files")) event.preventDefault();
      }}
      onDrop={dropAttachments}
    >
      <ConversationQueue
        items={conversation.queuedMessages ?? []}
        {...(conversation.operationId === undefined
          ? {}
          : { operationId: conversation.operationId })}
        dispatch={dispatch}
      />
      {composerContext === undefined || conversation.sessionId !== undefined ? null : (
        <div className={composerStyles["composer-context"]} data-ui-composer-context>
          {composerContext}
        </div>
      )}
      <div className={composerStyles["composer-surface"]} data-ui-composer-surface>
        <CommandPalette
          snapshot={snapshot}
          open={showCommands}
          busy={
            pendingActionTypes.has("preview-command") || pendingActionTypes.has("execute-command")
          }
          dispatch={dispatch}
          returnFocusRef={commandReturnFocusRef}
          onClose={() => setShowCommands(false)}
        />
        <ComposerReasoningNotice
          snapshot={snapshot}
          endpoints={endpoints}
          busy={pendingActionTypes.has("set-active-model-endpoint")}
          dispatch={dispatch}
        />
        <AttachmentTray
          snapshot={snapshot}
          client={client}
          busy={pendingActionTypes.has("remove-conversation-attachment") || uploading}
          dispatch={dispatch}
        />
        <form
          className={composerStyles["composer"]}
          data-ui-composer
          data-ui-composer-mode={composerMode}
          onSubmit={submit}
        >
          <textarea
            ref={composerRef}
            name="text"
            value={draft}
            onChange={(event) => {
              draftRevision.current += 1;
              setDraft(event.target.value);
            }}
            onKeyDown={submitFromKeyboard}
            placeholder={composerPlaceholder(composerMode, controlsT)}
            aria-label={t("message")}
            disabled={!draftEnabled || navigationPending}
          />
          <div className={composerStyles["composer-toolbar"]}>
            <div className={composerStyles["composer-tools"]}>
              <ComposerAddMenu
                snapshot={snapshot}
                busy={uploading}
                folderBusy={
                  pendingActionTypes.has("grant-workspace-folder") ||
                  pendingActionTypes.has("regrant-workspace-folder")
                }
                uploadFiles={uploadFiles}
                dispatch={dispatch}
                openCommands={(returnTarget) => openCommandPalette(returnTarget)}
                openWorkflows={() => {
                  setShowSessions(false);
                  setShowContext(false);
                  setShowSettings(false);
                  setShowCommands(false);
                  setShowWorkflows(true);
                }}
              />
              <ComposerModelPicker
                snapshot={snapshot}
                endpoints={endpoints}
                busy={pendingActionTypes.has("set-active-model-endpoint") || uploading}
                dispatch={dispatch}
                openSettings={() => openSettingsPanel(undefined, "models")}
              />
              <ComposerReasoningPicker
                snapshot={snapshot}
                endpoints={endpoints}
                busy={pendingActionTypes.has("set-active-model-endpoint") || uploading}
                dispatch={dispatch}
              />
              <PermissionSelector
                snapshot={snapshot}
                busy={
                  pendingActionTypes.has("configure-workspace-permissions") ||
                  pendingActionTypes.has("grant-workspace-folder") ||
                  pendingActionTypes.has("regrant-workspace-folder") ||
                  pendingActionTypes.has("set-workspace-folder-access") ||
                  pendingActionTypes.has("revoke-workspace-folder")
                }
                dispatch={dispatchFolderEditor}
              />
            </div>
            <div className={composerStyles["composer-submit"]}>
              {showStop ? (
                <button
                  type="button"
                  className={composerStyles["stop-button"]}
                  data-ui-action="cancel-conversation"
                  aria-label={t("stop")}
                  title={t("stopResponse")}
                  disabled={pendingActionTypes.has("cancel-conversation")}
                  onClick={stopResponse}
                >
                  <Square size={13} fill="currentColor" aria-hidden="true" />
                </button>
              ) : (
                <button
                  type="submit"
                  className={composerStyles["send-button"]}
                  disabled={
                    connectionUnavailable ||
                    !actionEnabled ||
                    composerBusy ||
                    uploading ||
                    !hasDraft
                  }
                  aria-label={t(composerMode === "queue" ? "queue" : "send")}
                  title={t(composerMode === "queue" ? "queue" : "send")}
                >
                  {composerBusy ? (
                    <span className={sharedStyles["spinner"]} data-ui-spinner />
                  ) : (
                    <ArrowUp size={18} />
                  )}
                </button>
              )}
            </div>
          </div>
        </form>
      </div>
      <ConversationStatistics
        key={conversation.operationId ?? "new"}
        statistics={conversation.operation?.statistics}
      />
    </div>
  );

  return (
    <PortalContainerProvider value={shellElement}>
      <main
        ref={setShellElement}
        className={shellStyles["shell"]}
        data-renderer="assistant"
        lang={i18n.language}
        data-ui-assistant-shell
        data-theme={state.theme}
        data-density={state.density}
        data-ui-selection-kind={teamSelected ? "team" : "session"}
        {...(teamSelected ? {} : { "data-ui-conversation-state": conversation.state })}
        {...(teamSelected || conversation.operationId === undefined
          ? {}
          : { "data-ui-operation-id": conversation.operationId })}
      >
        <div
          className={cx(
            shellStyles["layout"],
            sidebarCollapsed && shellStyles["is-sidebar-collapsed"],
            showSettings && shellStyles["is-behind-settings"],
          )}
          data-ui-layout
          data-ui-sidebar-open={showSessions ? "true" : "false"}
          data-ui-sidebar-collapsed={sidebarCollapsed ? "true" : "false"}
          inert={showSettings ? true : undefined}
        >
          <Topbar
            snapshot={snapshot}
            streamAvailable={streamAvailable}
            streamReconnecting={streamReconnecting}
            sessionsOpen={showSessions}
            sidebarCollapsed={sidebarCollapsed}
            inactive={showSessions || showSettings}
            openSessions={openSessionNavigation}
            toggleSidebar={() => setSidebarCollapsed((current) => !current)}
            reconnectStream={retrySnapshot}
            {...(teamSelected
              ? {
                  groupDetailsOpen: showContext,
                  toggleGroupDetails: () => {
                    setShowWorkflows(false);
                    if (!showContext) teamContextReturnFocusRef.current = activeElement();
                    setShowContext((current) => !current);
                  },
                }
              : {})}
            actions={
              <>
                {conversation.sessionId === undefined && !teamSelected
                  ? null
                  : conversationLocation}
                {headerActions}
              </>
            }
          />
          {showSessions ? (
            <button
              type="button"
              className={navigationStyles["sidebar-backdrop"]}
              aria-label={t("closeConversations")}
              onClick={closeSessionNavigation}
            />
          ) : null}
          {showContext && teamSelected && narrowTeamContext ? (
            <button
              type="button"
              className={contextStyles["context-panel-backdrop"]}
              aria-label={controlsT("closeGroupDetails")}
              onClick={() => setShowContext(false)}
            />
          ) : null}
          <Sidebar
            dispatchResult={dispatchResult}
            footer={navigationFooter}
            {...(sessionNavigation === undefined ? {} : { navigation: sessionNavigation })}
            snapshot={snapshot}
            dispatch={dispatch}
            pendingActionTypes={pendingActionTypes}
            drawerOpen={showSessions}
            collapsed={sidebarCollapsed}
            expandSidebar={() => setSidebarCollapsed(false)}
            navigationRef={sessionDrawerRef}
            onKeyDown={sessionFocusBoundary.handleKeyDown}
            onNavigate={() => {
              closeSessionNavigation();
              setShowWorkflows(false);
              setShowCommands(false);
            }}
            onGroupCreated={(mode) => {
              if (mode === "coordinated") setShowContext(true);
            }}
            openSettings={() =>
              openSettingsPanel(showSessions ? sessionReturnFocusRef.current : undefined)
            }
          />
          <section
            className={cx(shellStyles["main"], selectedViewIsEmpty && shellStyles["is-empty"])}
            data-ui-conversation-main={!teamSelected ? true : undefined}
            data-ui-team-main={teamSelected ? true : undefined}
            data-ui-empty={selectedViewIsEmpty ? "true" : "false"}
            aria-label={t(teamSelected ? "groupConversation" : "conversation")}
            inert={
              showSessions || (showContext && teamSelected && narrowTeamContext) ? true : undefined
            }
          >
            {snapshotError === undefined ? null : (
              <AvailabilityNotice
                message={snapshotError}
                retrying={snapshotRetrying}
                retry={retrySnapshot}
              />
            )}
            {error === undefined ? null : (
              <div className={shellStyles["error"]} role="alert" data-ui-error>
                <span>
                  {uploadError === undefined
                    ? error
                    : attachmentUploadMessageText(uploadError, controlsT)}
                </span>
                <button
                  type="button"
                  onClick={() => setError(undefined)}
                  aria-label={t("dismissError")}
                >
                  <X size={15} />
                </button>
              </div>
            )}
            {teamSelected ? (
              <>
                <TeamTimeline
                  snapshot={snapshot}
                  dispatch={dispatch}
                  dispatchResult={dispatchResult}
                  client={client}
                  onSnapshot={adoptArrivedSnapshot}
                  onError={setError}
                />
                <TeamComposer
                  key={snapshot.team.conversationId}
                  snapshot={snapshot}
                  dispatch={dispatch}
                  drafts={drafts}
                />
              </>
            ) : (
              <>
                <ConversationTimeline
                  snapshot={snapshot}
                  dispatch={dispatch}
                  client={client}
                  onSnapshot={adoptArrivedSnapshot}
                  onError={setError}
                />
                {conversationIsEmpty ? (
                  <div className={conversationStyles["empty-stage"]} data-ui-empty-stage>
                    <EmptyGreeting />
                    {composerDock}
                    <QuickStarts
                      snapshot={snapshot}
                      dispatch={dispatch}
                      onSelectPrompt={selectQuickStart}
                    />
                  </div>
                ) : (
                  composerDock
                )}
              </>
            )}
          </section>
          {showWorkflows ? (
            <WorkflowsPanel
              key={conversation.sessionId ?? "new"}
              snapshot={snapshot}
              busy={workflowBusy || uploading}
              dispatch={dispatch}
              draft={workflowDrafts.get(conversation.sessionId ?? "new") ?? {}}
              changeDraft={(field, value, expected) => {
                const scope = conversation.sessionId ?? "new";
                {
                  const draft = workflowDrafts.get(scope);
                  // An accepted asynchronous dismissal must not erase a newer question.
                  if (expected !== undefined && (draft?.[field] ?? "") !== expected) return;
                  workflowDrafts.set(scope, { ...draft, [field]: value });
                  renderWorkflowDrafts((previous) => previous + 1);
                }
              }}
              onClose={() => {
                setShowWorkflows(false);
                shellElement
                  ?.querySelector<HTMLButtonElement>('[data-ui-action="open-add-menu"]')
                  ?.focus();
              }}
            />
          ) : showContext && teamSelected ? (
            <TeamContext
              dispatchResult={dispatchResult}
              snapshot={snapshot}
              dispatch={dispatch}
              pendingActionTypes={pendingActionTypes}
              onClose={() => setShowContext(false)}
              panelRef={teamContextRef}
              mobile={narrowTeamContext}
              onKeyDown={teamContextFocusBoundary.handleKeyDown}
            />
          ) : null}
        </div>
        {showSettings ? (
          <SettingsPage
            pageRef={settingsPageRef}
            connectionSettings={connectionSettings}
            {...(settingsSelectionRequest === undefined
              ? {}
              : { selectionRequest: settingsSelectionRequest })}
            client={client}
            snapshot={snapshot}
            dispatch={dispatch}
            dispatchResult={dispatchResult}
            refreshError={snapshotError}
            refreshing={snapshotRetrying}
            retryRefresh={retrySnapshot}
            selectedSection={settingsSection}
            onSectionChange={setSettingsSection}
            onSnapshot={adoptArrivedSnapshot}
            onError={setError}
            onClose={closeSettingsPanel}
            onKeyDown={settingsFocusBoundary.handleKeyDown}
          />
        ) : null}
      </main>
    </PortalContainerProvider>
  );
}

const LAYERED_CONTROL = '[role="listbox"], [role="menu"], [role="dialog"], [role="alertdialog"]';

function hasOpenSettingsLayer(root: ParentNode | null | undefined): boolean {
  return root?.querySelector('[data-ui-settings-subdialog], [role="alertdialog"]') != null;
}

function isWorkflowActionType(type: Action["type"]): boolean {
  return (
    type === "start-side-query" ||
    type === "cancel-side-query" ||
    type === "dismiss-side-query" ||
    type === "start-plan-generation" ||
    type === "cancel-plan-generation" ||
    type === "dismiss-plan-generation" ||
    type === "revise-plan-proposal" ||
    type === "decide-plan-proposal" ||
    type === "execute-plan-proposal" ||
    type === "start-goal" ||
    type === "pause-goal" ||
    type === "resume-goal" ||
    type === "cancel-goal"
  );
}

function inFlightActionKey(action: Action): string {
  if (action.type === "read-projects") return `${action.type}:${action.input.conversationId}`;
  if (action.type === "mutate-queued-message") return `${action.type}:${action.input.itemId}`;
  return action.type === "resolve-conversation-approval"
    ? `${action.type}:${action.input.approvalId}`
    : action.type;
}

function createRequestId(): string {
  const randomUuid = globalThis.crypto?.randomUUID;
  if (randomUuid === undefined) {
    throw new Error("The browser client requires crypto.randomUUID");
  }
  return randomUuid.call(globalThis.crypto);
}

function activeElement(): HTMLElement | null {
  return document.activeElement instanceof HTMLElement ? document.activeElement : null;
}
