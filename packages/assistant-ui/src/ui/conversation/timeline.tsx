import { ConversationPlan } from "./plan.js";
import { planSurrounds } from "./plan-surrounds.js";
import { GeneratedImageReveal } from "../resources/image-reveal.js";
import { ResultBundle } from "../resources/bundle.js";
import { rendererPreferences } from "../shared/renderer-preferences.js";
import { Disclosure, DisclosureTrigger } from "../primitives/disclosure.js";
import { ImplementPlan } from "../conversation-actions/controls.js";
import { ChildTasks } from "./child-tasks.js";
import conversationStyles from "./styles.module.css";
import { ArrowDown, ArrowUp, ListChecks, LoaderCircle } from "../icons/index.js";
import { Fragment, memo, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { VirtualTimeline, type TimelineNavigation } from "./virtual-timeline.js";
import type { ConversationHistoryRow, Snapshot } from "../../application/model.js";
import type { Client } from "../../client/contracts.js";
import { groupWorkspaceChanges } from "./workspace-change-groups.js";
import { WorkspaceChangeGroupCard } from "./workspace-change-group.js";
import { OperationDetailContext, useOperationAccessKey } from "./operation-details.js";
import { cx } from "../cx.js";
import { ResourceCard } from "../resources/card.js";
import type { DispatchAction } from "../shared/action.js";
import { projectMessageClipboardText } from "./content.js";
import { ApprovalPanel } from "./approval.js";
import { RecoveryPanel } from "./recovery.js";
import { ConversationActivity } from "./activity.js";
import { QuestionEditor } from "./question-editor.js";
import { MessageActions } from "./message-actions.js";
import { BranchLinksPill, ForkOriginDivider } from "./fork-lineage.js";
import { downloadReplyMarkdown } from "./export-markdown.js";
import { ConversationFindBar, findConversationMatches, useFindTextHighlights } from "./find-bar.js";
import { ConversationScrollArea } from "../primitives/scroll-area.js";
import { groupResponses, isContextRow, isProcessPart } from "./response-groups.js";
import { useTransientAttemptId } from "../shell/transient-stream-store.js";
import { useConversationScrollOwnership } from "./scroll.js";
import { ConversationMap } from "./conversation-map.js";
import { SelectionQuotePopover } from "./quote-selection.js";
import { useAppTranslation } from "../../i18n/provider.js";
import {
  EmptyGreeting,
  MessageHeader,
  PendingMessage,
  QuickStarts,
  ReplacedHistory,
  resourceImageLabel,
  StreamingAssistantBody,
  TimelineRow,
} from "./timeline-row.js";

export { EmptyGreeting, QuickStarts, TimelineRow };

export const ConversationTimeline = memo(function ConversationTimeline({
  snapshot,
  dispatch,
  client,
  onSnapshot,
  onError,
  embedded = false,
  approvalsInComposer = false,
  onPlanImplemented,
  onPlanEdit,
  planActionsDisabled,
  onQuote,
  onCompact,
  onFork,
  forkBusy = false,
  onSelectSession,
  onExportReply,
  onBranchAndSubmit,
  jumpTarget,
  onJumpHandled,
  findOpen = false,
  findOpenNonce = 0,
  onCloseFind,
}: {
  readonly embedded?: boolean;
  readonly approvalsInComposer?: boolean;
  readonly onPlanImplemented?: () => void;
  readonly onPlanEdit?: () => void;
  readonly planActionsDisabled?: boolean;
  readonly onQuote?: (quoteMarkdown: string) => void;
  readonly onCompact?: () => void;
  readonly onFork?: (request: { readonly cursor?: string; readonly effectsPossible: boolean }) => void;
  readonly forkBusy?: boolean;
  readonly onSelectSession?: (sessionId: string) => void;
  readonly onExportReply?: () => void;
  readonly onBranchAndSubmit?: (request: { readonly cursor: string; readonly text: string }) => Promise<boolean>;
  readonly jumpTarget?: {
    readonly sessionId: string;
    readonly sequence: number;
    readonly nonce: number;
    readonly query?: string;
  };
  readonly onJumpHandled?: () => void;
  readonly findOpen?: boolean;
  readonly findOpenNonce?: number;
  readonly onCloseFind?: () => void;
  readonly snapshot: Snapshot;
  readonly dispatch: DispatchAction;
  readonly client: Client;
  readonly onSnapshot: (snapshot: Snapshot) => void;
  readonly onError: (message: string) => void;
}): ReactNode {
  const { t } = useAppTranslation("conversation");
  const conversation = snapshot.conversation;
  type EditingQuestion = {
    readonly row: ConversationHistoryRow;
    readonly text: string;
    readonly source: NonNullable<ConversationHistoryRow["editSource"]> & {
      readonly expectedHistoryRevision: string;
    };
  };
  const restoreQuestionFocus = useRef<string | undefined>(undefined);
  const [questionDrafts, setQuestionDrafts] = useState<Readonly<Record<string, EditingQuestion>>>(
    {},
  );
  const sessionId = conversation.sessionId;
  const editing = sessionId === undefined ? undefined : questionDrafts[sessionId];
  const editBusy = !conversation.canSubmit || (conversation.queuedMessages?.length ?? 0) > 0;
  const sourceStillCurrent =
    editing !== undefined &&
    conversation.historyRows.some((row) => row.id === editing.row.id && !row.superseded);
  const editStale =
    editing !== undefined &&
    (!sourceStillCurrent ||
      editing.source.expectedHistoryRevision !== conversation.history?.revision);
  function openQuestion(row: ConversationHistoryRow): void {
    const history = conversation.history;
    if (
      sessionId === undefined ||
      row.editSource === undefined ||
      row.superseded ||
      history?.revision === undefined ||
      editBusy
    )
      return;
    const element = [
      ...(contentRef.current?.querySelectorAll<HTMLElement>("[data-ui-conversation-row]") ?? []),
    ].find((element) => element.dataset.uiConversationRow === row.id);
    if (element !== undefined) navigateToElement(element);
    setQuestionDrafts((previous) => ({
      ...previous,
      [sessionId]: {
        row,
        text: row.parts.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n\n"),
        source: { ...row.editSource!, expectedHistoryRevision: history.revision! },
      },
    }));
  }
  function closeQuestion(): void {
    if (sessionId === undefined) return;
    setQuestionDrafts((previous) => {
      const next = { ...previous };
      delete next[sessionId];
      return next;
    });
  }
  function renderQuestionEditor(): ReactNode {
    if (editing === undefined || sessionId === undefined) return null;
    const row = editing.row;
    const sourceIndex = conversation.historyRows.findIndex((candidate) => candidate.id === row.id);
    const previousForkRow =
      sourceIndex > 0
        ? [...conversation.historyRows.slice(0, sourceIndex)]
            .reverse()
            .find((candidate) => candidate.forkSource !== undefined)
        : undefined;
    const hasResourceAttachments = row.parts.some((part) => part.type === "resource");
    const operations =
      sourceIndex < 0
        ? []
        : conversation.historyRows
            .slice(sourceIndex + 1)
            .filter(
              (candidate) =>
                candidate.parts.some((part) => part.type === "tool") ||
                (candidate.workspaceChanges?.length ?? 0) > 0,
            );
    return (
      <>
        <QuestionEditor
          sendKey={rendererPreferences(snapshot)?.sendKey}
          key={editing.source.expectedHistoryRevision}
          text={editing.text}
          value={editing.text}
          source={editing.source}
          sessionId={sessionId}
          disabled={editBusy}
          stale={editStale}
          dispatch={dispatch}
          effectsPossible={conversation.historyPage.liveRowsTruncated || operations.some(operation =>
            (operation.workspaceChanges?.length ?? 0) > 0 || operation.parts.some(part => part.type === "tool" &&
              !["read", "list", "search", "inspect", "review", "analyze"].includes(part.presentation?.action ?? "unknown")))}
          {...(onBranchAndSubmit !== undefined &&
          previousForkRow?.forkSource !== undefined &&
          !hasResourceAttachments
            ? {
                onBranchAndSend: async (editedText: string) => {
                  const ok = await onBranchAndSubmit({
                    cursor: previousForkRow.forkSource!.cursor,
                    text: editedText,
                  });
                  if (ok) closeQuestion();
                  return ok;
                },
              }
            : {})}
          onDraftChange={(text) =>
            setQuestionDrafts((previous) =>
              previous[sessionId] === undefined
                ? previous
                : { ...previous, [sessionId]: { ...previous[sessionId]!, text } },
            )
          }
          onCancel={() => {
            restoreQuestionFocus.current = editing.row.id;
            closeQuestion();
          }}
          onSent={closeQuestion}
          {...(sourceStillCurrent && conversation.history?.revision !== undefined
            ? {
                onRefresh: () => {
                  const history = conversation.history!;
                  setQuestionDrafts((previous) =>
                    previous[sessionId] === undefined
                      ? previous
                      : {
                          ...previous,
                          [sessionId]: {
                            ...previous[sessionId]!,
                            source: {
                              ...previous[sessionId]!.source,
                              expectedHistoryRevision: history.revision!,
                            },
                          },
                        },
                  );
                },
              }
            : {})}
          attachments={row.parts
            .filter((part) => part.type === "resource")
            .map((part) => (
              <ResourceCard
                key={part.key}
                client={client}
                resource={part}
                sessionId={sessionId}
                {...(part.kind === "image" ? { label: resourceImageLabel(part, row.role, t) } : {})}
              />
            ))}
        />
        {operations.length === 0 ? null : (
          <Disclosure className={conversationStyles["replaced-history"]} data-ui-edit-operations>
            <DisclosureTrigger>{t("reviewOriginalOperations")}</DisclosureTrigger>
            <div className={conversationStyles["replaced-history-content"]}>
              {operations.map((operation) => (
                <TimelineRow
                  key={operation.id}
                  row={{
                    ...operation,
                    parts: operation.parts.filter((part) => part.type === "tool"),
                    capabilityRequests: [],
                  }}
                  timestamp={operation.createdAt}
                  hideProcess={false}
                  client={client}
                  dispatch={dispatch}
                  sessionId={sessionId}
                  currentCapabilityRowIds={new Set()}
                  onSnapshot={onSnapshot}
                  onError={onError}
                />
              ))}
            </div>
          </Disclosure>
        )}
      </>
    );
  }

  const operationAccessKey = useOperationAccessKey(
    conversation.sessionId,
    snapshot.workspaceFolders,
  );
  const currentRowIds = new Set(
    conversation.operation?.transcript.rows.map((row) => row.key) ?? [],
  );
  const currentProcessKeys = new Set(
    conversation.operation?.transcript.rows.flatMap((row) =>
      row.process === undefined ? [] : [row.process.key],
    ) ?? [],
  );
  for (const row of conversation.historyRows)
    if (row.process !== undefined && currentProcessKeys.has(row.process.key))
      currentRowIds.add(row.id);
  const canonicalRevision = [
    conversation.historyRows.map((row) => `${row.id}:${row.updatedAt}:${row.status}`).join(","),
    conversation.operation?.updatedAt ?? "",
  ].join("|");
  const {
    viewportRef,
    contentRef,
    showJumpToLatest,
    handleScroll,
    jumpToLatest,
    navigateToElement,
    prepareForHistoryPrepend,
    cancelHistoryPrepend,
    pauseFollowing,
    isFollowing,
    syncScrollPosition,
  } = useConversationScrollOwnership({
    sessionKey: conversation.sessionId === undefined ? "new-conversation" : `session:${conversation.sessionId}`,
    canonicalRevision,
    persistPosition: conversation.sessionId !== undefined,
  });
  const virtualNavigation = useRef<TimelineNavigation>(null);
  useEffect(() => {
    if (editing !== undefined || restoreQuestionFocus.current === undefined) return;
    const id = restoreQuestionFocus.current;
    restoreQuestionFocus.current = undefined;
    const row = [
      ...(contentRef.current?.querySelectorAll<HTMLElement>("[data-ui-conversation-row]") ?? []),
    ].find((element) => element.dataset.uiConversationRow === id);
    row?.querySelector<HTMLButtonElement>("[data-ui-edit-question]")?.focus();
  }, [editing, sessionId]);
  const currentCapabilityRowIds = new Set(
    conversation.operation?.transcript.rows
      .filter((row) => row.capabilityRequests.length > 0)
      .map((row) => row.key) ?? [],
  );
  const [historyLoadState, setHistoryLoadState] = useState<"idle" | "loading" | "failed">("idle");
  const [historyLoadError, setHistoryLoadError] = useState<string>();
  const [highlightedRowId, setHighlightedRowId] = useState<string>();
  const [jumpHighlightQuery, setJumpHighlightQuery] = useState("");
  const [findQuery, setFindQuery] = useState("");
  const [findIndex, setFindIndex] = useState(0);
  const highlightTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const jumpTracking = useRef<{ nonce?: number; pagesLoaded: number; handledNonce?: number }>({
    pagesLoaded: 0,
  });
  useEffect(() => {
    setHistoryLoadState("idle");
    setHistoryLoadError(undefined);
    setHighlightedRowId(undefined);
    setJumpHighlightQuery("");
    setFindQuery("");
    setFindIndex(0);
    if (highlightTimer.current !== undefined) {
      clearTimeout(highlightTimer.current);
      highlightTimer.current = undefined;
    }
  }, [conversation.sessionId]);
  const findMatches = useMemo(
    () => (findOpen ? findConversationMatches(conversation.historyRows, findQuery) : []),
    [findOpen, conversation.historyRows, findQuery],
  );
  const findMatchSet = useMemo(() => new Set(findMatches), [findMatches]);
  const safeFindIndex =
    findMatches.length === 0 ? 0 : ((findIndex % findMatches.length) + findMatches.length) % findMatches.length;
  const activeFindRowId = findMatches.length > 0 ? findMatches[safeFindIndex] : undefined;
  useEffect(() => {
    if (!findOpen || activeFindRowId === undefined) return;
    pauseFollowing();
    virtualNavigation.current?.reveal(activeFindRowId, navigateToElement);
  }, [findOpen, activeFindRowId]);
  const activeHighlightQuery = findOpen
    ? findQuery
    : highlightedRowId !== undefined
      ? jumpHighlightQuery
      : "";
  const activeHighlightRow = findOpen ? activeFindRowId : highlightedRowId;
  useFindTextHighlights(
    contentRef,
    activeHighlightQuery,
    activeHighlightRow,
    `${canonicalRevision}|${findOpen ? "1" : "0"}|${safeFindIndex}|${highlightedRowId ?? ""}|${jumpHighlightQuery}`,
    findOpen ? undefined : { tokenize: true, restrictToActiveRow: true },
  );
  const historySessionRef = useRef<string | undefined>(conversation.sessionId);
  historySessionRef.current = conversation.sessionId;
  const mountedTimelineRef = useRef(true);
  useEffect(() => {
    mountedTimelineRef.current = true;
    return () => {
      mountedTimelineRef.current = false;
      if (highlightTimer.current !== undefined) clearTimeout(highlightTimer.current);
    };
  }, []);

  async function loadEarlierHistory(): Promise<void> {
    const sessionId = conversation.sessionId;
    const cursor = conversation.historyPage.nextCursor;
    if (sessionId === undefined || cursor === undefined || historyLoadState === "loading") return;
    setHistoryLoadState("loading");
    setHistoryLoadError(undefined);
    try {
      prepareForHistoryPrepend({ managed: virtualNavigation.current?.ownsPrepend() ?? false });
      const loaded = await dispatch({
        type: "load-earlier-history",
        input: {
          sessionId,
          cursor,
          limit: conversation.historyPage.limit,
        },
      });
      if (!mountedTimelineRef.current || historySessionRef.current !== sessionId) return;
      if (!loaded) {
        cancelHistoryPrepend();
        throw new Error(t("historyFailed"));
      }
      setHistoryLoadState("idle");
    } catch (reason) {
      if (!mountedTimelineRef.current || historySessionRef.current !== sessionId) return;
      setHistoryLoadState("failed");
      setHistoryLoadError(reason instanceof Error ? reason.message : t("historyFailed"));
    }
  }
  useEffect(() => {
    if (jumpTarget === undefined) return;
    if (jumpTracking.current.nonce !== jumpTarget.nonce) {
      jumpTracking.current = { nonce: jumpTarget.nonce, pagesLoaded: 0 };
    }
    if (jumpTracking.current.handledNonce === jumpTarget.nonce) return;
    if (conversation.sessionId !== jumpTarget.sessionId) return;
    const targetRow =
      conversation.historyRows.find(
        (row) => row.sequence === jumpTarget.sequence && !row.superseded,
      ) ?? conversation.historyRows.find((row) => row.sequence === jumpTarget.sequence);
    if (targetRow !== undefined) {
      jumpTracking.current.handledNonce = jumpTarget.nonce;
      pauseFollowing();
      virtualNavigation.current?.reveal(targetRow.id, navigateToElement);
      setHighlightedRowId(targetRow.id);
      setJumpHighlightQuery(jumpTarget.query?.trim() ?? "");
      if (highlightTimer.current !== undefined) clearTimeout(highlightTimer.current);
      highlightTimer.current = setTimeout(() => {
        setHighlightedRowId((current) => (current === targetRow.id ? undefined : current));
        setJumpHighlightQuery("");
        highlightTimer.current = undefined;
      }, 3200);
      onJumpHandled?.();
      return;
    }
    if (
      conversation.historyPage.hasMore &&
      conversation.historyPage.nextCursor !== undefined &&
      historyLoadState === "idle" &&
      jumpTracking.current.pagesLoaded < 8
    ) {
      jumpTracking.current.pagesLoaded += 1;
      void loadEarlierHistory();
      return;
    }
    if (
      !conversation.historyPage.hasMore ||
      historyLoadState === "failed" ||
      jumpTracking.current.pagesLoaded >= 8
    ) {
      jumpTracking.current.handledNonce = jumpTarget.nonce;
      onJumpHandled?.();
    }
  }, [
    jumpTarget,
    conversation.sessionId,
    conversation.historyRows,
    conversation.historyPage.hasMore,
    conversation.historyPage.nextCursor,
    historyLoadState,
  ]);
  const timelineItems: {
    readonly key: string;
    readonly rowIds: readonly string[];
    readonly content: ReactNode;
  }[] = [];
  const changeGroups = groupWorkspaceChanges(conversation.historyRows);
  const groupedChanges = new Set(changeGroups.flatMap(group => group.changes.map(change => change.changeRef)));
  const units = [
    ...groupResponses(conversation.historyRows, currentRowIds, conversation.operationId),
  ];
  const currentGroup = units
    .filter(
      (unit) => unit.kind === "response" && unit.rows.some((row) => currentRowIds.has(row.id)),
    )
    .at(-1);
  const needsTail =
    currentGroup === undefined ||
    units
      .slice(units.indexOf(currentGroup) + 1)
      .some((unit) => unit.kind !== "row" || !isContextRow(unit.row));
  const untrackedTransientAttemptId = useTransientAttemptId(
    conversation,
    conversation.operationId === undefined,
  );
  const tailIdentity =
    conversation.operationId ??
    (untrackedTransientAttemptId === undefined
      ? undefined
      : `stream:${untrackedTransientAttemptId}`);
  const tailUnit = units.at(-1);
  const tailAnchor = tailUnit?.kind === "row" ? tailUnit.row.id : undefined;
  if (needsTail && tailIdentity !== undefined)
    units.push({
      kind: "response",
      key: tailAnchor === undefined ? `${tailIdentity}:head:0` : `response:${tailAnchor}:0`,
      rows: [],
    });
  const lastProcessSegment = new Map<string, number>();
  units.forEach((unit, index) => { if (unit.kind === "response" && unit.process !== undefined) lastProcessSegment.set(unit.process.key, index); });
  const latestResponse = units.filter(item => item.kind === "response").at(-1);
  for (const [unitIndex, unit] of units.entries()) {
    const props = {
      client,
      dispatch,
      currentCapabilityRowIds,
      onSnapshot,
      onError,
      conversation,
      ...(editing === undefined ? { onEditQuestion: openQuestion } : {}),
      ...(conversation.operationId === undefined ? {} : { operationId: conversation.operationId }),
      ...(conversation.sessionId === undefined ? {} : { sessionId: conversation.sessionId }),
    };
    if (unit.kind === "row") {
      timelineItems.push({
        key: unit.row.id,
        rowIds: [unit.row.id],
        content: (
          <TimelineRow
            key={unit.row.id}
            row={unit.row}
            timestamp={unit.row.createdAt}
            hideProcess={false}
            highlighted={highlightedRowId === unit.row.id}
            findMatch={findMatchSet.has(unit.row.id)}
            findActive={activeFindRowId === unit.row.id}
            {...(editing?.row.id === unit.row.id ? { questionEditor: renderQuestionEditor() } : {})}
            {...props}
          />
        ),
      });
      continue;
    }
    const current = needsTail
      ? unit === units.at(-1) && unit.rows.length === 0
      : unit === currentGroup;
    const parts = unit.rows.flatMap((row) => row.parts);
    const deliverables = [...new Map(parts.filter((part): part is Extract<typeof part, { type: "resource" }> => part.type === "resource" && part.sourceToolName === "workspace_present_files").map(part => [part.resourceId + part.sha256, part])).values()];
    const visibleRows = unit.rows.map((row) => ({
      ...row,
      parts: row.parts.filter((part) => !isProcessPart(part) && !(part.type === "resource" && part.sourceToolName === "workspace_present_files")),
      workspaceChanges: row.workspaceChanges?.filter(change => !groupedChanges.has(change.changeRef)) ?? [],
    }));
    const copyText = visibleRows
      .map(projectMessageClipboardText)
      .filter((text): text is string => text !== undefined)
      .join("\n\n");
    const process = unit.process;
    const laterSegment =
      process !== undefined &&
      (lastProcessSegment.get(process.key) ?? unitIndex) > unitIndex;
    const activityProcess = laterSegment
      ? { state: "succeeded" }
      : (process ?? (current ? undefined : { state: "unknown" }));
    const lastAssistantRow = unit.rows.filter((row) => row.role === "assistant").at(-1);
    const footerId = lastAssistantRow?.id ?? conversation.operationId ?? unit.key;
    const forkSource = lastAssistantRow?.forkSource;
    const branches = lastAssistantRow?.branches;
    const forkOrigin = unit.rows.find((row) => row.forkOrigin !== undefined)?.forkOrigin;
    const canForkRow =
      !editBusy &&
      forkSource !== undefined &&
      onFork !== undefined &&
      sessionId !== undefined;
    const forkEffectsPossible = (() => {
      if (lastAssistantRow === undefined) return false;
      const idx = conversation.historyRows.findIndex((candidate) => candidate.id === lastAssistantRow.id);
      if (idx < 0) return false;
      return conversation.historyRows.slice(idx + 1).some(
        (candidate) =>
          (candidate.workspaceChanges?.length ?? 0) > 0 ||
          candidate.parts.some(
            (part) =>
              part.type === "tool" &&
              !["read", "list", "search", "inspect", "review", "analyze"].includes(
                part.presentation?.action ?? "unknown",
              ),
          ),
      );
    })();
    const selectBranchSession = (targetSessionId: string): void => {
      if (onSelectSession !== undefined) onSelectSession(targetSessionId);
      else void dispatch({ type: "select-session", sessionId: targetSessionId });
    };
    const timestamp = laterSegment
      ? lastAssistantRow?.createdAt
      : current
        ? conversation.operation?.finishedAt
        : (process?.finishedAt ??
          (process === undefined ? lastAssistantRow?.createdAt : undefined));
    const author =
      lastAssistantRow?.assistant ?? (current ? conversation.operation?.assistant : undefined);
    const childTasks = (current ? conversation.operation?.childTasks : undefined) ?? (!laterSegment ? lastAssistantRow?.childTasks : undefined) ?? [];
    const incomplete = !laterSegment && ["failed", "interrupted", "cancelled", "rejected"].includes((current ? conversation.state : process?.state) ?? "");
    const lastTextRow = visibleRows.filter(row => row.role === "assistant" && row.parts.some(part => part.type === "text" && part.text.trim() !== "")).at(-1);
    const implementPlan = current ? <ImplementPlan snapshot={snapshot} dispatch={dispatch}
      {...(planActionsDisabled === undefined ? {} : { disabled: planActionsDisabled })}
      {...(onPlanEdit === undefined ? {} : { onEdit: onPlanEdit })}
      {...(onPlanImplemented === undefined ? {} : { onImplemented: onPlanImplemented })} /> : null;
    const operationPlan = conversation.operation?.plan;
    const sourcePresent = operationPlan?.sourceMessageId !== undefined && conversation.historyRows.some(row => row.id === operationPlan.sourceMessageId);
    let hasPlanCard = false;
    const answerRows = visibleRows.map(row => {
      const plan = operationPlan?.sourceMessageId === row.id ? operationPlan :
        current && operationPlan?.ready && row.id === lastTextRow?.id ? operationPlan : row.plan;
      if (plan?.content) {
        hasPlanCard = true;
        const surrounds = planSurrounds(row.parts) ?? { before: row.parts, after: [] };
        return <Fragment key={row.id}>
          {surrounds.before.length ? <TimelineRow row={{ ...row, parts: surrounds.before, capabilityRequests: [] }} timestamp={row.createdAt} hideProcess grouped {...props}/> : null}
          <ConversationPlan plan={plan}>{current && plan.ready ? implementPlan : null}</ConversationPlan>
          {surrounds.after.length || row.capabilityRequests.length ? <TimelineRow row={{ ...row, id: `${row.id}:after-plan`, parts: surrounds.after }} timestamp={row.createdAt} hideProcess grouped {...props}/> : null}
        </Fragment>;
      }
      return <TimelineRow key={row.id} row={row} timestamp={row.createdAt} hideProcess grouped partial={incomplete && conversation.transientAssistant === undefined && row.id === lastTextRow?.id} {...props} />;
    });
    const detachedPlan = current && operationPlan?.content && !operationPlan.ready && !sourcePresent
      ? <ConversationPlan plan={operationPlan}/> : null;
    const isSearchTarget =
      highlightedRowId !== undefined && unit.rows.some((row) => row.id === highlightedRowId);
    const isFindMatch = unit.rows.some((row) => findMatchSet.has(row.id));
    const isFindActive =
      activeFindRowId !== undefined && unit.rows.some((row) => row.id === activeFindRowId);
    timelineItems.push({
      key: unit.key,
      rowIds: unit.rows.map((row) => row.id),
      content: (
        <article
          key={unit.key}
          className={cx(conversationStyles["message"], conversationStyles["is-assistant"])}
          data-ui-assistant-response={unit.key}
          data-ui-latest-response={unit === latestResponse || undefined}
          data-ui-response-target={footerId}
          data-ui-search-target={isSearchTarget ? "true" : undefined}
          data-ui-find-match={isFindMatch ? "true" : undefined}
          data-ui-find-active={isFindActive ? "true" : undefined}
        >
        {author ? (
          <MessageHeader label={author.name} meta={undefined} role="assistant" assistant={author} />
        ) : null}
        <ConversationActivity
          conversation={conversation}
          childTasks={childTasks}
          dispatch={dispatch}
          parts={parts}
          showFeedback={current}
          terminalAfterAnswer
          preserveReading={current && showJumpToLatest}
          {...(activityProcess === undefined ? {} : { process: activityProcess })}
        />
        <ChildTasks tasks={childTasks} />
        {detachedPlan}
        {current && conversation.operation?.plan?.ready && !hasPlanCard ? <div className={conversationStyles["plan-card"]} data-ui-plan-card>
          <div className={conversationStyles["plan-card-heading"]}><ListChecks size={16} aria-hidden="true"/>{t("planProposal")}</div>
          {answerRows}{implementPlan}
        </div> : <>{answerRows}{!hasPlanCard ? implementPlan : null}</>}
        {current ? (
          <StreamingAssistantBody
            conversation={conversation}
            incomplete={incomplete}
            onStreamLayout={syncScrollPosition}
          />
        ) : null}
        {deliverables.length > 0 ? <ResultBundle count={deliverables.length}>
        {deliverables.map(resource => <ResourceCard key={resource.key} client={client} resource={resource} {...(sessionId === undefined ? {} : { sessionId })} />)}
        {changeGroups.filter(group => unit.rows.some(row => row.id === group.rowId)).map(group => (
          <WorkspaceChangeGroupCard key={group.groupRef} group={group} {...props} />
        ))}
        </ResultBundle> : changeGroups.filter(group => unit.rows.some(row => row.id === group.rowId)).map(group => (
          <WorkspaceChangeGroupCard key={group.groupRef} group={group} {...props} />
        ))}
        <MessageActions
          rowId={footerId}
          {...(!current && !laterSegment && process ? { process } : {})}
          {...(process?.modelId === undefined ? {} : { modelId: process.modelId })}
          {...(copyText.length === 0 ? {} : { text: copyText })}
          {...(copyText.length > 0 && (!current || !["running", "queued", "waiting", "cancel_requested"].includes(conversation.state))
            ? {
                onExport: () => {
                  const activeTitle = snapshot.view.recentSessions.find(
                    (item) => item.sessionId === conversation.sessionId,
                  )?.label;
                  downloadReplyMarkdown(activeTitle, copyText);
                  onExportReply?.();
                },
              }
            : {})}
          {...(timestamp === undefined ? {} : { timestamp })}
          {...(current ? { conversation } : {})}
          {...(current && onCompact ? { onCompact } : {})}
          {...(canForkRow
            ? {
                onFork: () =>
                  onFork!({
                    cursor: forkSource!.cursor,
                    effectsPossible: forkEffectsPossible,
                  }),
                forkBusy,
              }
            : {})}
          {...(branches && branches.length > 0
            ? { trailing: <BranchLinksPill branches={branches} onSelectSession={selectBranchSession} /> }
            : {})}
          dispatch={dispatch}
        />
        </article>
      ),
    });
    if (forkOrigin !== undefined) {
      timelineItems.push({
        key: `fork-origin:${unit.key}`,
        rowIds: [],
        content: (
          <ForkOriginDivider
            key={`fork-origin:${unit.key}`}
            fork={forkOrigin}
            onSelectSession={selectBranchSession}
          />
        ),
      });
    }
  }
  if (
    conversation.history?.fork !== undefined &&
    !conversation.historyRows.some((row) => row.forkOrigin !== undefined) &&
    timelineItems.length > 0
  ) {
    timelineItems.unshift({
      key: "fork-origin:top",
      rowIds: [],
      content: (
        <ForkOriginDivider
          key="fork-origin:top"
          fork={conversation.history.fork}
          onSelectSession={(targetSessionId) => {
            if (onSelectSession !== undefined) onSelectSession(targetSessionId);
            else void dispatch({ type: "select-session", sessionId: targetSessionId });
          }}
        />
      ),
    });
  }
  if (editing !== undefined && !sourceStillCurrent)
    timelineItems.push({
      key: `editing:${sessionId}`,
      rowIds: [editing.row.id],
      content: (
        <article
          key={`editing:${sessionId}`}
          className={cx(conversationStyles.message, conversationStyles["is-user"])}
          data-ui-editing-question={editing.row.id}
        >
          <div
            className={cx(conversationStyles["message-body"], conversationStyles["question-bubble"])}
            data-editing="true"
          >
            {renderQuestionEditor()}
          </div>
        </article>
      ),
    });
  if (units.length === 0)
    timelineItems.push({
      key: "activity",
      rowIds: [],
      content: <ConversationActivity key="activity" conversation={conversation} dispatch={dispatch} />,
    });
  return (
    <OperationDetailContext.Provider
      value={{ client, sessionId: conversation.sessionId, accessKey: operationAccessKey, ...(onSnapshot === undefined ? {} : { onSnapshot }) }}
    >
      <GeneratedImageReveal client={client} sessionId={sessionId} operationId={conversation.operationId} rows={conversation.historyRows} runningGeneration={conversation.operation?.state === "running" && conversation.operation.transcript.rows.some(row => row.parts.some(part => part.type === "tool" && part.state === "running" && part.activityMessages?.summary.code === "generate_image"))}>
      <ConversationScrollArea
        overlay={
          <>
            <ConversationMap
              key={conversation.sessionId ?? "new"}
              rows={conversation.historyRows}
              viewportRef={viewportRef}
              contentRef={contentRef}
              navigate={navigateToElement}
              virtualNavigation={virtualNavigation}
              navigateRow={id => {
                pauseFollowing();
                virtualNavigation.current?.reveal(id, navigateToElement);
              }}
            />
            {findOpen && onCloseFind ? (
              <ConversationFindBar
                query={findQuery}
                onQueryChange={(value) => {
                  setFindQuery(value);
                  setFindIndex(0);
                }}
                matchCount={findMatches.length}
                activeIndex={safeFindIndex}
                openNonce={findOpenNonce}
                onNext={() =>
                  setFindIndex((current) =>
                    findMatches.length === 0 ? 0 : (current + 1) % findMatches.length,
                  )
                }
                onPrev={() =>
                  setFindIndex((current) =>
                    findMatches.length === 0
                      ? 0
                      : (current - 1 + findMatches.length) % findMatches.length,
                  )
                }
                onClose={onCloseFind}
              />
            ) : null}
            {onQuote ? (
              <SelectionQuotePopover
                viewportRef={viewportRef}
                contentRef={contentRef}
                onQuote={onQuote}
              />
            ) : null}
          </>
        }
        ref={viewportRef}
        className={conversationStyles["timeline"]}
        role="log"
        aria-label={t("messages")}
        aria-live="polite"
        aria-relevant="additions text"
        data-ui-conversation-timeline
        {...(snapshot.plan.proposal.kind === "assistant.plan-proposal.found" ? {
          "data-ui-plan-proposal": snapshot.plan.proposal.proposal.proposalId,
          "data-ui-plan-revision": snapshot.plan.proposal.proposal.revision,
          "data-ui-plan-state": snapshot.plan.proposal.proposal.state,
          "data-ui-plan-execution": snapshot.plan.proposal.proposal.execution?.jobState,
        } : {})}
        data-ui-conversation-embedded={embedded ? "true" : undefined}
        data-ui-conversation-state={conversation.state}
        data-ui-details-pending={conversation.detailsPending ? "true" : "false"}
        data-ui-history-expanded={conversation.historyExpanded ? "true" : "false"}
        onScroll={handleScroll}
        {...(conversation.sessionId === undefined
          ? {}
          : { "data-ui-session-id": conversation.sessionId })}
        {...(conversation.operationId === undefined
          ? {}
          : { "data-ui-operation-id": conversation.operationId })}
      >
        <div ref={contentRef} className={conversationStyles["timeline-content"]} data-ui-conversation-column>
          {(conversation.history?.revisions.length ?? 0) > 0 &&
          conversation.sessionId !== undefined ? (
            <ReplacedHistory
              key={`${conversation.sessionId}:${conversation.history!.revisions.at(-1)!.id}`}
              sessionId={conversation.sessionId}
              client={client}
              dispatch={dispatch}
              onSnapshot={onSnapshot}
              onError={onError}
            />
          ) : null}
          {conversation.historyPage.hasMore ? (
            <div className={conversationStyles["history-loader"]} data-ui-history-loader>
              <button
                type="button"
                disabled={historyLoadState === "loading"}
                onClick={() => void loadEarlierHistory()}
              >
                {historyLoadState === "loading" ? (
                  <LoaderCircle size={14} className={conversationStyles["is-running"]} />
                ) : (
                  <ArrowUp size={14} />
                )}
                {t(historyLoadState === "loading" ? "historyLoading" : "historyLoad")}
              </button>
              {historyLoadError === undefined ? null : <span role="alert">{historyLoadError}</span>}
            </div>
          ) : null}
          {conversation.historyPage.liveRowsTruncated ? (
            <p className={conversationStyles["history-notice"]} role="status">
              {t("pendingHidden")}
            </p>
          ) : null}
          <VirtualTimeline
            key={sessionId ?? "new"}
            ref={virtualNavigation}
            viewportRef={viewportRef}
            liveTail={units.at(-1)?.kind === "response"}
            isFollowing={isFollowing}
            items={timelineItems}
          />
          {conversation.operation?.steering?.pending.map((item) => (
            <PendingMessage
              key={item.steeringId}
              label={t("guiding")}
              state="Pending"
              text={item.text}
            />
          ))}
          {!approvalsInComposer && (conversation.operation?.approvals?.items.length ?? 0) > 0 ? (
            <ApprovalPanel snapshot={snapshot} dispatch={dispatch} />
          ) : null}
          <RecoveryPanel conversation={conversation} dispatch={dispatch} />
        </div>
        {showJumpToLatest ? (
          <button
            type="button"
            className={conversationStyles["jump-latest"]}
            data-ui-action="jump-to-latest"
            onClick={jumpToLatest}
          >
            <ArrowDown size={14} aria-hidden="true" /> {t("jumpLatest")}
          </button>
        ) : null}
      </ConversationScrollArea>
      </GeneratedImageReveal>
    </OperationDetailContext.Provider>
  );
});
