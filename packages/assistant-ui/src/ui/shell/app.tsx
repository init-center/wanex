import type { DraftSkill } from "../../client/contracts.js";
import { MemoryRefreshContext, memoryScopeKey } from "../shared/memory-refresh.js";
import { ConversationMemory } from "../shared/conversation-memory.js";
import { ReasoningVisibility, rendererPreferences, isSendKey } from "../shared/renderer-preferences.js";
import { useAppearanceTransition } from "./appearance-transition.js";
import { UserInputCard } from "../composer/user-input.js";
import { ApprovalPanel } from "../conversation/approval.js";
import { ResultsReader, useResultsSelection } from "../resources/reader.js";
import {
  extractSubmittedCardKeys,
  isHtmlArtifactResource,
  isMcpAppMediaType,
} from "@wanex/assistant/ui-cards";
import { ResultReaderContext, conversationResults } from "../resources/results.js";
import { CardInteractionContext } from "../cards/card-context.js";
import { WorkspacePanel, type PanelPage } from "../workbench/panel.js";
import { WorkbenchFileContext, type WorkbenchFileTarget } from "../workbench/open-file-context.js";
import { PanelLeft, PanelRight } from "../icons/index.js";
import { primaryModifierLabel } from "../navigation/shortcuts.js";
import { useComposerPrediction } from "../composer/use-prediction.js";
import { ComposerAssistantPicker } from "../composer/assistant-picker.js";
import { assistantComposerSnapshot, type AssistantDraft } from "../composer/assistant-model.js";
import { summarizeAssistant, type AssistantSummary } from "@wanex/assistant/assistants";
import composerStyles from "../composer/styles.module.css";
import sharedStyles from "../shared/styles.module.css";
import shellStyles from "./styles.module.css";
import navigationStyles from "../navigation/styles.module.css";
import contextStyles from "../context/styles.module.css";
import conversationStyles from "../conversation/styles.module.css";
import { ListCollapse, RotateCcw, ArrowUp, Command, Download, FolderOpen, GitBranch, ListChecks, MessageCircleQuestion, Moon, Plus, Search, Settings2, Square, Target, X } from "../icons/index.js";
import {
  downloadConversationMarkdown,
  formatConversationMarkdown,
  formatTeamConversationMarkdown,
} from "../conversation/export-markdown.js";
import { ForkConversationDialog } from "../conversation/fork-dialog.js";
import { ProviderOnboardingCard } from "../conversation/onboarding.js";
import { StatusToast } from "../primitives/toast.js";
import {
  Activity,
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
import type { AppProps, Client, ClientEvent, NavigationSession } from "../../client/contracts.js";
import { ArchivedConversationPreviewDialog } from "../settings/archived-preview.js";
import { SettingsPage, type SettingsSectionId } from "../settings/page.js";
import { DockedSideQuery, ConversationActionPanel, type ConversationPanelKind } from "../conversation-actions/panel.js";
import { PlanModeControl, GoalModeControl, GoalProgress } from "../conversation-actions/controls.js";
import {
  GoalConfigDialog,
  buildStartGoalOptions,
  countGoalConfigOptions,
  parseGoalConfigDraft,
  serializeGoalConfigDraft,
  type GoalConfigDraft,
} from "../conversation-actions/goal-form.js";
import { CommandPalette } from "../commands/palette.js";
import type { Shortcut } from "../commands/catalog.js";
import { ComposerCommandList, slashToken, matchingComposerCommands, navigateComposerCommands, useComposerCommands, type ComposerCommand } from "../composer/commands.js";
import { McpPromptArgumentsDialog, useMcpComposerCommands } from "../composer/mcp-prompts.js";
import { ComposerFileMentionList, applyAtFileMention, atFileToken, navigateComposerFileMentions, useComposerFileMentions } from "../composer/file-mentions.js";
import { requestKey } from "../shared/request-key.js";
import { useSkillCommands, SkillChip } from "../composer/skills.js";
import { useContextCompaction } from "../conversation/context-compaction-control.js";
import { ConversationStatisticsView } from "../conversation/statistics.js";
import { useFocusBoundary } from "../shared/focus-boundary.js";
import { installScrollReveal } from "../shared/scroll-reveal.js";
import { captureReturnFocus } from "../shared/active-layer.js";
import { AvailabilityNotice, InitialLoading, InitialUnavailable } from "../shared/availability.js";
import {
  AttachmentTray,
  ComposerModelPicker,
  ComposerReasoningPicker,
  ComposerReasoningNotice,
  ComposerAddMenu,
} from "../composer/controls.js";
import { useVoiceInput } from "../composer/use-voice-input.js";
import { SpeechPlaybackProvider, useSpeechPlayback } from "../conversation/speech-playback.js";
import { projectMessageClipboardText } from "../conversation/content.js";
import { ComposerVoiceControl, ComposerVoiceNotice } from "../composer/voice-button.js";
import { PermissionSelector } from "../composer/permissions.js";
import { ConversationQueue } from "../composer/queue.js";
import {
  actionType as composerActionType,
  placeholder as composerPlaceholder,
  type ComposerMode,
} from "../composer/model.js";
import { TeamContext } from "../team/context.js";
import type { EmptyStateSuggestion } from "../conversation/suggestions.js";
import { ConversationTimeline, EmptyGreeting, QuickStarts } from "../conversation/timeline.js";
import {
  ConversationScrollMemoryProvider,
  createConversationScrollMemory,
} from "../conversation/scroll.js";
import { Sidebar } from "../navigation/sidebar.js";
import { ShortcutsDialog } from "../navigation/shortcuts-dialog.js";
import {
  createSessionHistory,
  recordSelectionHistory,
  selectionHistoryKey,
  stepSessionHistoryBack,
  stepSessionHistoryForward,
  type SelectionHistoryEntry,
  type SessionHistoryState,
} from "../navigation/session-history.js";
import { Topbar } from "../navigation/topbar.js";
import { TeamComposer } from "../team/composer.js";
import { TeamTimeline, type TeamTimelineHandle } from "../team/timeline.js";
import type { DispatchAction, DispatchActionResult } from "../shared/action.js";
import { cx } from "../cx.js";
import { PortalContainerProvider } from "../primitives/portal.js";
import { useSnapshotSync } from "./use-snapshot-sync.js";
import { TransientStreamContext, useTransientAttemptId } from "./transient-stream-store.js";
import {
  useAttachmentUpload,
  attachmentUploadMessageText,
  type AttachmentUploadMessage,
} from "../composer/use-attachment-upload.js";
import { AppLanguageProvider, useAppTranslation } from "../../i18n/provider.js";
import { resolveLocale } from "../../i18n/locale.js";
import type {
  ForkSessionWorkspaceFoldersMode,
  LanguagePreference,
  WorkspaceFolderReadModel,
} from "@wanex/assistant";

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
      <SpeechPlaybackProvider client={owner} language={locale}>
        <AppView key={view.generation} {...props} onLanguagePreference={onLanguagePreference} />
      </SpeechPlaybackProvider>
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

function isTeamFailurePresented(snapshot: Snapshot, message: string | undefined): boolean {
  const selection = snapshot.view.selection;
  return message !== undefined && selection?.kind === "team" &&
    snapshot.team.state === "failed" &&
    snapshot.team.conversationId === selection.conversationId &&
    snapshot.team.message === message;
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
  workspaceTools,
  connectionSettings,
  openSettingsSection,
  onSettingsRequestHandled,
  openShortcutsRequest,
  onShortcutsRequestHandled,
  drafts: suppliedDrafts,
  workflowDrafts: suppliedWorkflowDrafts,
  onLanguagePreference,
}: AppProps & {
  readonly onLanguagePreference: (preference: LanguagePreference | undefined) => void;
}): ReactNode {
  const appearanceTransition = useAppearanceTransition();
  const { t, i18n } = useAppTranslation("shell");
  const { t: assistantT } = useAppTranslation("assistants");
  const { t: controlsT } = useAppTranslation("controls");
  const { t: commandsT } = useAppTranslation("commands");
  const lifetime = useMemo(() => ({ active: false }), []);
  const scrollMemory = useMemo(() => createConversationScrollMemory(), []);
  const warmSandboxSeqRef = useRef(0);
  const warmSandboxClientRef = useRef(client);
  const [warmSandboxSessions, setWarmSandboxSessions] = useState<readonly WarmSandboxSession[]>([]);
  useLayoutEffect(() => {
    lifetime.active = true;
    return () => {
      lifetime.active = false;
    };
  }, [lifetime]);
  const predictionEventObserver = useRef<((event: ClientEvent) => void) | undefined>(undefined);
  const teamTimelineRef = useRef<TeamTimelineHandle>(null);
  const [exportToast, setExportToast] = useState<"conversation" | "reply">();
  const [pendingFork, setPendingFork] = useState<{
    readonly sessionId: string;
    readonly cursor?: string;
    readonly effectsPossible: boolean;
    readonly folders: readonly WorkspaceFolderReadModel[];
    readonly dispatchAction?: DispatchAction;
  }>();
  const [forking, setForking] = useState(false);
  const [forkError, setForkError] = useState<string>();
  const [forkToast, setForkToast] = useState<{
    readonly sourceSessionId: string;
    readonly variant: "created" | "edited";
  }>();
  const [jumpTarget, setJumpTarget] = useState<{
    readonly sessionId: string;
    readonly sequence: number;
    readonly nonce: number;
    readonly query?: string;
  }>();
  const jumpNonce = useRef(0);
  const bootstrapSnapshot = useRef(initialSnapshot).current;
  const {
    snapshot,
    transientStreamStore,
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
  } = useSnapshotSync(client, bootstrapSnapshot, (event) =>
    predictionEventObserver.current?.(event),
  );
  useLayoutEffect(() => {
    if (navigationSnapshot !== undefined) adoptArrivedSnapshot(navigationSnapshot);
  }, [navigationSnapshot, adoptArrivedSnapshot]);
  const resultScope =
    snapshot?.view.selection?.kind === "team"
      ? `team:${snapshot.view.selection.conversationId}`
      : (snapshot?.conversation.sessionId ?? "new");
  const resultReader = useResultsSelection(resultScope);
  const results = conversationResults(snapshot);
  // An explicitly opened historical card carries already admitted evidence.
  // Keep it within this selection scope; native read/mutation checks still apply.
  if (resultReader.entry && !results.some((entry) => entry.key === resultReader.entry!.key))
    results.unshift(resultReader.entry);
  const { t: workbenchT } = useAppTranslation("workbench");
  const { t: workflowT } = useAppTranslation("workflows");
  const { t: conversationT } = useAppTranslation("conversation");
  const snapshotError = snapshotErrorIsFallback ? t("webRequestFailed") : rawSnapshotError;
  const canonicalLanguage = languagePreference(snapshot);
  const languageAvailable = snapshot?.status.ok === true || snapshot?.settings.ok === true;
  useLayoutEffect(() => {
    if (languageAvailable) onLanguagePreference(canonicalLanguage);
  }, [canonicalLanguage, languageAvailable, onLanguagePreference]);
  const [ownedDrafts] = useState(
    () =>
      new Map<
        string,
        {
          readonly text: string;
          readonly skill?: DraftSkill;
          readonly picks?: readonly import("@wanex/assistant/team").TeamMention[];
          readonly admissionKey?: string;
          readonly discussionStyle?: "auto" | "sequential" | "independent";
          readonly queued?: readonly import("../../client/contracts.js").QueuedTeamMessage[];
        }
      >(),
  );
  const drafts = suppliedDrafts ?? ownedDrafts;
  const [teamDraftRevision, setTeamDraftRevision] = useState(0);
  const [dragActive, setDragActive] = useState(false);
  const dragDepth = useRef(0);
  const draftKey = snapshot?.conversation.sessionId ?? "__new__";
  const [assistantDrafts, setAssistantDrafts] = useState<ReadonlyMap<string, AssistantDraft>>(
    () => new Map(),
  );
  const lastAssistant = snapshot?.home.ok ? snapshot.home.value?.conversationAssistant : undefined;
  const assistantDraft = assistantDrafts.get(draftKey) ?? lastAssistant ?? {
      assistant: null,
    };
  const currentAssistant = assistantDraft.assistant;
  const assistantChanged = currentAssistant?.id !== lastAssistant?.assistant?.id;
  const composerSnapshot = useMemo(
    () =>
      snapshot === undefined ? undefined : assistantComposerSnapshot(snapshot, assistantDraft),
    [snapshot, assistantDraft],
  );
  const chooseAssistant = (assistant: AssistantSummary | null): void => {
    if (assistant?.id === currentAssistant?.id) return;
    if (drafts.get(draftKey)?.skill) { draftRevision.current++; setDraft(draft, null); }
    setAssistantDrafts((current) => {
      const next = new Map(current);
      if (assistant?.id === lastAssistant?.assistant?.id) next.delete(draftKey);
      else next.set(draftKey, { assistant });
      return next;
    });
  };
  const [, renderDraft] = useState(0);
  const draft = drafts.get(draftKey)?.text ?? "";
  const draftSkill = drafts.get(draftKey)?.skill;
  const setDraft = (value: string, skill: DraftSkill | null | undefined = draftSkill): void => {
    drafts.set(draftKey, { text: value, ...(skill ? { skill } : {}) });
    renderDraft((value) => value + 1);
  };
  const draftRevision = useRef(0);
  const starterDraft = useRef<{ key: string; revision: number } | undefined>(undefined);
  const queueAdmission = useRef<
    | {
        key: string;
        requestId: string;
        action: Extract<Action, { type: "queue-guided-follow-up" }>;
      }
    | undefined
  >(undefined);
  const retryAdmission = useRef<{ key: string; requestId: string } | undefined>(undefined);
  const goalAdmission = useRef<{ key: string; action: Extract<Action, { type: "start-goal" }> } | undefined>(undefined);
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
  const [memoryRevisions, setMemoryRevisions] = useState<Readonly<Record<string, number>>>({});
  const notifyMemoryChange = useCallback((scope: import("@wanex/assistant/memories").MemoryScope) => {
    const key = memoryScopeKey(scope);
    setMemoryRevisions(previous => ({ ...previous, [key]: (previous[key] ?? 0) + 1 }));
  }, []);
  const memoryRefresh = useMemo(() => ({ revisions: memoryRevisions, notify: notifyMemoryChange }),
    [memoryRevisions, notifyMemoryChange]);
  const [showContext, setShowContext] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [settingsSection, setSettingsSection] = useState<SettingsSectionId>();
  const [settingsSelectionRequest, setSettingsSelectionRequest] = useState<{
    id: number;
    section: "models" | "connections";
    focus?: "voice-input";
  }>();
  const settingsRequestSeqRef = useRef(0);
  const [showSessions, setShowSessions] = useState(false);
  const [previewArchivedSession, setPreviewArchivedSession] = useState<{
    readonly session: NavigationSession;
    readonly sequence?: number;
    readonly query?: string;
  }>();
  const initialPrefs = rendererPreferences(bootstrapSnapshot);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(
    () => initialPrefs?.sidebarCollapsed === true,
  );
  const [actionPanel, setActionPanel] = useState<"goal">();
  const [goalConfigDialog, setGoalConfigDialog] = useState<"options" | "start">();
  const [goalConfigError, setGoalConfigError] = useState<string>();
  const [asideOpen, setAsideOpen] = useState(false);
  const [showWorkbench, setShowWorkbench] = useState(false);
  const [panelWidth, setPanelWidth] = useState<number | undefined>(() =>
    typeof initialPrefs?.workbenchPanelWidth === "number"
      ? initialPrefs.workbenchPanelWidth
      : undefined,
  );
  const [workbenchResizing, setWorkbenchResizing] = useState(false);
  const layoutHydrated = useRef(initialPrefs !== undefined);
  useEffect(() => {
    const prefs = rendererPreferences(snapshot);
    if (prefs === undefined) return;
    if (!layoutHydrated.current) {
      layoutHydrated.current = true;
      if (prefs.sidebarCollapsed !== undefined) setSidebarCollapsed(prefs.sidebarCollapsed);
      if (typeof prefs.workbenchPanelWidth === "number") setPanelWidth(prefs.workbenchPanelWidth);
    }
  }, [snapshot]);
  const [workbenchFileRequest, setWorkbenchFileRequest] = useState<WorkbenchFileTarget>();
  const workbenchFileNonce = useRef(0);
  const workbenchOpener = useRef<HTMLElement | null>(null);
  const lastPanel = useRef<PanelPage | undefined>(undefined);
  const [toolPage, setToolPage] = useState<`tool_${string}`>();
  const workbenchOpen = showWorkbench || resultReader.open || actionPanel !== undefined || showContext;
  const selectedPanel: PanelPage | undefined = toolPage ?? (resultReader.open ? "results" : actionPanel ?? (showContext ? "members" : undefined));
  if (selectedPanel !== undefined) lastPanel.current = selectedPanel;
  function closeWorkbench(): void { workbenchOpener.current = null; setShowWorkbench(false); setToolPage(undefined); resultReader.close(); setActionPanel(undefined); setShowContext(false); }
  function selectPanel(page: PanelPage): void {
    const group = snapshot?.view.selection?.kind === "team";
    if ((page === "members" && !group) || (page === "goal" && group)) page = group ? "members" : "results";
    setShowWorkbench(true); setToolPage(undefined); resultReader.close(); setActionPanel(undefined); setShowContext(false);
    if (page === "results") resultReader.show(undefined);
    else if (page === "goal") setActionPanel(page);
    else if (page === "members") setShowContext(true);
    else setToolPage(page);
  }
  const actionReturnFocusRef = useRef<HTMLElement | null>(null);
  const actionCloseFocus = useRef<"menu" | "composer" | undefined>(undefined);
  useLayoutEffect(() => {
    if (actionPanel !== undefined || asideOpen || actionCloseFocus.current === undefined) return;
    const target = actionCloseFocus.current;
    actionCloseFocus.current = undefined;
    if (target === "composer") composerRef.current?.focus();
    else shellElement?.querySelector<HTMLElement>('[data-ui-action="open-add-menu"]')?.focus();
  }, [actionPanel, asideOpen, shellElement]);
  const [ownedWorkflowDrafts] = useState(() => new Map<string, Readonly<Record<string, string>>>());
  const workflowDrafts = suppliedWorkflowDrafts ?? ownedWorkflowDrafts;
  const [, renderWorkflowDrafts] = useState(0);
  const modeScope = snapshot?.conversation.sessionId ?? "new";
  const modeDraft = workflowDrafts.get(modeScope);
  const modePreference = modeDraft?.planModeOperation === (snapshot?.conversation.operationId ?? "") ? modeDraft?.planMode : undefined;
  const goalMode = workflowDrafts.get(modeScope)?.goalMode === "on";
  const goalConfigDraft = parseGoalConfigDraft(modeDraft?.goalConfig);
  const goalConfigCount = countGoalConfigOptions(goalConfigDraft);
  const saveGoalConfigDraft = (next: GoalConfigDraft): void => {
    workflowDrafts.set(modeScope, {
      ...workflowDrafts.get(modeScope),
      goalConfig: serializeGoalConfigDraft(next),
    });
    renderWorkflowDrafts((value) => value + 1);
  };
  const planning = modePreference === "on" || (modePreference !== "off" && snapshot?.conversation.operation?.conversationMode === "plan");
  const editingPlan = planning && snapshot?.conversation.operation?.plan?.ready === true && modeDraft?.planEditOperation === snapshot.conversation.operationId;
  const setPlanning = (enabled: boolean, editing = false): void => {
    const operationId = snapshot?.conversation.operationId ?? "";
    workflowDrafts.set(modeScope, {
      ...workflowDrafts.get(modeScope),
      planMode: enabled ? "on" : "off",
      planModeOperation: operationId,
      planEditOperation: enabled && editing ? operationId : "",
      ...(enabled ? { goalMode: "off" } : {}),
    });
    renderWorkflowDrafts(value => value + 1);
    prediction.dismiss();
  };
  const setGoalMode = (enabled: boolean): void => {
    workflowDrafts.set(modeScope, { ...workflowDrafts.get(modeScope), goalMode: enabled ? "on" : "off", ...(enabled ? { planMode: "off", planModeOperation: snapshot?.conversation.operationId ?? "", planEditOperation: "" } : {}) });
    renderWorkflowDrafts(value => value + 1);
    prediction.dismiss();
  };
  useLayoutEffect(() => { setActionPanel(undefined); setAsideOpen(false); setGoalConfigDialog(undefined); setGoalConfigError(undefined); }, [snapshot?.conversation.sessionId]);
  useEffect(() => installScrollReveal(), []);

  const [commandLayer, setCommandLayer] = useState<{ open: boolean; source: "search" | "extensions" }>({
    open: false, source: "search",
  });
  const [findLayer, setFindLayer] = useState<{ open: boolean; nonce: number }>({
    open: false, nonce: 0,
  });
  const findReturnFocusRef = useRef<HTMLElement | null>(null);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const navHistoryRef = useRef<SessionHistoryState>(createSessionHistory());
  const navHistoryExpectedRef = useRef<string | undefined>(undefined);
  const showCommands = commandLayer.open;
  const closeCommands = () => setCommandLayer(layer => layer.open ? { ...layer, open: false } : layer);
  const openConversationFind = () => {
    if (!findLayer.open) findReturnFocusRef.current = activeElement();
    closeCommands();
    setFindLayer((layer) => ({ open: true, nonce: layer.nonce + 1 }));
  };
  const closeConversationFind = () => {
    setFindLayer((layer) => (layer.open ? { ...layer, open: false } : layer));
    const returnTarget = findReturnFocusRef.current;
    findReturnFocusRef.current = null;
    if (returnTarget && returnTarget.isConnected) returnTarget.focus();
  };
  useLayoutEffect(() => {
    setFindLayer((layer) => (layer.open ? { ...layer, open: false } : layer));
    findReturnFocusRef.current = null;
  }, [snapshot?.conversation.sessionId, snapshot?.team.conversationId, snapshot?.view.selection?.kind]);
  useEffect(() => {
    const selection = snapshot?.view.selection;
    const entry: SelectionHistoryEntry | undefined =
      selection?.kind === "team"
        ? { kind: "team", conversationId: selection.conversationId }
        : snapshot?.conversation.sessionId !== undefined
          ? { kind: "session", sessionId: snapshot.conversation.sessionId }
          : undefined;
    if (entry === undefined) return;
    const key = selectionHistoryKey(entry);
    if (navHistoryExpectedRef.current === key) {
      navHistoryExpectedRef.current = undefined;
      return;
    }
    navHistoryExpectedRef.current = undefined;
    navHistoryRef.current = recordSelectionHistory(navHistoryRef.current, entry);
  }, [snapshot?.view.selection, snapshot?.conversation.sessionId]);
  const handledSettingsRequest = useRef<number | undefined>(undefined);
  const handledShortcutsRequest = useRef<number | undefined>(undefined);
  const composerRef = useRef<HTMLTextAreaElement | null>(null);
  const [caret, setCaret] = useState<number>();
  const slash = useComposerCommands(draftKey);
  const asideFromComposer = useRef(false);
  const sessionDrawerRef = useRef<HTMLElement | null>(null);
  const sessionReturnFocusRef = useRef<HTMLElement | null>(null);
  const teamContextRef = useRef<HTMLElement | null>(null);
  const settingsPageRef = useRef<HTMLElement | null>(null);
  const settingsCloseRequest = useRef<(() => void) | undefined>(undefined);
  const settingsReturnFocusRef = useRef<HTMLElement | null>(null);
  const commandReturnFocusRef = useRef<HTMLElement | null>(null);
  const [narrowTeamContext, setNarrowTeamContext] = useState(
    () => typeof window !== "undefined" && window.matchMedia("(max-width: 1180px)").matches,
  );

  const teamCanUpload =
    snapshot?.view.selection?.kind === "team" &&
    snapshot.team.state === "ready" &&
    snapshot.team.page?.conversation.state === "open";
  const { uploading, isUploading, uploadFiles } = useAttachmentUpload({
    client,
    ...(snapshot?.view.selection?.kind === "team" || snapshot?.conversation.sessionId === undefined
      ? {}
      : { sessionId: snapshot.conversation.sessionId }),
    canUpload:
      !connectionUnavailable &&
      composerSnapshot?.view.conversationAttachmentCanUpload === true &&
      (snapshot?.view.selection?.kind !== "team" || teamCanUpload),
    unavailableMessage:
      composerSnapshot?.view.conversationAttachmentMessage ?? t("attachmentConversation"),
    ...(composerSnapshot?.view.conversationAttachmentMessageCode !== undefined
      ? {
          unavailableDisplayMessage: {
            key: `attachmentGate.${composerSnapshot.view.conversationAttachmentMessageCode}` as const,
          },
        }
      : {}),
    beginRequest: beginSnapshotRequest,
    onSnapshot: adoptSnapshot,
    onError: setError,
    onErrorMessage: setUploadError,
  });

  const [composing, setComposing] = useState(false);
  const prediction = useComposerPrediction({
    client,
    snapshot,
    draft,
    assistantChanged,
    blocked:
      (!assistantChanged && JSON.stringify(assistantDraft.overrides) !== JSON.stringify(lastAssistant?.overrides)) ||
      planning ||
      goalMode ||
      composing ||
      uploading ||
      connectionUnavailable === true ||
      navigationPending === true ||
      showSettings ||
      showCommands ||
      actionPanel !== undefined ||
      (snapshot?.view.conversationAttachments.length ?? 0) > 0 ||
      pendingActionTypes.has("submit-conversation") ||
      pendingActionTypes.has("edit-conversation") ||
      pendingActionTypes.has("set-active-model-endpoint"),
  });

  predictionEventObserver.current = prediction.onEvent;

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
    setSettingsSelectionRequest(
      openSettingsSection === undefined
        ? undefined
        : { id: openSettingsRequest, section: openSettingsSection },
    );
    setShowSessions(false);
    setShowSettings(true);
    onSettingsRequestHandled?.();
  }, [openSettingsRequest, openSettingsSection, onSettingsRequestHandled, showSettings]);

  useEffect(() => {
    if (
      openShortcutsRequest === undefined ||
      handledShortcutsRequest.current === openShortcutsRequest
    ) {
      return;
    }
    handledShortcutsRequest.current = openShortcutsRequest;
    setShowSessions(false);
    setShowSettings(false);
    closeCommands();
    setShowShortcuts(true);
    onShortcutsRequestHandled?.();
  }, [openShortcutsRequest, onShortcutsRequestHandled]);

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
        settingsCloseRequest.current?.();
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


  useEffect(() => {
    const mobile = window.matchMedia("(max-width: 860px)");
    const closeDesktopDrawer = () => {
      if (!mobile.matches) setShowSessions(false);
    };
    mobile.addEventListener("change", closeDesktopDrawer);
    return () => mobile.removeEventListener("change", closeDesktopDrawer);
  }, []);
  useEffect(() => {
    const media = window.matchMedia("(max-width: 1180px)");
    const update = () => setNarrowTeamContext(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);

  const endpoints = useMemo(
    () => (snapshot === undefined ? [] : conversationModelEndpoints(snapshot, false)),
    [snapshot],
  );

  const token = slashToken(draft, caret ?? draft.length);
  const fileMentionToken = atFileToken(draft, caret ?? draft.length);
  const ordinary = snapshot?.view.selection?.kind !== "team";
  const folderCount = snapshot?.view.workspaceFolders.folders.length ?? 0;
  const fileMentions = useComposerFileMentions({
    client,
    sessionId: snapshot?.view.workspaceFolders.sessionId ?? snapshot?.conversation.sessionId,
    token: fileMentionToken,
    enabled: ordinary && slash.visible && !!fileMentionToken && !token && folderCount > 0 && !composing,
  });
  function applyFileMention(hit: import("../../application/model.js").WorkspaceFileSearchHit): void {
    if (!fileMentionToken) return;
    const { nextText, nextCaret } = applyAtFileMention(draft, fileMentionToken, hit.insertPath);
    draftRevision.current += 1;
    setDraft(nextText);
    fileMentions.dismiss();
    const node = composerRef.current;
    if (node) {
      node.focus();
      requestAnimationFrame(() => {
        if (node === document.activeElement) node.setSelectionRange(nextCaret, nextCaret);
      });
    }
    setCaret(nextCaret);
  }
  const ordinarySkills = useSkillCommands(client.skillLibrary, [{ assistantId: currentAssistant?.id ?? null,
    ...(snapshot?.conversation.sessionId ? { sessionId: snapshot.conversation.sessionId } : {}) }],
    ordinary && slash.visible && !!token && !composing && !goalMode && !editingPlan, skill => {
      if (!token) return;
      draftRevision.current++;
      setDraft(draft.slice(0, token.start) + draft.slice(token.end), skill);
      const node = composerRef.current;
      if (node) { node.focus(); requestAnimationFrame(() => { if (node === document.activeElement) node.setSelectionRange(token.start, token.start); }); }
      setCaret(token.start);
    });
  const mcpComposer = useMcpComposerCommands({
    mcpSettings: client.mcpSettings,
    active: ordinary && slash.visible && !!token && !composing && !goalMode && !editingPlan,
    tokenRange: token ? { start: token.start, end: token.end } : undefined,
    onInsertText: (inserted, range) => {
      const start = range ? Math.min(range.start, draft.length) : draft.length;
      const end = range ? Math.min(Math.max(range.end, start), draft.length) : draft.length;
      const nextText = `${draft.slice(0, start)}${inserted}${draft.slice(end)}`;
      const nextCaret = start + inserted.length;
      draftRevision.current += 1;
      setDraft(nextText);
      slash.dismiss();
      const node = composerRef.current;
      if (node) {
        node.focus();
        requestAnimationFrame(() => {
          if (node === document.activeElement) node.setSelectionRange(nextCaret, nextCaret);
        });
      }
      setCaret(nextCaret);
    },
    onError: (message) => setError(message),
  });
  const compaction = useContextCompaction({ client: navigationPending ? undefined : client,
    sessionId: snapshot?.conversation.sessionId, enabled: ordinary && (snapshot?.conversation.operation?.statistics?.providerInvocations ?? 0) > 0,
    busy: navigationPending || !snapshot?.conversation.canSubmit || snapshot?.conversation.state === "recovery_required",
    onSnapshot: adoptArrivedSnapshot });
  const speech = useSpeechPlayback();
  const voiceAuthoredDraftRef = useRef<string | undefined>(undefined);
  const pendingAutoSpeakRef = useRef<{ readonly sessionId?: string; readonly previousRowId?: string } | undefined>(undefined);
  const voiceLanguage =
    typeof document === "undefined" ? undefined : document.documentElement.lang || undefined;
  const voiceInput = useVoiceInput({
    client,
    ...(voiceLanguage === undefined ? {} : { language: voiceLanguage }),
    onTranscript: (text) => {
      draftRevision.current += 1;
      voiceAuthoredDraftRef.current = draftKey;
      setDraft(draft.trim().length > 0 ? `${draft.trimEnd()} ${text}` : text);
      requestAnimationFrame(() => composerRef.current?.focus());
    },
  });
  useEffect(() => {
    if (voiceInput.state === "recording") {
      speech?.stop();
    }
  }, [voiceInput.state, speech]);
  const observedConversation = snapshot?.conversation;
  useEffect(() => {
    const pending = pendingAutoSpeakRef.current;
    if (pending === undefined || !speech?.autoSpeakAfterVoiceInput || observedConversation === undefined) {
      return;
    }
    if (pending.sessionId !== undefined && observedConversation.sessionId !== pending.sessionId) {
      pendingAutoSpeakRef.current = undefined;
      return;
    }
    if (["running", "queued", "waiting", "cancel_requested"].includes(observedConversation.state)) {
      return;
    }
    const lastCompletedAssistant = [...observedConversation.historyRows]
      .reverse()
      .find(
        (row) =>
          row.role === "assistant" &&
          (row.status === "completed" || row.status === "succeeded"),
      );
    if (lastCompletedAssistant === undefined || lastCompletedAssistant.id === pending.previousRowId) {
      return;
    }
    const text = projectMessageClipboardText(lastCompletedAssistant);
    pendingAutoSpeakRef.current = undefined;
    if (text && text.trim().length > 0) {
      speech.speak(lastCompletedAssistant.id, text);
    }
  }, [
    observedConversation?.sessionId,
    observedConversation?.state,
    observedConversation?.historyRows,
    speech,
  ]);
  const dispatchRef = useRef<DispatchAction | undefined>(undefined);
  const nextWarmSandboxSessions = useMemo(() => {
    const current = warmSandboxClientRef.current === client ? warmSandboxSessions : [];
    if (snapshot === undefined) {
      return current.length === 0 && warmSandboxSessions.length === 0
        ? warmSandboxSessions
        : current;
    }
    const next = reconcileWarmSandboxSessions({
      current,
      snapshot,
      teamSelected: snapshot.view.selection?.kind === "team",
      nextSeq: () => {
        warmSandboxSeqRef.current += 1;
        return warmSandboxSeqRef.current;
      },
    });
    return next.length === 0 && warmSandboxSessions.length === 0 ? warmSandboxSessions : next;
  }, [client, snapshot, warmSandboxSessions]);
  useEffect(() => {
    warmSandboxClientRef.current = client;
    if (nextWarmSandboxSessions !== warmSandboxSessions) {
      setWarmSandboxSessions(nextWarmSandboxSessions);
    }
  }, [client, nextWarmSandboxSessions, warmSandboxSessions]);
  const openWorkbenchFile = useMemo(
    () =>
      workspaceTools === undefined
        ? undefined
        : (request: { readonly relativePath: string; readonly folderName?: string }) => {
            workbenchFileNonce.current += 1;
            setShowContext(false);
            setActionPanel(undefined);
            resultReader.close();
            setShowWorkbench(true);
            setWorkbenchFileRequest({
              ...request,
              nonce: workbenchFileNonce.current,
            });
          },
    [workspaceTools, resultReader.close],
  );
  const openResultReader = useCallback(
    (key: string | undefined, entry?: Parameters<typeof resultReader.show>[1]) => {
      setShowContext(false);
      setActionPanel(undefined);
      setShowWorkbench(true);
      setToolPage(undefined);
      resultReader.show(key, entry);
    },
    [resultReader.show],
  );
  const cardSessionId = snapshot?.conversation.sessionId;
  const cardTeamSelected = snapshot?.view.selection?.kind === "team";
  const cardConversationState = snapshot?.conversation.state;
  const cardHistoryRows = snapshot?.conversation.historyRows;
  const cardSubmittedKeys = useMemo(
    () =>
      extractSubmittedCardKeys(
        (cardHistoryRows ?? []).flatMap((row) =>
          row.role === "user"
            ? row.parts.flatMap((part) => (part.type === "text" ? [part.text] : []))
            : [],
        ),
      ),
    [cardHistoryRows],
  );
  const cardSubmitBusy = pendingActionTypes.has("submit-conversation");
  const cardInteractionValue = useMemo(
    () => ({
      ...(cardSessionId === undefined ? {} : { activeSessionId: cardSessionId }),
      conversationBusy:
        cardTeamSelected ||
        cardSubmitBusy ||
        (cardConversationState !== undefined &&
          ["running", "queued", "waiting", "cancel_requested"].includes(cardConversationState)),
      submittedCardKeys: cardSubmittedKeys,
      submitCardMessage: async (text: string, targetSessionId: string) => {
        if (cardTeamSelected || cardSessionId !== targetSessionId) return;
        await dispatchRef.current?.({
          type: "submit-conversation",
          input: {
            sessionId: targetSessionId,
            text,
          },
        });
      },
    }),
    [cardSessionId, cardTeamSelected, cardSubmitBusy, cardConversationState, cardSubmittedKeys],
  );
  const emptyTransientAttemptId = useTransientAttemptId(
    snapshot?.conversation,
    snapshot !== undefined &&
      snapshot.conversation.historyRows.length === 0 &&
      snapshot.conversation.state !== "running" &&
      snapshot.conversation.state !== "queued",
    transientStreamStore,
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
  const activeWarmSessionId =
    !teamSelected &&
    conversation.sessionId !== undefined &&
    nextWarmSandboxSessions.some((entry) => entry.sessionId === conversation.sessionId)
      ? conversation.sessionId
      : undefined;
  const teamOwnsError = isTeamFailurePresented(snapshot, error);
  const conversationIsEmpty =
    conversation.historyRows.length === 0 &&
    emptyTransientAttemptId === undefined &&
    conversation.state !== "running" &&
    conversation.state !== "queued";
  const selectedViewIsEmpty = teamSelected
    ? (snapshot.team.page?.messages.length ?? 0) === 0
    : conversationIsEmpty;
  const canQueue = conversation.canQueueFollowUp;
  const composerMode: ComposerMode = canQueue ? "queue" : "submit";
  const actionEnabled =
    !currentAssistant?.archived &&
    (goalMode ? composerSnapshot!.view.providerRunGate.canRun && !["active", "paused", "blocked", "cancel_requested"].includes(snapshot.goal.state) : composerMode === "submit"
      ? composerSnapshot!.view.conversationCanSubmit
      : composerSnapshot!.view.conversationCanQueueFollowUp && canQueue);
  const draftEnabled = conversation.state !== "recovery_required";
  const hasDraft = draft.trim().length > 0 || state.conversationAttachments.length > 0 || uploading;
  const showStop = conversation.canCancel && !hasDraft && !goalMode;

  async function dispatch(action: Action, clearDraftRevision?: number): Promise<boolean> {
    return (await dispatchResult(action, clearDraftRevision))?.ok === true;
  }
  dispatchRef.current = dispatch;

  const dispatchResult: DispatchActionResult = (action, clearDraftRevision) => {
    // Library editors and pickers own their safe error and retry presentation.
    if (action.type === "list-assistants" || action.type === "read-memories") {
      // A library observation must not replace transcript/reader state or enter
      // the snapshot generation race. Its caller owns loading and errors.
      if (!lifetime.active || connectionUnavailable) return Promise.resolve(undefined);
      return client.dispatchAction(action).catch(() => undefined);
    }
    if (action.type === "resolve-conversation-approval" || action.type === "answer-conversation-question") {
      const sessionId = action.input.sessionId ?? conversation.sessionId;
      return performAction(action, clearDraftRevision, true).then(result => {
        if (result?.ok !== false || !lifetime.active || draftSession.current !== sessionId) return result;
        const current = result.snapshot.conversation;
        const retained = current.sessionId === sessionId && (action.type === "resolve-conversation-approval"
          ? current.operation?.approvals?.items.some(item => item.approvalId === action.input.approvalId && item.approvalRevision === action.input.expectedApprovalRevision)
          : current.operation?.userInputs?.some(item => item.requestId === action.input.requestId && item.state === "pending"));
        // A changed canonical request can retire the card that owned this error.
        if (!retained) setError(conversationT(action.type === "resolve-conversation-approval" ? "approvalDecisionFailed" : "questionSendFailed"));
        return result;
      });
    }
    if (action.type === "start-side-query" || action.type === "cancel-side-query" || action.type === "dismiss-side-query") {
      const sessionId = conversation.sessionId, query = snapshot.sideQuery;
      return performAction(action, clearDraftRevision, true).then(result => {
        if (result?.ok === false && lifetime.active && draftSession.current === sessionId &&
          (result.snapshot.sideQuery.queryId !== query.queryId || result.snapshot.sideQuery.state !== query.state))
          setError(workflowT("asideActionFailed"));
        return result;
      });
    }
    if (action.type === "save-assistant" || action.type === "save-memory" || action.type === "decide-memory" || action.type === "configure-memory" ||
      action.type === "preview-command" || action.type === "execute-command" ||
      action.type === "create-team-conversation" || action.type === "set-team-coordinator" || action.type === "update-team-participant" ||
      action.type === "add-team-participant" || action.type === "close-team-conversation" ||
      action.type === "link-group-folder" || action.type === "pick-group-folder" || action.type === "mutate-queued-message" ||
      (action.type === "update-preferences" && showSettings))
      return performAction(action, clearDraftRevision, true);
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
      return performAction(action, clearDraftRevision, true).then(result => {
        const conversation = result?.snapshot.conversation;
        if (result?.ok === false && lifetime.active && draftSession.current === proposal.sessionId &&
          !(conversation?.sessionId === proposal.sessionId && conversation.operationId === proposal.operationId && conversation.operation?.plan?.ready))
          setError(workflowT(failureKey));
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
  };
  // The folder editor and full-access confirmation own feedback at the action.
  const dispatchFolderEditor: DispatchAction = async (action) =>
    (
      await performAction(
        action,
        undefined,
        action.type === "grant-workspace-folder" ||
          action.type === "set-workspace-folder-access" ||
          action.type === "revoke-workspace-folder" ||
          (action.type === "configure-workspace-permissions" && action.input.confirmFullAccess === true),
      )
    )?.ok === true;

  const performAction = async (
    action: Action,
    clearDraftRevision?: number,
    inlineFailure = false,
  ): ReturnType<DispatchActionResult> => {
    if (!lifetime.active || connectionUnavailable) return undefined;
    const appearanceOrigin = action.type === "update-preferences" && (action.input.preferences.theme || action.input.preferences.palette)
      ? document.querySelector(`[data-ui-preference="${action.input.preferences.theme ? "theme" : "palette"}"][data-ui-preference-value="${action.input.preferences.theme ?? action.input.preferences.palette}"]`)?.getBoundingClientRect()
        ?? (action.input.preferences.theme ? document.querySelector('[data-ui-action="toggle-theme"]')?.getBoundingClientRect() : undefined)
      : undefined;
    const actionKey = inFlightActionKey(action);
    if (inFlightActions.current.has(actionKey)) return undefined;
    inFlightActions.current.set(actionKey, action.type);
    setPendingActionTypes(new Set(inFlightActions.current.values()));
    const ownsFailure =
      inlineFailure ||
      (action.type === "regenerate-conversation" || action.type === "continue-conversation") ||
      action.type === "edit-conversation";
    const retryKey =
      (action.type === "regenerate-conversation" || action.type === "continue-conversation") ? JSON.stringify([action.type, action.input]) : undefined;
    if (retryKey !== undefined && retryAdmission.current?.key !== retryKey) {
      retryAdmission.current = { key: retryKey, requestId: createRequestId() };
    }
    setError(undefined);
    const requestGeneration = beginSnapshotRequest();
    const submittedSession = draftSession.current;
    const submittedDraft = drafts.get(draftKey);
    const submittedDraftKey = draftKey;
    const submittedAssistantDraft = assistantDrafts.get(draftKey);
    const submittedModeDraft = workflowDrafts.get(modeScope);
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
      if (
        result.ok &&
        draftSession.current === submittedSession &&
        (action.type === "submit-conversation" ||
          action.type === "edit-conversation" ||
          (action.type === "regenerate-conversation" || action.type === "continue-conversation"))
      )
        prediction.onAdmission(result.snapshot);
      if (result.ok && appearanceOrigin) {
        const mode = result.snapshot.view.theme;
        const dark = mode === "dark" || mode === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches;
        await appearanceTransition(() => { if (lifetime.active) adoptSnapshot(result.snapshot, requestGeneration); }, appearanceOrigin, dark);
      } else adoptSnapshot(result.snapshot, requestGeneration);
      if (result.snapshotRefresh !== undefined) {
        reportRefreshFailure(
          t("refreshFailed", { message: result.snapshotRefresh.message }),
          requestGeneration,
        );
      }
      if (!result.ok) {
        if (admissionKey !== undefined && queueAdmission.current?.key === admissionKey)
          queueAdmission.current = undefined;
        if (!ownsFailure && !isTeamFailurePresented(result.snapshot, result.message)) setError(result.message);
        return result;
      }
      if ((action.type === "save-memory" || action.type === "decide-memory" || action.type === "configure-memory") &&
          result.output?.kind === "web.memory") notifyMemoryChange(action.input.scope);
      if (
        action.type === "save-assistant" &&
        result.output?.kind === "web.assistant-library" &&
        result.output.result.kind === "assistant.saved"
      ) {
        const saved = summarizeAssistant(result.output.result.assistant);
        setAssistantDrafts(
          (current) =>
            new Map(
              [...current].map(([key, draft]) => [
                key,
                draft.assistant?.id === saved.id ? { ...draft, assistant: saved } : draft,
              ]),
            ),
        );
      }
      if (action.type === "start-goal" && workflowDrafts.get(modeScope) === submittedModeDraft) {
        const nextModeDraft: Record<string, string> = { ...submittedModeDraft, goalMode: "off" };
        delete nextModeDraft.goalConfig;
        workflowDrafts.set(modeScope, nextModeDraft);
        goalAdmission.current = undefined;
        renderWorkflowDrafts(value => value + 1);
      }
      if (action.type === "submit-conversation" || action.type === "edit-conversation" || action.type === "start-goal") {
        setAssistantDrafts((current) => {
          if (current.get(submittedDraftKey) !== submittedAssistantDraft) return current;
          const next = new Map(current);
          next.delete(submittedDraftKey);
          return next;
        });
      }
      if (action.type === "start-new-conversation") {
        const nextDraft = { ...workflowDrafts.get("new") };
        delete nextDraft.planMode;
        delete nextDraft.goalMode;
        workflowDrafts.set("new", nextDraft);
        setAssistantDrafts((current) => {
          const next = new Map(current);
          next.delete("__new__");
          return next;
        });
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

  function adoptPrediction(): void {
    if (!prediction.text || draft.length !== 0 || composing) return;
    draftRevision.current += 1;
    setDraft(prediction.text);
    prediction.dismiss();
    composerRef.current?.focus();
  }

  function submitFromKeyboard(event: ReactKeyboardEvent<HTMLTextAreaElement>): void {
    if (composing || event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (navigateComposerCommands(event, slashMatches, slash, slashIndex, applyComposerCommand)) return;
    if (navigateComposerFileMentions(event, fileMentions.hits, fileMentions, fileMentions.activeIndex, applyFileMention)) return;
    if (prediction.text && !event.altKey && !event.ctrlKey && !event.metaKey) {
      if (event.key === "Escape") {
        event.preventDefault();
        prediction.dismiss();
        return;
      }
      if (event.key === "Tab" && !event.shiftKey) {
        event.preventDefault();
        adoptPrediction();
        return;
      }
    }
    if (!isSendKey(event, rendererPreferences(snapshot)?.sendKey)) return;
    event.preventDefault();
    submitDraft();
  }

  function steerDraft(): void {
    const text = draft.trim();
    if (
      connectionUnavailable ||
      !actionEnabled ||
      text.length === 0 ||
      conversation.operationId === undefined ||
      conversation.operation?.capabilities.steerable !== true ||
      (conversation.operation?.steering?.pending.length ?? 0) > 0 ||
      pendingActionTypes.has("steer-current-response") ||
      isUploading()
    ) {
      return;
    }
    const submittedDraftRevision = draftRevision.current;
    void dispatch(
      {
        type: "steer-current-response",
        input: {
          operationId: conversation.operationId,
          ...(conversation.sessionId === undefined ? {} : { sessionId: conversation.sessionId }),
          text,
        },
      },
      submittedDraftRevision,
    );
  }

  function submitDraft(): void {
    if (slashBlocksSend || skillModeMismatch) return;
    const text = draft.trim();
    const submittedDraftRevision = draftRevision.current;
    const actionType = goalMode ? "start-goal" : composerActionType(composerMode);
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
    const selection = {
      ...(snapshot?.home.ok && snapshot.home.value?.conversationAssistant !== undefined ? { assistantId: currentAssistant?.id ?? null } : {}),
      ...(assistantDraft.overrides?.modelEndpointId === undefined ? {} : { modelEndpointId: assistantDraft.overrides.modelEndpointId }),
      ...(assistantDraft.overrides?.reasoningOptionId === undefined ? {} : { reasoningOptionId: assistantDraft.overrides.reasoningOptionId }),
    };
    if (goalMode) {
      if (!text) return;
      const goalOptions = buildStartGoalOptions(goalConfigDraft);
      const input = { ...session, ...selection, objective: text, ...goalOptions };
      const key = JSON.stringify([submittedDraftRevision, input, state.conversationAttachments]);
      if (goalAdmission.current?.key !== key) goalAdmission.current = { key, action: { type: "start-goal", input: { ...input, idempotencyKey: createRequestId() } } };
      void dispatch(goalAdmission.current.action, submittedDraftRevision);
      return;
    }
    if (composerMode === "queue" && conversation.operationId !== undefined) {
      void dispatch(
        {
          type: "queue-guided-follow-up",
          input: {
            operationId: conversation.operationId,
            ...session,
            text,
            conversationMode: planning ? "plan" : "default",
          },
        },
        submittedDraftRevision,
      );
      return;
    }
    if (voiceAuthoredDraftRef.current === draftKey) {
      voiceAuthoredDraftRef.current = undefined;
      const latestAssistant = [...conversation.historyRows]
        .reverse()
        .find((row) => row.role === "assistant");
      pendingAutoSpeakRef.current = {
        ...(conversation.sessionId === undefined ? {} : { sessionId: conversation.sessionId }),
        ...(latestAssistant === undefined ? {} : { previousRowId: latestAssistant.id }),
      };
    }
    void dispatch(
      {
        type: "submit-conversation",
        input: {
          ...session,
          text,
          ...(draftSkill ? { skill: { id: draftSkill.id, hash: draftSkill.hash } } : {}),
          ...(planning ? { conversationMode: "plan" as const } : {}),
          ...(snapshot?.home.ok && snapshot.home.value?.conversationAssistant !== undefined
            ? { assistantId: currentAssistant?.id ?? null }
            : {}),
          ...(assistantDraft.overrides?.modelEndpointId === undefined
            ? {}
            : { modelEndpointId: assistantDraft.overrides?.modelEndpointId }),
          ...(assistantDraft.overrides?.reasoningOptionId === undefined
            ? {}
            : { reasoningOptionId: assistantDraft.overrides?.reasoningOptionId }),
        },
      },
      submittedDraftRevision,
    );
  }

  function openConversationPanel(kind: ConversationPanelKind, fromComposer = false): void {
    actionReturnFocusRef.current = fromComposer ? composerRef.current : shellElement?.querySelector<HTMLElement>('[data-ui-action="open-add-menu"]') ?? activeElement();
    if (kind === "aside") {
      asideFromComposer.current = fromComposer;
      setShowSessions(false); setShowSettings(false); closeCommands(); setAsideOpen(true);
      return;
    }
    if (!workbenchOpen) workbenchOpener.current = actionReturnFocusRef.current;
    setShowSessions(false); setShowContext(false); setShowSettings(false); closeCommands(); resultReader.close();
    setShowWorkbench(true); setToolPage(undefined); setActionPanel(kind);
  }

  async function selectQuickStart(card: EmptyStateSuggestion): Promise<void> {
    if (card.kind === "grant") return addWorkspaceFolder();
    if (card.kind === "regrant") {
      await dispatch({ type: "regrant-workspace-folder", input: {
        ...sessionInput, recentRef: card.recentRef, idempotencyKey: requestKey("folder-reuse"),
      } });
      return;
    }
    const revision = draftRevision.current;
    const replace = !draft || (starterDraft.current?.key === draftKey && starterDraft.current.revision === revision);
    if (card.kind === "plan" && !await selectPlanMode(true)) return;
    if (card.kind === "goal") openGoal(true);
    if (revision === draftRevision.current && (replace || card.kind === "explain")) {
      draftRevision.current++;
      setDraft(replace ? card.prompt : draft + "\n\n" + card.prompt);
      starterDraft.current = replace ? { key: draftKey, revision: draftRevision.current } : undefined;
    }
    composerRef.current?.focus();
  }

  const composerBusy = pendingActionTypes.has(goalMode ? "start-goal" : composerActionType(composerMode));
  const workflowBusy = [...pendingActionTypes].some(isWorkflowActionType);
  const activeGoal = snapshot.goal.goal;
  const goalInProgress = ["active", "paused", "blocked", "cancel_requested"].includes(snapshot.goal.state);
  const modeBusy = composerBusy || workflowBusy || navigationPending === true;

  function openGoal(fromComposer = false): void {
    if (goalInProgress) openConversationPanel("goal", fromComposer);
    else {
      setGoalMode(fromComposer || !goalMode);
      composerRef.current?.focus();
    }
  }

  async function selectPlanMode(enabled: boolean, editing = false): Promise<boolean> {
    if (composerBusy || workflowBusy || navigationPending || connectionUnavailable || !draftEnabled) return false;
    const selectedMode = workflowDrafts.get(modeScope);
    const selectedSession = conversation.sessionId;
    if (enabled && (editing || !planning) && activeGoal?.canPause && !await dispatch({
      type: "pause-goal", input: { goalId: activeGoal.goalId, expectedRevision: activeGoal.revision },
    })) return false;
    if (!lifetime.active || draftSession.current !== selectedSession || workflowDrafts.get(modeScope) !== selectedMode) return false;
    setPlanning(enabled, editing);
    composerRef.current?.focus();
    return true;
  }

  function openSessionNavigation(): void {
    sessionReturnFocusRef.current = activeElement();
    setShowContext(false);
    setActionPanel(undefined);
    closeCommands();
    setShowSessions(true);
  }

  function closeSessionNavigation(): void {
    setShowSessions(false);
  }

  function openSettingsPanel(
    returnTarget?: HTMLElement | null,
    section?: SettingsSectionId,
    focus?: "voice-input",
  ): void {
    settingsReturnFocusRef.current = returnTarget ?? activeElement();
    if (section === "models" && focus === "voice-input") {
      settingsRequestSeqRef.current += 1;
      setSettingsSelectionRequest({
        id: settingsRequestSeqRef.current,
        section: "models",
        focus: "voice-input",
      });
    } else {
      setSettingsSelectionRequest(undefined);
    }
    if (section !== undefined) setSettingsSection(section);
    setShowSessions(false);
    setShowContext(false);
    setActionPanel(undefined);
    closeCommands();
    setShowSettings(true);
  }

  function closeSettingsPanel(): void {
    if (hasOpenSettingsLayer(shellElement) || connectionSettings?.canLeave() === false) return;
    setShowSettings(false);
  }

  function openCommandPalette(source: "search" | "extensions", returnTarget?: HTMLElement | null): void {
    commandReturnFocusRef.current = returnTarget ?? activeElement();
    setShowSessions(false);
    setCommandLayer({ open: true, source });
  }

  function clearNavigationLayers(): void {
    closeSessionNavigation();
    setActionPanel(undefined);
    closeCommands();
  }

  function startNewConversation(): void {
    clearNavigationLayers();
    if (sessionNavigation) sessionNavigation.startNew();
    else void dispatch({ type: "start-new-conversation" });
  }

  function toggleTheme(): void {
    if (pendingActionTypes.has("update-preferences")) return;
    const dark = state.theme === "dark" || state.theme === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches;
    void dispatch({ type: "update-preferences", input: { preferences: { theme: dark ? "light" : "dark" } } });
  }

  const sessionInput =
    conversation.sessionId === undefined ? {} : { sessionId: conversation.sessionId };
  const folderBusy = pendingActionTypes.has("grant-workspace-folder") || pendingActionTypes.has("regrant-workspace-folder");
  function addWorkspaceFolder(): void {
    void dispatch({ type: "grant-workspace-folder", input: {
      ...sessionInput, access: "read_write", idempotencyKey: requestKey("folder-add"),
    } });
  }
  const stopResponse = () =>
    void dispatch({
      type: "cancel-conversation",
      input: {
        ...sessionInput,
        operationId: conversation.operationId!,
        reason: "user requested cancellation",
      },
    });
  async function executeFork(request: {
    readonly sessionId: string;
    readonly cursor?: string;
    readonly inheritWorkspaceFolders: ForkSessionWorkspaceFoldersMode;
    readonly dispatchAction?: DispatchAction;
  }): Promise<void> {
    if (forking) return;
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
      if (!lifetime.active) return;
      if (succeeded) {
        setPendingFork(undefined);
        setForkToast({ sourceSessionId: request.sessionId, variant: "created" });
        clearNavigationLayers();
      } else {
        setForkError(conversationT("branchFailed"));
      }
    } catch {
      if (lifetime.active) setForkError(conversationT("branchFailed"));
    } finally {
      if (lifetime.active) setForking(false);
    }
  }
  async function branchAndSubmit(request: {
    readonly cursor: string;
    readonly text: string;
  }): Promise<boolean> {
    const sourceSessionId = conversation.sessionId;
    if (forking || sourceSessionId === undefined) return false;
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
      if (!forkResult?.ok || !lifetime.active) return false;
      const newSessionId = forkResult.snapshot.conversation.sessionId;
      if (newSessionId === undefined || newSessionId === sourceSessionId) return false;
      const submitResult = await dispatchResult({
        type: "submit-conversation",
        input: {
          sessionId: newSessionId,
          text: request.text,
        },
      });
      if (!lifetime.active) return false;
      if (submitResult?.ok) {
        setForkToast({ sourceSessionId, variant: "edited" });
        clearNavigationLayers();
        return true;
      }
      return false;
    } finally {
      if (lifetime.active) setForking(false);
    }
  }
  function requestFork(request: {
    readonly sessionId: string;
    readonly cursor?: string;
    readonly effectsPossible: boolean;
    readonly dispatchAction?: DispatchAction;
  }): void {
    const folders =
      snapshot !== undefined &&
      request.sessionId === conversation.sessionId &&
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
  }
  const canForkCurrentConversation =
    !teamSelected &&
    conversation.sessionId !== undefined &&
    conversation.canSubmit &&
    (conversation.queuedMessages?.length ?? 0) === 0 &&
    !forking &&
    !pendingActionTypes.has("fork-session") &&
    conversation.historyRows.some((row) => row.forkSource !== undefined);
  const pendingQuestion = conversation.operation?.userInputs?.find(item => item.state === "pending");
  const conversationCommands: ComposerCommand[] = [];
  if (!teamSelected && !pendingQuestion && !modeBusy && !uploading && !connectionUnavailable && draftEnabled &&
      (conversation.operation?.approvals?.items.length ?? 0) === 0) {
    conversationCommands.push(
      { id: "plan", slash: "/plan", title: controlsT("planMode"), description: commandsT(planning ? "leavePlan" : "enterPlan"),
        icon: <ListChecks size={16} />, select: () => void selectPlanMode(!planning) },
      { id: "goal", slash: "/goal", title: goalInProgress ? commandsT("viewGoal") : controlsT("setGoal"),
        description: commandsT(goalInProgress ? "viewGoal" : "writeGoal"), icon: <Target size={16} />, select: () => openGoal(true) },
    );
    if (conversation.sessionId !== undefined && state.sideQueryCanStart) conversationCommands.push(
      { id: "aside", slash: "/aside", title: controlsT("temporaryQuestion"), description: commandsT("askAside"),
        icon: <MessageCircleQuestion size={16} />, select: () => openConversationPanel("aside", true) },
    );
  }
  const actionCommands = [...conversationCommands];
  if (conversationCommands.length && conversation.sessionId) {
    actionCommands.push({ id: "new", slash: "/new", title: controlsT("newConversation"), description: controlsT("newConversation"),
      icon: <Plus size={16}/>, select: startNewConversation });
    if (compaction.result?.sessionId === conversation.sessionId && compaction.result.canCompact && !compaction.working && !compaction.busy && !compaction.error)
      actionCommands.push({ id: "compact", slash: "/compact", title: commandsT("compact"), description: commandsT("compact"),
        icon: <ListCollapse size={16}/>, select: () => { void compaction.compact(); } });
    if (canForkCurrentConversation)
      actionCommands.push({
        id: "fork",
        slash: "/fork",
        title: commandsT("forkConversation"),
        description: commandsT("forkConversationDescription"),
        icon: <GitBranch size={16} />,
        select: () => {
          if (conversation.sessionId !== undefined) {
            requestFork({ sessionId: conversation.sessionId, effectsPossible: false });
          }
        },
      });
  }
  const slashMatches = slash.visible && !composing && !showSettings && !showCommands && !asideOpen && !goalMode &&
      !editingPlan && composerMode === "submit"
    && token && (conversationCommands.length > 0 || mcpComposer.commands.length > 0)
    ? matchingComposerCommands(token.token, [
        ...(token.token === draft && !draftSkill ? actionCommands : []),
        ...ordinarySkills.commands,
        ...mcpComposer.commands,
      ]) : [];
  const slashBlocksSend = slashMatches.length > 0 || !!(slash.visible && token && (ordinarySkills.loading || mcpComposer.loading));
  const skillModeMismatch = !!draftSkill && (goalMode || composerMode !== "submit");
  const slashIndex = Math.min(slash.activeIndex, Math.max(0, slashMatches.length - 1));

  function applyComposerCommand(command: ComposerCommand): void {
    if (actionCommands.includes(command)) {
      draftRevision.current++;
      setDraft("");
    }
    command.select();
  }

  const modifier = primaryModifierLabel();
  const toggleSidebar = () => {
    const next = !sidebarCollapsed;
    setSidebarCollapsed(next);
    void performAction(
      { type: "update-preferences", input: { preferences: { sidebarCollapsed: next } } },
      undefined,
      true,
    );
  };
  const commitPanelWidth = (width: number | undefined): void => {
    void performAction(
      {
        type: "update-preferences",
        input: { preferences: { workbenchPanelWidth: width ?? null } },
      },
      undefined,
      true,
    );
  };
  const toggleWorkbenchPanel = () => {
    if (workbenchOpen) closeWorkbench();
    else selectPanel(lastPanel.current ?? (teamSelected ? "members" : "results"));
  };
  const navigateHistory = (direction: "back" | "forward"): void => {
    const step =
      direction === "back"
        ? stepSessionHistoryBack(navHistoryRef.current)
        : stepSessionHistoryForward(navHistoryRef.current);
    if (step.target === undefined) return;
    navHistoryRef.current = step.state;
    navHistoryExpectedRef.current = selectionHistoryKey(step.target);
    clearNavigationLayers();
    if (step.target.kind === "team") {
      void dispatch({ type: "select-team-conversation", conversationId: step.target.conversationId });
    } else {
      void dispatch({ type: "select-session", sessionId: step.target.sessionId });
    }
  };
  const openShortcutsModal = (): void => {
    clearNavigationLayers();
    setShowShortcuts(true);
  };
  const shortcuts: Shortcut[] = [
    { id: "new", title: controlsT("newConversation"), icon: <Plus size={16} />, hotkey: `${modifier}N`, select: startNewConversation },
    { id: "settings", title: controlsT("openSettings"), icon: <Settings2 size={16} />, hotkey: `${modifier},`, select: () => {
      const opener = commandReturnFocusRef.current;
      commandReturnFocusRef.current = null;
      openSettingsPanel(opener);
    } },
    { id: "sidebar", title: controlsT(sidebarCollapsed ? "showSidebar" : "hideSidebar"), icon: <PanelLeft size={16} />, hotkey: `${modifier}B`, select: toggleSidebar },
    { id: "workbench", title: workbenchT(workbenchOpen ? "closePanel" : "openPanel"), icon: <PanelRight size={16} />, hotkey: `${modifier}J`, select: toggleWorkbenchPanel },
    ...((!teamSelected && conversation.historyRows.length > 0) ||
    (teamSelected && (snapshot.team.page?.messages.length ?? 0) > 0)
      ? [
          {
            id: "find-in-conversation",
            title: commandsT("findInConversation"),
            icon: <Search size={16} />,
            hotkey: `${modifier}F`,
            select: () => {
              commandReturnFocusRef.current = null;
              openConversationFind();
            },
          },
        ]
      : []),
    ...(canForkCurrentConversation
      ? [
          {
            id: "fork",
            title: commandsT("forkConversation"),
            icon: <GitBranch size={16} />,
            select: () => {
              if (conversation.sessionId !== undefined) {
                requestFork({ sessionId: conversation.sessionId, effectsPossible: false });
              }
            },
          },
        ]
      : []),
    ...conversationCommands.map(command => ({
      ...command,
      select: () => {
        commandReturnFocusRef.current = command.id === "aside" ? null : composerRef.current;
        command.select();
      },
    })),
  ];
  if (!teamSelected && conversation.sessionId !== undefined && compaction.result?.sessionId === conversation.sessionId && compaction.result.canCompact && !compaction.working && !compaction.busy && !compaction.error) {
    shortcuts.push({
      id: "compact",
      slash: "/compact",
      title: commandsT("compact"),
      icon: <ListCollapse size={16} />,
      select: () => { void compaction.compact(); },
    });
  }
  const hasExportableHistory =
    !teamSelected &&
    conversation.historyRows.some((row) => !row.superseded && row.role !== "tool");
  const teamPage = teamSelected && snapshot.team.state === "ready" ? snapshot.team.page : undefined;
  const hasExportableTeamHistory =
    teamPage !== undefined &&
    teamPage.messages.some((message) => message.continuesDeliveryId === undefined);
  if (hasExportableHistory || hasExportableTeamHistory) {
    shortcuts.push({
      id: "export-markdown",
      slash: "/export",
      title: commandsT("exportConversation"),
      icon: <Download size={16} />,
      select: () => {
        if (teamPage !== undefined) {
          const title = teamPage.conversation.title;
          const markdown = formatTeamConversationMarkdown({
            title,
            mode: teamPage.conversation.mode,
            participants: teamPage.participants,
            messages: teamPage.messages,
            labels: {
              untitled: t("groupConversation"),
              modeLabel: controlsT(
                teamPage.conversation.mode === "coordinated" ? "coordinated" : "discussion",
              ),
              user: controlsT("teamYou"),
              assistant: conversationT("assistant"),
              system: conversationT("system"),
            },
          });
          downloadConversationMarkdown(title, markdown);
          setExportToast("conversation");
          return;
        }
        const activeRow = state.recentSessions.find((row) => row.sessionId === conversation.sessionId);
        const title = activeRow?.label;
        const markdown = formatConversationMarkdown({
          title,
          rows: conversation.historyRows,
          labels: {
            untitled: controlsT("newConversation"),
            user: controlsT("teamYou"),
            assistant: conversationT("assistant"),
            system: conversationT("system"),
          },
        });
        downloadConversationMarkdown(title, markdown);
        setExportToast("conversation");
      },
    });
  }
  if (!pendingActionTypes.has("update-preferences")) shortcuts.push(
    { id: "theme", title: controlsT("toggleTheme"), icon: <Moon size={16} />, select: toggleTheme },
  );
  shortcuts.push({
    id: "keyboard-shortcuts",
    title: controlsT("shortcuts.showShortcuts"),
    icon: <Command size={16} />,
    hotkey: `${modifier}/`,
    select: () => {
      commandReturnFocusRef.current = null;
      openShortcutsModal();
    },
  });
  if (!teamSelected && state.workspaceFolders.available && state.workspaceFolders.canPick && !folderBusy && !uploading && !navigationPending && !connectionUnavailable) shortcuts.push(
    { id: "folder", title: controlsT("addFolder"), icon: <FolderOpen size={16} />, select: addWorkspaceFolder },
  );
  const workflowScope = conversation.sessionId ?? "new";
  const changeWorkflowDraft = (field: string, value: string, expected?: string): void => {
    const previous = workflowDrafts.get(workflowScope);
    if (expected !== undefined && (previous?.[field] ?? "") !== expected) return;
    workflowDrafts.set(workflowScope, { ...previous, [field]: value });
    renderWorkflowDrafts(value => value + 1);
  };
  const composerDock = (
    <div
      className={composerStyles["composer-dock"]}
      data-ui-composer-dock
      data-ui-drag-active={dragActive ? "true" : undefined}
      onPaste={pasteAttachments}
      onDragEnter={(event) => {
        if (!event.dataTransfer.types.includes("Files")) return;
        dragDepth.current += 1;
        setDragActive(true);
      }}
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes("Files")) event.preventDefault();
      }}
      onDragLeave={(event) => {
        if (!event.dataTransfer.types.includes("Files")) return;
        dragDepth.current = Math.max(0, dragDepth.current - 1);
        if (dragDepth.current === 0) setDragActive(false);
      }}
      onDrop={(event) => {
        dragDepth.current = 0;
        setDragActive(false);
        dropAttachments(event);
      }}
    >
      <DockedSideQuery open={asideOpen} key={`aside:${workflowScope}`} snapshot={snapshot} busy={workflowBusy || uploading} dispatch={dispatch}
        draft={workflowDrafts.get(workflowScope) ?? {}} changeDraft={changeWorkflowDraft}
        onClose={() => { actionCloseFocus.current = asideFromComposer.current ? "composer" : "menu"; setAsideOpen(false); }}
        onAdopt={text => { draftRevision.current += 1; setDraft(drafts.get(draftKey)?.text ? `${drafts.get(draftKey)!.text}\n\n${text}` : text); actionCloseFocus.current = "composer"; setAsideOpen(false); }}/>
      <ConversationQueue
        key={`queue:${workflowScope}`}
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
      {pendingQuestion || (conversation.operation?.approvals?.items.length ?? 0) > 0 ? null : <GoalProgress snapshot={snapshot} busy={workflowBusy} dispatch={dispatch} onDetails={() => openConversationPanel("goal")} />}
      {(conversation.operation?.approvals?.items.length ?? 0) > 0 ? <ApprovalPanel snapshot={snapshot} dispatch={dispatch} docked /> : null}
      {pendingQuestion && conversation.sessionId ? <UserInputCard key={`${conversation.sessionId}:${pendingQuestion.requestId}`}
        request={pendingQuestion} sessionId={conversation.sessionId} dispatch={dispatch} drafts={drafts} onStop={() => void stopResponse()} /> : null}
      <div className={composerStyles["composer-surface"]} data-ui-composer-surface hidden={pendingQuestion !== undefined}>
        {conversation.sessionId && client.readConversationMemories ? <ConversationMemory read={client.readConversationMemories} key={conversation.sessionId}
          id={conversation.sessionId} assistantId={currentAssistant?.id} dispatch={dispatchResult}
          activity={`${conversation.operationId}:${conversation.operation?.state ?? ""}`} /> : null}
        <ComposerReasoningNotice
          snapshot={composerSnapshot!}
          endpoints={
            currentAssistant === null
              ? endpoints
              : conversationModelEndpoints(composerSnapshot!, false)
          }
          busy={pendingActionTypes.has("set-active-model-endpoint")}
          dispatch={dispatch}
        />
        <AttachmentTray
          snapshot={composerSnapshot!}
          client={client}
          busy={pendingActionTypes.has("remove-conversation-attachment") || uploading}
          dispatch={dispatch}
        />
        <form
          className={composerStyles["composer"]}
          data-ui-composer
          data-ui-composer-mode={goalMode ? "goal" : composerMode}
          onSubmit={submit}
        >
          <ComposerVoiceNotice
            voice={voiceInput}
            onConfigure={() => openSettingsPanel(undefined, "models", "voice-input")}
          />
          <div className={composerStyles["composer-input"]}>
            {draftSkill ? <SkillChip skill={draftSkill} remove={() => { draftRevision.current++; setDraft(draft, null); composerRef.current?.focus(); }}/> : null}
            {ordinarySkills.failed && token && slash.visible ? <small role="status">{commandsT("skillLoadFailed")}</small> : null}
            <textarea
              ref={composerRef}
              name="text"
              value={draft}
              onSelect={event => setCaret(event.currentTarget.selectionStart)}
              onFocus={slash.focus}
              onBlur={slash.blur}
              onCompositionStart={() => {
                prediction.dismiss();
                setComposing(true);
              }}
              onCompositionEnd={() => setComposing(false)}
              onChange={(event) => {
                prediction.dismiss();
                if (event.currentTarget === document.activeElement) slash.focus();
                slash.reset();
                fileMentions.reset();
                draftRevision.current += 1;
                setCaret(event.currentTarget.selectionStart);
                setDraft(event.target.value);
              }}
              onKeyDown={submitFromKeyboard}
              placeholder={prediction.text ?? (goalMode ? workflowT("goalPlaceholder") : editingPlan ? workflowT("editPlanPlaceholder") : composerPlaceholder(composerMode, controlsT))}
              aria-describedby={prediction.text ? "composer-prediction-help" : undefined}
              aria-autocomplete={slashMatches.length || fileMentions.hits.length ? "list" : undefined}
              aria-controls={slashMatches.length ? slash.listId : fileMentions.hits.length ? fileMentions.listId : undefined}
              aria-activedescendant={slashMatches.length ? `${slash.listId}-${slashIndex}` : fileMentions.hits.length ? `${fileMentions.listId}-${fileMentions.activeIndex}` : undefined}
              aria-label={goalMode ? workflowT("goal") : t("message")}
              disabled={!draftEnabled || navigationPending}
            />
            <ComposerCommandList anchor={composerRef} commands={slashMatches} state={slash}
              index={slashIndex} select={applyComposerCommand} />
            <McpPromptArgumentsDialog
              pending={mcpComposer.pendingPrompt}
              busy={mcpComposer.busy}
              error={mcpComposer.dialogError}
              returnFocus={() => composerRef.current}
              onClose={mcpComposer.closePromptDialog}
              onSubmit={mcpComposer.submitPromptArguments}
            />
            <ComposerFileMentionList
              anchor={composerRef}
              hits={fileMentions.hits}
              listId={fileMentions.listId}
              index={fileMentions.activeIndex}
              onHover={fileMentions.setActiveIndex}
              onDismiss={fileMentions.dismiss}
              onSelect={applyFileMention}
            />
            {prediction.text ? (
              <>
                <button
                  type="button"
                  className={composerStyles["prediction-adopt"]}
                  data-ui-composer-prediction
                  aria-label={controlsT("adoptPrediction")}
                  onPointerDown={(event) => event.preventDefault()}
                  onClick={adoptPrediction}
                >
                  <kbd>{"Tab"}</kbd>
                  <span>{controlsT("adopt")}</span>
                </button>
                <span id="composer-prediction-help" className={sharedStyles["sr-only"]}>
                  {controlsT("predictionHelp", { text: prediction.text })}
                </span>
              </>
            ) : null}
          </div>
          <div className={composerStyles["composer-toolbar"]}>
            <div className={composerStyles["composer-tools"]}>
              <ComposerAddMenu
                snapshot={composerSnapshot!}
                busy={uploading}
                folderBusy={folderBusy}
                addFolder={addWorkspaceFolder}
                uploadFiles={uploadFiles}
                dispatch={dispatch}
                openCommands={(returnTarget) => openCommandPalette("extensions", returnTarget)}
                planning={planning}
                modeBusy={modeBusy}
                togglePlan={() => void selectPlanMode(!planning)}
                openGoal={() => openGoal()}
                openAside={() => openConversationPanel("aside")}

              />
              {planning ? <PlanModeControl disabled={composerBusy} onLeave={() => setPlanning(false)} /> : null}
              {goalMode ? (
                <GoalModeControl
                  disabled={composerBusy}
                  configuredCount={goalConfigCount}
                  onConfigure={() => {
                    setGoalConfigError(undefined);
                    setGoalConfigDialog("options");
                  }}
                  onLeave={() => setGoalMode(false)}
                />
              ) : null}
              {snapshot.home.ok && snapshot.home.value?.conversationAssistant !== undefined ? (
                <ComposerAssistantPicker
                  selected={currentAssistant}
                  busy={
                    !conversation.canSubmit ||
                    composerBusy ||
                    uploading ||
                    navigationPending === true
                  }
                  dispatch={dispatchResult}
                  onChange={chooseAssistant}
                />
              ) : null}
              <ComposerModelPicker
                snapshot={composerSnapshot!}
                endpoints={
                  currentAssistant === null
                    ? endpoints
                    : conversationModelEndpoints(composerSnapshot!, false)
                }
                busy={
                  pendingActionTypes.has("set-active-model-endpoint") ||
                  uploading ||
                  (currentAssistant !== null && !conversation.canSubmit)
                }
                dispatch={dispatch}
                openSettings={() => openSettingsPanel(undefined, "models")}
                {...(currentAssistant === null
                  ? {}
                  : {
                      onSelect: (modelEndpointId: string) => {
                        setAssistantDrafts((current) =>
                          new Map(current).set(draftKey, {
                            assistant: currentAssistant,
                            overrides: { modelEndpointId },
                          }),
                        );
                      },
                    })}
              />
              <ComposerReasoningPicker
                snapshot={composerSnapshot!}
                endpoints={
                  currentAssistant === null
                    ? endpoints
                    : conversationModelEndpoints(composerSnapshot!, false)
                }
                busy={
                  pendingActionTypes.has("set-active-model-endpoint") ||
                  uploading ||
                  (currentAssistant !== null && !conversation.canSubmit)
                }
                dispatch={dispatch}
                {...(currentAssistant === null
                  ? {}
                  : {
                      onSelect: (reasoningOptionId: string | null) => {
                        setAssistantDrafts((current) =>
                          new Map(current).set(draftKey, {
                            ...assistantDraft,
                            overrides: { ...assistantDraft.overrides, reasoningOptionId },
                          }),
                        );
                      },
                    })}
              />
              <PermissionSelector
                snapshot={snapshot}
                readOnly={currentAssistant?.access === "read_only"}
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
              {!showStop &&
              !goalMode &&
              composerMode === "queue" &&
              conversation.operationId !== undefined &&
              conversation.operation?.capabilities.steerable === true &&
              (conversation.operation?.steering?.pending.length ?? 0) === 0 &&
              draft.trim().length > 0 ? (
                <button
                  type="button"
                  className={composerStyles["steer-button"]}
                  data-ui-action="steer-current-response"
                  aria-label={controlsT("guideResponse")}
                  title={controlsT("guideResponse")}
                  disabled={
                    connectionUnavailable ||
                    !actionEnabled ||
                    uploading ||
                    pendingActionTypes.has("steer-current-response")
                  }
                  onClick={steerDraft}
                >
                  {controlsT("guideResponse")}
                </button>
              ) : null}
              <ComposerVoiceControl
                voice={voiceInput}
                disabled={connectionUnavailable || composerBusy || uploading || navigationPending === true}
              />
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
                    slashBlocksSend || skillModeMismatch ||
                    !hasDraft || (goalMode && draft.trim().length === 0)
                  }
                  aria-label={goalMode ? workflowT("startGoal") : t(composerMode === "queue" ? "queue" : "send")}
                  title={goalMode ? workflowT("startGoal") : t(composerMode === "queue" ? "queue" : "send")}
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
      <ConversationStatisticsView compaction={compaction}
        key={conversation.sessionId ?? "new"}
        reserveSpace={!conversationIsEmpty && (conversation.operation?.statistics !== undefined ||
          conversation.operation?.statisticsPending === true)}
        statistics={conversation.operation?.statistics}
        client={navigationPending ? undefined : client} sessionId={conversation.sessionId} busy={navigationPending || !conversation.canSubmit || conversation.state === "recovery_required"}
        onSnapshot={adoptArrivedSnapshot}
      />
    </div>
  );

  return (
    <TransientStreamContext.Provider value={transientStreamStore}>
    <MemoryRefreshContext.Provider value={memoryRefresh}>
    <ConversationScrollMemoryProvider value={scrollMemory}>
    <PortalContainerProvider value={shellElement}>
      <ReasoningVisibility value={rendererPreferences(snapshot)?.showReasoning !== false}>
      <WorkbenchFileContext.Provider value={openWorkbenchFile}>
      <ResultReaderContext.Provider value={openResultReader}>
      <CardInteractionContext.Provider value={cardInteractionValue}>
        <main
          ref={setShellElement}
          className={shellStyles["shell"]}
          data-renderer="assistant"
          lang={i18n.language}
          data-ui-assistant-shell
          data-theme={state.theme}
          data-motion={state.motion ?? "full"}
          data-text-size={state.textSize ?? "default"}
          data-palette={state.palette ?? "moon"}
          data-density={state.density}
          data-ui-selection-kind={teamSelected ? "team" : "session"}
          {...(teamSelected ? {} : { "data-ui-conversation-state": conversation.state })}
          {...(teamSelected || conversation.operationId === undefined
            ? {}
            : { "data-ui-operation-id": conversation.operationId })}
        >
        <CommandPalette
          client={client}
          {...(sessionNavigation ? { navigation: sessionNavigation } : {})}
          {...(commandLayer.source === "search" ? { shortcuts } : {})}
          snapshot={snapshot}
          open={showCommands}
          busy={
            pendingActionTypes.has("preview-command") || pendingActionTypes.has("execute-command")
          }
          dispatch={dispatch}
          returnFocusRef={commandReturnFocusRef}
          onClose={closeCommands}
          onPreviewArchived={(archivedSession, target) =>
            setPreviewArchivedSession({
              session: archivedSession,
              ...(target?.sequence === undefined ? {} : { sequence: target.sequence }),
              ...(target?.query === undefined ? {} : { query: target.query }),
            })
          }
          onSelectSearchHit={(hit, query) => {
            if (hit.messageSequence === undefined) return;
            jumpNonce.current += 1;
            const trimmed = query.trim();
            setJumpTarget({
              sessionId: hit.sessionId,
              sequence: hit.messageSequence,
              nonce: jumpNonce.current,
              ...(trimmed.length === 0 ? {} : { query: trimmed }),
            });
          }}
        />
        {previewArchivedSession ? (
          <ArchivedConversationPreviewDialog
            session={previewArchivedSession.session}
            client={client}
            dispatch={previewArchivedSession.session.navigation?.dispatch ?? dispatch}
            {...(previewArchivedSession.sequence === undefined ? {} : { highlightSequence: previewArchivedSession.sequence })}
            {...(previewArchivedSession.query === undefined ? {} : { highlightQuery: previewArchivedSession.query })}
            onClose={() => setPreviewArchivedSession(undefined)}
          />
        ) : null}
          <div
            className={cx(
              shellStyles["layout"],
              sidebarCollapsed && shellStyles["is-sidebar-collapsed"],
              showSettings && shellStyles["is-behind-settings"],
            )}
            style={panelWidth === undefined ? undefined : ({ "--workbench-custom-w": `${panelWidth}px` } as React.CSSProperties)}
            data-ui-layout
            data-ui-sidebar-open={showSessions ? "true" : "false"}
            data-ui-sidebar-collapsed={sidebarCollapsed ? "true" : "false"}
            data-ui-workbench-custom-width={panelWidth === undefined ? undefined : "true"}
            data-ui-workbench-resizing={workbenchResizing ? "true" : undefined}
            inert={showSettings ? true : undefined}
          >
            <Topbar
              snapshot={snapshot}
              streamAvailable={streamAvailable}
              streamReconnecting={streamReconnecting}
              sessionsOpen={showSessions}
              sidebarCollapsed={sidebarCollapsed}
              inactive={showSessions || showSettings || (workbenchOpen && narrowTeamContext)}
              openSessions={openSessionNavigation}
              toggleSidebar={toggleSidebar}
              reconnectStream={retrySnapshot}
              actions={
                <>
                  {conversation.sessionId === undefined && !teamSelected
                    ? null
                    : conversationLocation}
                  <button type="button" className={sharedStyles["icon-button"]} data-ui-action={teamSelected ? "toggle-group-details" : "open-results"}
                    aria-label={workbenchT("panel")} title={workbenchT("panel")} aria-expanded={workbenchOpen}
                    onClick={() => { if (workbenchOpen) closeWorkbench(); else selectPanel(lastPanel.current ?? (teamSelected ? "members" : "results")) }}>
                    <PanelRight size={17} aria-hidden="true"/>
                  </button>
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
            {workbenchOpen && narrowTeamContext ? (
              <button
                type="button"
                className={contextStyles["context-panel-backdrop"]}
                aria-label={controlsT("closeGroupDetails")}
                onClick={closeWorkbench}
              />
            ) : null}
            <Sidebar
              openSearch={() => openCommandPalette("search")}
              startNew={startNewConversation}
              toggleSidebar={toggleSidebar}
              toggleWorkbench={toggleWorkbenchPanel}
              openFind={openConversationFind}
              openShortcuts={openShortcutsModal}
              navigateBack={() => navigateHistory("back")}
              navigateForward={() => navigateHistory("forward")}
              toggleTheme={toggleTheme}
              onCloseNavigation={closeSessionNavigation}
              inactive={workbenchOpen && narrowTeamContext}
              dispatchResult={dispatchResult}
              footer={navigationFooter}
              {...(sessionNavigation === undefined ? {} : { navigation: sessionNavigation })}
              snapshot={snapshot}
              dispatch={dispatch}
              pendingActionTypes={pendingActionTypes}
              drawerOpen={showSessions}
              collapsed={sidebarCollapsed}
              navigationRef={sessionDrawerRef}
              onKeyDown={sessionFocusBoundary.handleKeyDown}
              onNavigate={clearNavigationLayers}
              onForkSession={(session) =>
                requestFork({
                  sessionId: session.sessionId,
                  effectsPossible: false,
                  ...(session.navigation?.dispatch === undefined
                    ? {}
                    : { dispatchAction: session.navigation.dispatch }),
                })
              }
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
              aria-busy={navigationPending || undefined}
              inert={
                showSessions ||
                (workbenchOpen && narrowTeamContext)
                  ? true
                  : undefined
              }
            >
              {snapshotError === undefined ? null : (
                <AvailabilityNotice
                  message={snapshotError}
                  retrying={snapshotRetrying}
                  retry={retrySnapshot}
                />
              )}
              {!teamSelected && currentAssistant?.archived ? (
                <p className={shellStyles["error"]} role="status">
                  {assistantT("archivedConversation")}
                </p>
              ) : null}
              {error === undefined || teamOwnsError ? null : (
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
                <TeamTimeline
                  ref={teamTimelineRef}
                  snapshot={snapshot}
                  dispatch={dispatch}
                  client={client}
                  onSnapshot={adoptArrivedSnapshot}
                  onError={setError}
                  findOpen={findLayer.open}
                  findOpenNonce={findLayer.nonce}
                  onCloseFind={closeConversationFind}
                />
              ) : activeWarmSessionId !== undefined ? null : (
                <ConversationTimeline
                  approvalsInComposer
                  snapshot={snapshot}
                  dispatch={dispatch}
                  client={client}
                  onSnapshot={adoptArrivedSnapshot}
                  onError={setError}
                  onPlanImplemented={() => setPlanning(false)}
                  planActionsDisabled={navigationPending || connectionUnavailable || !draftEnabled || !!currentAssistant?.archived || composerBusy || workflowBusy}
                  onPlanEdit={() => {
                    const composer = composerRef.current;
                    if (!composer || composer.disabled) return;
                    void selectPlanMode(true, true);
                  }}
                  onQuote={(quoteMarkdown) => {
                    draftRevision.current += 1;
                    const current = drafts.get(draftKey)?.text ?? "";
                    setDraft(current.trim() ? `${current}\n\n${quoteMarkdown}\n\n` : `${quoteMarkdown}\n\n`);
                    composerRef.current?.focus();
                  }}
                  onFork={(request) => {
                    if (conversation.sessionId !== undefined) {
                      requestFork({ sessionId: conversation.sessionId, ...request });
                    }
                  }}
                  forkBusy={forking || pendingActionTypes.has("fork-session")}
                  onSelectSession={(targetSessionId) => {
                    void dispatch({ type: "select-session", sessionId: targetSessionId });
                  }}
                  onExportReply={() => setExportToast("reply")}
                  onBranchAndSubmit={branchAndSubmit}
                  {...(jumpTarget === undefined ? {} : { jumpTarget })}
                  onJumpHandled={() => setJumpTarget(undefined)}
                  findOpen={findLayer.open}
                  findOpenNonce={findLayer.nonce}
                  onCloseFind={closeConversationFind}
                  {...(conversation.sessionId !== undefined &&
                  compaction.result?.sessionId === conversation.sessionId &&
                  compaction.result.canCompact &&
                  !compaction.working &&
                  !compaction.busy
                    ? { onCompact: () => { void compaction.compact(); } }
                    : {})}
                />
              )}
              {nextWarmSandboxSessions.map((warm) => {
                const isActiveWarm = !teamSelected && conversation.sessionId === warm.sessionId;
                const warmSnapshot = isActiveWarm ? snapshot : warm.snapshot;
                return (
                  <Activity key={warm.sessionId} mode={isActiveWarm ? "visible" : "hidden"}>
                    <ConversationTimeline
                      approvalsInComposer
                      snapshot={warmSnapshot}
                      dispatch={dispatch}
                      client={client}
                      onSnapshot={adoptArrivedSnapshot}
                      onError={setError}
                      onPlanImplemented={() => setPlanning(false)}
                      planActionsDisabled={navigationPending || connectionUnavailable || !draftEnabled || !!currentAssistant?.archived || composerBusy || workflowBusy}
                      onPlanEdit={() => {
                        const composer = composerRef.current;
                        if (!composer || composer.disabled) return;
                        void selectPlanMode(true, true);
                      }}
                      onQuote={(quoteMarkdown) => {
                        draftRevision.current += 1;
                        const current = drafts.get(draftKey)?.text ?? "";
                        setDraft(current.trim() ? `${current}\n\n${quoteMarkdown}\n\n` : `${quoteMarkdown}\n\n`);
                        composerRef.current?.focus();
                      }}
                      onFork={(request) => {
                        if (warm.sessionId !== undefined) {
                          requestFork({ sessionId: warm.sessionId, ...request });
                        }
                      }}
                      forkBusy={forking || pendingActionTypes.has("fork-session")}
                      onSelectSession={(targetSessionId) => {
                        void dispatch({ type: "select-session", sessionId: targetSessionId });
                      }}
                      onExportReply={() => setExportToast("reply")}
                      onBranchAndSubmit={branchAndSubmit}
                      {...(isActiveWarm && jumpTarget !== undefined ? { jumpTarget } : {})}
                      onJumpHandled={() => setJumpTarget(undefined)}
                      findOpen={isActiveWarm && findLayer.open}
                      findOpenNonce={findLayer.nonce}
                      onCloseFind={closeConversationFind}
                      {...(isActiveWarm &&
                      compaction.result?.sessionId === warm.sessionId &&
                      compaction.result.canCompact &&
                      !compaction.working &&
                      !compaction.busy
                        ? { onCompact: () => { void compaction.compact(); } }
                        : {})}
                    />
                  </Activity>
                );
              })}
              {teamSelected ? (
                <TeamComposer library={client.skillLibrary} readConversationMemories={client.readConversationMemories}
                  key={snapshot.team.conversationId}
                  snapshot={snapshot}
                  dispatch={dispatchResult}
                  drafts={drafts}
                  draftRevision={teamDraftRevision}
                  client={client}
                  uploading={uploading}
                  uploadFiles={uploadFiles}
                  onOpenModels={() => openSettingsPanel(undefined, "models")}
                  onSubmitted={() => teamTimelineRef.current?.jumpToLatest()}
                />
              ) : conversationIsEmpty ? (
                <div className={conversationStyles["empty-stage"]} data-ui-empty-stage>
                  <EmptyGreeting canAddFolder={snapshot.view.workspaceFolders.available && snapshot.view.workspaceFolders.canPick} />
                  {!composerSnapshot!.view.providerRunGate.canRun && !connectionUnavailable && client.listProviders !== undefined ? (
                    <ProviderOnboardingCard
                      status={composerSnapshot!.view.providerRunGate.status}
                      client={client}
                      onConnected={adoptArrivedSnapshot}
                      onConnect={() => openSettingsPanel(undefined, "models")}
                    />
                  ) : null}
                  {composerDock}
                  <QuickStarts
                    snapshot={composerSnapshot!}
                    disabled={modeBusy || connectionUnavailable || !draftEnabled || uploading || !!currentAssistant?.archived}
                    folderBusy={folderBusy}
                    onChoose={selectQuickStart}
                  />
                </div>
              ) : (
                composerDock
              )}
            </section>
            <WorkspacePanel open={workbenchOpen} visible={!showSettings && !showCommands && !showSessions}
              opener={workbenchOpener.current}
              panelWidth={panelWidth}
              onResizeWidth={setPanelWidth}
              onResizeCommit={commitPanelWidth}
              onResizingChange={setWorkbenchResizing}
              {...(selectedPanel === undefined ? {} : { selected: selectedPanel })} select={selectPanel} close={closeWorkbench}
              {...(workspaceTools === undefined ? {} : { tools: workspaceTools })}
              {...(workbenchFileRequest === undefined ? {} : { fileRequest: workbenchFileRequest })}
              {...(!teamSelected && snapshot.view.workspaceFolders.folders[0]?.displayPath
                ? { defaultWorkspacePath: snapshot.view.workspaceFolders.folders[0].displayPath }
                : {})}
              {...(!teamSelected && (snapshot.view.workspaceFolders.sessionId ?? conversation.sessionId)
                ? { sessionId: snapshot.view.workspaceFolders.sessionId ?? conversation.sessionId }
                : {})}
              hasResults={true} hasGoal={!teamSelected} hasMembers={teamSelected} narrow={narrowTeamContext}
              onAdopt={text => {
                if (teamSelected && snapshot.team.conversationId) {
                  const key = `team:${snapshot.team.conversationId}`;
                  const current = drafts.get(key);
                  drafts.set(key, {
                    ...(current?.skill ? { skill: current.skill } : {}),
                    ...(current?.picks === undefined ? {} : { picks: current.picks }),
                    text: current?.text.trim() ? `${current.text}\n\n${text}` : text,
                  });
                  setTeamDraftRevision((n) => n + 1);
                  setTimeout(() => document.querySelector<HTMLTextAreaElement>('[name="team-message"]')?.focus(), 0);
                } else {
                  draftRevision.current += 1;
                  setDraft(drafts.get(draftKey)?.text ? `${drafts.get(draftKey)!.text}\n\n${text}` : text);
                  setTimeout(() => composerRef.current?.focus(), 0);
                }
              }}>
            {resultReader.open ? (
              <ResultsReader
                entries={results}
                selectedKey={resultReader.selected}
                select={resultReader.show}
                close={closeWorkbench}
                narrow={false}
                embedded
                client={client}
                onSnapshot={adoptArrivedSnapshot}
                onError={setError}
              />
            ) : actionPanel !== undefined ? (
              <ConversationActionPanel
                key={`${conversation.sessionId ?? "new"}:${actionPanel}`}
                kind={actionPanel}
                onSetGoal={() => { setGoalMode(true); actionCloseFocus.current = "composer"; closeWorkbench(); }}
                onConfigureGoal={() => { setGoalConfigError(undefined); setGoalConfigDialog("start"); }}
                narrow={false}
                embedded
                returnFocus={actionReturnFocusRef}
                onAdopt={(text) => {
                  draftRevision.current += 1;
                  setDraft(drafts.get(draftKey)?.text ? `${drafts.get(draftKey)!.text}\n\n${text}` : text);
                  actionCloseFocus.current = "composer";
                  closeWorkbench();
                }}
                snapshot={snapshot}
                busy={workflowBusy || uploading || composerBusy || navigationPending === true || connectionUnavailable}
                dispatch={async (action, clearDraftRevision) => (await performAction(action, clearDraftRevision, true))?.ok === true}
                draft={workflowDrafts.get(conversation.sessionId ?? "new") ?? {}}
                changeDraft={changeWorkflowDraft}
                onClose={() => {
                  actionCloseFocus.current = "menu";
                  closeWorkbench();
                }}
              />
            ) : showContext && teamSelected ? (
              <TeamContext
                onOpenAssistants={() => openSettingsPanel(undefined, "assistants")}
                dispatchResult={dispatchResult}
                snapshot={snapshot}
                dispatch={dispatch}
                pendingActionTypes={pendingActionTypes}
                onClose={closeWorkbench}
                panelRef={teamContextRef}
                mobile={false}
                embedded

              />
            ) : null}
            </WorkspacePanel>
          </div>
          {showSettings ? (
            <SettingsPage
              pageRef={settingsPageRef}
              closeRequestRef={settingsCloseRequest}
              {...(sessionNavigation ? { sessionNavigation } : {})}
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
              onUseDraft={(text) => {
                if (teamSelected) {
                  const key = `team:${snapshot.team.conversationId}`;
                  const current = drafts.get(key);
                  drafts.set(key, { ...(current?.skill ? { skill: current.skill } : {}), ...(current?.picks === undefined ? {} : { picks: current.picks }), text: current?.text.trim() ? `${current.text}\n\n${text}` : text });
                  setTeamDraftRevision((currentRevision) => currentRevision + 1);
                } else {
                  draftRevision.current += 1;
                  setDraft(draft.trim() ? `${draft}\n\n${text}` : text);
                }
                setShowSettings(false);
                setTimeout(() => teamSelected ? document.querySelector<HTMLTextAreaElement>('[name="team-message"]')?.focus() : composerRef.current?.focus(), 0);
              }}
              onOpenSession={(sessionId) => {
                void dispatchResult({ type: "select-session", sessionId }).then((result) => {
                  if (!result?.ok || !lifetime.active) return;
                  setShowSettings(false);
                });
              }}
              onStartConversation={(profile) => {
                void dispatchResult({ type: "start-new-conversation" }).then((result) => {
                  if (!result?.ok || !lifetime.active) return;
                  setAssistantDrafts((current) =>
                    new Map(current).set("__new__", { assistant: summarizeAssistant(profile) }),
                  );
                  setShowSettings(false);
                });
              }}
            />
          ) : null}
          {showShortcuts ? (
            <ShortcutsDialog
              sendKey={rendererPreferences(snapshot)?.sendKey ?? "enter"}
              onClose={() => setShowShortcuts(false)}
            />
          ) : null}
          {goalConfigDialog ? (
            <GoalConfigDialog
              mode={goalConfigDialog}
              initialObjective={draft.trim()}
              initialDraft={goalConfigDraft}
              busy={pendingActionTypes.has("start-goal")}
              {...(goalConfigError === undefined ? {} : { error: goalConfigError })}
              onSaveOptions={(nextDraft) => {
                saveGoalConfigDraft(nextDraft);
              }}
              onStartGoal={(objective, nextDraft) => {
                saveGoalConfigDraft(nextDraft);
                setGoalConfigError(undefined);
                const session =
                  conversation.sessionId === undefined ? {} : { sessionId: conversation.sessionId };
                const selection = {
                  ...(snapshot.home.ok && snapshot.home.value?.conversationAssistant !== undefined
                    ? { assistantId: currentAssistant?.id ?? null }
                    : {}),
                  ...(assistantDraft.overrides?.modelEndpointId === undefined
                    ? {}
                    : { modelEndpointId: assistantDraft.overrides.modelEndpointId }),
                  ...(assistantDraft.overrides?.reasoningOptionId === undefined
                    ? {}
                    : { reasoningOptionId: assistantDraft.overrides.reasoningOptionId }),
                };
                void performAction(
                  {
                    type: "start-goal",
                    input: {
                      ...session,
                      ...selection,
                      objective,
                      ...buildStartGoalOptions(nextDraft),
                      idempotencyKey: createRequestId(),
                    },
                  },
                  undefined,
                  true,
                ).then((result) => {
                  if (!lifetime.active) return;
                  if (result?.ok) {
                    setGoalConfigDialog(undefined);
                    setGoalConfigError(undefined);
                  } else {
                    setGoalConfigError(result?.message ?? workflowT("goalActionFailed"));
                  }
                });
              }}
              onClose={() => {
                if (!pendingActionTypes.has("start-goal")) {
                  setGoalConfigDialog(undefined);
                  setGoalConfigError(undefined);
                }
              }}
            />
          ) : null}
          {pendingFork ? (
            <ForkConversationDialog
              folders={pendingFork.folders}
              effectsPossible={pendingFork.effectsPossible}
              busy={forking}
              {...(forkError === undefined ? {} : { error: forkError })}
              onConfirm={(mode) =>
                void executeFork({
                  sessionId: pendingFork.sessionId,
                  ...(pendingFork.cursor === undefined ? {} : { cursor: pendingFork.cursor }),
                  inheritWorkspaceFolders: mode,
                  ...(pendingFork.dispatchAction === undefined
                    ? {}
                    : { dispatchAction: pendingFork.dispatchAction }),
                })
              }
              onClose={() => {
                if (!forking) {
                  setPendingFork(undefined);
                  setForkError(undefined);
                }
              }}
            />
          ) : null}
          {exportToast ? (
            <StatusToast
              message={conversationT(
                exportToast === "reply" ? "replyExported" : "conversationExported",
              )}
              onDismiss={() => setExportToast(undefined)}
              dataAttr="data-ui-export-status"
            />
          ) : forkToast ? (
            <StatusToast
              message={conversationT(
                forkToast.variant === "edited" ? "branchEditedToast" : "branchCreatedToast",
              )}
              action={{
                label: conversationT("branchBackToOriginal"),
                dataAttr: "data-ui-fork-back-to-source",
                onClick: () => {
                  const target = forkToast.sourceSessionId;
                  setForkToast(undefined);
                  void dispatch({ type: "select-session", sessionId: target });
                },
              }}
              onDismiss={() => setForkToast(undefined)}
              dataAttr="data-ui-fork-status"
            />
          ) : null}
        </main>
      </CardInteractionContext.Provider>
      </ResultReaderContext.Provider>
      </WorkbenchFileContext.Provider>
      </ReasoningVisibility>
    </PortalContainerProvider>
    </ConversationScrollMemoryProvider>
    </MemoryRefreshContext.Provider>
    </TransientStreamContext.Provider>
  );
}

const MAX_WARM_SANDBOX_SESSIONS = 3;

interface WarmSandboxSession {
  readonly sessionId: string;
  readonly snapshot: Snapshot;
  readonly lastUsed: number;
}

function snapshotHasSandboxCard(snapshot: Snapshot): boolean {
  return snapshot.conversation.historyRows.some((row) =>
    row.parts.some(
      (part) =>
        part.type === "resource" &&
        (isHtmlArtifactResource(part) || isMcpAppMediaType(part.mediaType)),
    ),
  );
}

/**
 * Keeps up to MAX_WARM_SANDBOX_SESSIONS recently visited sessions containing sandboxed
 * HTML Artifact or MCP App iframes in stable DOM insertion order so React 19.2 <Activity>
 * hides them in-place without moving or reloading live iframe contexts.
 */
function reconcileWarmSandboxSessions({
  current,
  snapshot,
  teamSelected,
  nextSeq,
}: {
  readonly current: readonly WarmSandboxSession[];
  readonly snapshot: Snapshot;
  readonly teamSelected: boolean;
  readonly nextSeq: () => number;
}): readonly WarmSandboxSession[] {
  const activeSessionId = !teamSelected ? snapshot.conversation.sessionId : undefined;
  const recentIds =
    snapshot.view.recentSessions.length > 0
      ? new Set(snapshot.view.recentSessions.map((item) => item.sessionId))
      : undefined;
  let next = current;
  let changed = false;

  if (recentIds !== undefined) {
    const pruned = next.filter(
      (entry) => entry.sessionId === activeSessionId || recentIds.has(entry.sessionId),
    );
    if (pruned.length !== next.length) {
      next = pruned;
      changed = true;
    }
  }

  if (activeSessionId !== undefined && snapshotHasSandboxCard(snapshot)) {
    const existingIndex = next.findIndex((entry) => entry.sessionId === activeSessionId);
    if (existingIndex >= 0) {
      const existing = next[existingIndex]!;
      if (existing.snapshot !== snapshot) {
        const updated = [...next];
        updated[existingIndex] = {
          sessionId: activeSessionId,
          snapshot,
          lastUsed: nextSeq(),
        };
        return updated;
      }
      return changed ? next : current;
    }
    const appended = [...next];
    while (appended.length >= MAX_WARM_SANDBOX_SESSIONS) {
      let oldestIndex = 0;
      for (let i = 1; i < appended.length; i += 1) {
        if (appended[i]!.lastUsed < appended[oldestIndex]!.lastUsed) {
          oldestIndex = i;
        }
      }
      appended.splice(oldestIndex, 1);
    }
    appended.push({
      sessionId: activeSessionId,
      snapshot,
      lastUsed: nextSeq(),
    });
    return appended;
  }

  return changed ? next : current;
}

const LAYERED_CONTROL = '[role="listbox"], [role="menu"], [role="dialog"], [role="alertdialog"]';

function hasOpenSettingsLayer(root: ParentNode | null | undefined): boolean {
  // Portaled editors remain the Escape owner even when disabling their focused
  // submit button makes the browser briefly move focus to the document body.
  return root?.querySelector('[data-ui-settings-subdialog], [data-ui-editor-dialog], [role="alertdialog"]') != null;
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
  if (action.type === "read-group-folders") return `${action.type}:${action.input.conversationId}`;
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
  return captureReturnFocus();
}
