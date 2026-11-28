import { Disclosure, DisclosureTrigger } from "../primitives/disclosure.js";
import { assistantIsWorking } from "../assistant-avatar/working.js";
import { AssistantAvatar } from "../assistant-avatar/index.js";
import { HistoricalTeamActivity } from "./historical-activity.js";
import { UsedMemoryDisclosure } from "../settings/used-memory.js";
import { MessageActions } from "../conversation/message-actions.js";
import { StopTeamMember, TeamMemberActivity } from "./member-activity.js";
import { deliveryNeedsRecovery, roundNeedsRecovery } from "./round-activity.js";
import { teamTimelineRows } from "./timeline-rows.js";
import conversationStyles from "../conversation/styles.module.css";
import teamStyles from "./styles.module.css";
import { useAppTranslation } from "../../i18n/provider.js";
import {
  ArrowDown,
  ArrowUp,
  Check,
  CircleAlert,
  CircleDashed,
  LoaderCircle,
  Minus,
  UserRound,
  X,
} from "../icons/index.js";
import { useEffect, useMemo, useRef, useState, useImperativeHandle, type Ref, type ReactNode } from "react";
import type { Snapshot } from "../../application/model.js";
import type {
  TeamDeliveryReadModel,
  TeamConversationSummary,
  TeamMessageReadModel,
  TeamParticipantReadModel,
  TeamRoundReadModel,
} from "@wanex/assistant/surface";
import type { Client } from "../../client/contracts.js";
import { ConversationRichText } from "../conversation/content.js";
import {
  ConversationFindBar,
  findTeamMatches,
  useFindTextHighlights,
} from "../conversation/find-bar.js";
import { useConversationScrollOwnership } from "../conversation/scroll.js";
import { ConversationScrollArea } from "../primitives/scroll-area.js";
import { ResourceCard } from "../resources/card.js";
import type { DispatchAction } from "../shared/action.js";
import { cx } from "../cx.js";
import type { ControlsTranslator } from "../../i18n/controls.js";

export interface TeamTimelineHandle {
  jumpToLatest(): void;
}

export function TeamTimeline({
  ref,
  snapshot,
  dispatch,
  client,
  onSnapshot,
  onError,
  findOpen = false,
  findOpenNonce = 0,
  onCloseFind,
}: {
  readonly ref?: Ref<TeamTimelineHandle>;
  readonly snapshot: Snapshot;
  readonly dispatch: DispatchAction;
  readonly client: Client;
  readonly onSnapshot: (snapshot: Snapshot) => void;
  readonly onError: (message: string) => void;
  readonly findOpen?: boolean;
  readonly findOpenNonce?: number;
  readonly onCloseFind?: () => void;
}): ReactNode {
  const { t } = useAppTranslation("controls");
  const team = snapshot.team;
  const page = team.page;
  const continuedDeliveries = useMemo(() => new Set(page?.messages.flatMap(message =>
    message.continuesDeliveryId !== undefined && message.status === "sent" ? [message.continuesDeliveryId] : [],
  )), [page?.messages]);
  const rows = useMemo(() => page ? teamTimelineRows(page.messages, page.deliveries, team.work ?? []) : [],
    [page, team.work]);
  const groupBusy = page?.conversation.activeRound ?? false;
  const canonicalRevision =
    page === undefined
      ? team.state
      : [
          page.messages.map((row) => `${row.messageId}:${row.updatedAt}:${row.status}`).join(","),
          page.rounds.map((row) => `${row.roundId}:${row.updatedAt}:${row.status}`).join(","),
          page.deliveries
            .map((row) => `${row.deliveryId}:${row.updatedAt}:${row.status}`)
            .join(","),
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
  } = useConversationScrollOwnership({
    sessionKey: team.conversationId === undefined ? "no-team" : `team:${team.conversationId}`,
    canonicalRevision,
    persistPosition: team.conversationId !== undefined,
  });
  useImperativeHandle(ref, () => ({ jumpToLatest }), [jumpToLatest]);
  const [historyLoadState, setHistoryLoadState] = useState<"idle" | "loading" | "failed">("idle");
  const [historyLoadError, setHistoryLoadError] = useState<"groupHistoryFailed">();
  const [findQuery, setFindQuery] = useState("");
  const [findIndex, setFindIndex] = useState(0);
  const participants = useMemo(
    () =>
      new Map(page?.participants.map((participant) => [participant.participantId, participant])),
    [page?.participants],
  );

  useEffect(() => {
    setHistoryLoadState("idle");
    setHistoryLoadError(undefined);
    setFindQuery("");
    setFindIndex(0);
  }, [team.conversationId]);

  const findMatches = useMemo(
    () => (findOpen && page ? findTeamMatches(page.messages, participants, findQuery) : []),
    [findOpen, page, participants, findQuery],
  );
  const findMatchSet = useMemo(() => new Set(findMatches), [findMatches]);
  const safeFindIndex =
    findMatches.length === 0 ? 0 : ((findIndex % findMatches.length) + findMatches.length) % findMatches.length;
  const activeFindMessageId = findMatches.length > 0 ? findMatches[safeFindIndex] : undefined;

  useEffect(() => {
    if (!findOpen || activeFindMessageId === undefined) return;
    pauseFollowing();
    const element = [
      ...(contentRef.current?.querySelectorAll<HTMLElement>("[data-ui-team-message-id]") ?? []),
    ].find((candidate) => candidate.dataset.uiTeamMessageId === activeFindMessageId);
    if (element !== undefined) navigateToElement(element);
  }, [findOpen, activeFindMessageId, pauseFollowing, navigateToElement, contentRef]);

  useFindTextHighlights(
    contentRef,
    findOpen ? findQuery : "",
    activeFindMessageId,
    canonicalRevision,
    { rowAttribute: "uiTeamMessageId" },
  );

  const teamConversationIdRef = useRef<string | undefined>(team.conversationId);
  teamConversationIdRef.current = team.conversationId;
  const teamMountedRef = useRef(true);
  useEffect(() => {
    teamMountedRef.current = true;
    return () => {
      teamMountedRef.current = false;
    };
  }, []);

  async function loadEarlierHistory(): Promise<void> {
    const conversationId = team.conversationId;
    const cursor = page?.nextCursor;
    if (conversationId === undefined || cursor === undefined || historyLoadState === "loading")
      return;
    setHistoryLoadState("loading");
    setHistoryLoadError(undefined);
    prepareForHistoryPrepend();
    const loaded = await dispatch({
      type: "load-earlier-team-history",
      input: { conversationId, cursor, limit: 50 },
    });
    if (!teamMountedRef.current || teamConversationIdRef.current !== conversationId) return;
    if (loaded) {
      setHistoryLoadState("idle");
      return;
    }
    cancelHistoryPrepend();
    setHistoryLoadState("failed");
    setHistoryLoadError("groupHistoryFailed");
  }

  return (
    <ConversationScrollArea
      overlay={
        <>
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
          {showJumpToLatest ? (
            <button type="button" className={conversationStyles["jump-latest"]} onClick={jumpToLatest}>
              <ArrowDown size={14} aria-hidden="true" /> {t("jumpToLatest")}
            </button>
          ) : null}
        </>
      }
      ref={viewportRef}
      className={cx(conversationStyles["timeline"], teamStyles["team-timeline"])}
      role="log"
      aria-label={t("groupMessages")}
      aria-live="polite"
      aria-relevant="additions text"
      data-ui-team-timeline
      data-reading-history={showJumpToLatest || undefined}
      data-ui-team-state={team.state}
      onScroll={handleScroll}
    >
      <div
        ref={contentRef}
        className={cx(
          conversationStyles["timeline-content"],
          teamStyles["team-timeline-content"],
        )}
      >
        {page?.nextCursor === undefined ? null : (
          <div className={conversationStyles["history-loader"]} data-ui-team-history-loader>
            <button
              type="button"
              disabled={historyLoadState === "loading"}
              onClick={() => void loadEarlierHistory()}
            >
              {historyLoadState === "loading" ? (
                <LoaderCircle size={14} className={teamStyles["is-running"]} />
              ) : (
                <ArrowUp size={14} />
              )}
              {t(historyLoadState === "loading" ? "loadingEarlier" : "loadEarlier")}
            </button>
            {historyLoadError === undefined ? null : (
              <span role="alert">{t(historyLoadError)}</span>
            )}
          </div>
        )}
        {team.state !== "ready" || page === undefined ? (
          <TeamUnavailable
            state={team.state}
            message={team.message}
            messageCode={team.messageCode}
          />
        ) : page.messages.length === 0 ? (
          <div className={teamStyles["team-empty"]}>
            <div className={teamStyles["team-empty-members"]} aria-hidden="true">
              {page.participants
                .filter((member) => member.kind === "agent" && member.state === "active")
                .slice(0, 4)
                .map((member) => (
                  <AssistantAvatar
                    key={member.participantId}
                    identity={member.assistant?.id ?? member.participantId}
                    avatarId={member.avatarId}
                    size={48}
                    motion="static"
                  />
                ))}
            </div>
            <h2>{t("startGroup")}</h2>
            <p>
              {page.conversation.mode === "coordinated"
                ? t("coordinatedExplanation")
                : t("discussionExplanation")}
            </p>
          </div>
        ) : (
          rows.map(({ key, message, work, delivery }) => {
            const activityProps = { snapshot, dispatch, client, onSnapshot, onError, preserveReading: showJumpToLatest };
            if (delivery?.interruptedExecution) {
              return (
                <HistoricalTeamActivity
                  key={key}
                  {...activityProps}
                  delivery={delivery}
                  currentMember={work?.conversation.operation?.capabilities.terminal ? work : undefined}
                  canContinue={delivery.status === "failed" && !groupBusy && page.conversation.state === "open" &&
                    participants.get(delivery.participantId)?.state === "active" && !continuedDeliveries.has(delivery.deliveryId)}
                  onContinued={jumpToLatest}
                />
              );
            }
            const activity = work ? <TeamMemberActivity {...activityProps} member={work} published={message !== undefined} />
              : message?.authorSnapshot ? <HistoricalTeamActivity {...activityProps} message={message} /> : undefined;
            const authorId = message?.authorParticipantId ?? work?.participantId ?? delivery?.participantId;
            return (
              <TeamMessage
                key={key}
                conversationId={page.conversation.conversationId}
                dispatch={dispatch}
                message={message}
                work={work}
                pendingStatus={delivery && !message && !work ? delivery.status : undefined}
                mode={page.conversation.mode}
                participant={authorId ? participants.get(authorId) : undefined}
                participants={participants}
                rounds={page.rounds}
                deliveries={page.deliveries}
                memberWork={team.work}
                continuationSourceVisible={message?.continuesDeliveryId !== undefined && page.deliveries.some(item =>
                  item.deliveryId === message.continuesDeliveryId && item.interruptedExecution !== undefined,
                )}
                client={client}
                activity={activity}
                isFindMatch={message !== undefined && findMatchSet.has(message.messageId)}
                isFindActive={message !== undefined && activeFindMessageId === message.messageId}
              />
            );
          })
        )}
      </div>
    </ConversationScrollArea>
  );
}

function TeamMessage({
  conversationId,
  dispatch,
  message,
  work,
  pendingStatus,
  mode,
  participant,
  participants,
  rounds,
  deliveries,
  memberWork,
  continuationSourceVisible,
  client,
  activity,
  isFindMatch,
  isFindActive,
}: {
  readonly conversationId: string;
  readonly dispatch: DispatchAction;
  readonly message: TeamMessageReadModel | undefined;
  readonly work: NonNullable<Snapshot["team"]["work"]>[number] | undefined;
  readonly pendingStatus: TeamDeliveryReadModel["status"] | undefined;
  readonly mode: TeamConversationSummary["mode"];
  readonly participant: TeamParticipantReadModel | undefined;
  readonly participants: ReadonlyMap<string, TeamParticipantReadModel>;
  readonly rounds: readonly TeamRoundReadModel[];
  readonly deliveries: readonly TeamDeliveryReadModel[];
  readonly memberWork: Snapshot["team"]["work"];
  readonly continuationSourceVisible: boolean;
  readonly client: Client;
  readonly activity?: ReactNode;
  readonly isFindMatch?: boolean;
  readonly isFindActive?: boolean;
}): ReactNode {
  const { t } = useAppTranslation("controls");
  const isContinuation = message?.continuesDeliveryId !== undefined;
  const text = isContinuation ? "" : message?.content
    .filter((part) => part.type === "text")
    .map((part) => part.text)
    .join("\n\n");
  const authorKind = participant?.kind ?? (work || pendingStatus || message?.authorSnapshot ? "agent" : "system");
  const round = rounds.find((candidate) => candidate.sourceMessageId === message?.messageId);
  const roundDeliveries =
    round === undefined ? [] : deliveries.filter((delivery) => delivery.roundId === round.roundId);
  const successor = isContinuation ? participants.get(roundDeliveries[0]?.participantId ?? "") : undefined;
  const continuationLabel = t("groupContinuedWith", {name: successor?.displayName ?? t("participantKind.agent")});
  const onlyDelivery = roundDeliveries.length === 1 ? roundDeliveries[0] : undefined;
  const serial = message?.discussionStyle === "sequential" || message?.discussionStyle === "ordered";
  const showProgress = round !== undefined && !(serial && round.status === "completed" && round.replied > 0) && !(round.status !== "running" &&
    (onlyDelivery?.interruptedExecution !== undefined || (isContinuation && onlyDelivery?.status === "replied")));
  return (
    <article
      className={cx(teamStyles["team-message"], authorKind === "user" && teamStyles["is-user"])}
      data-ui-team-message={message ? true : undefined}
      data-ui-team-message-id={message?.messageId}
      data-ui-team-reply={authorKind === "agent" || !message ? true : undefined}
      data-ui-team-message-status={message?.status}
      data-ui-find-match={isFindMatch ? "true" : undefined}
      data-ui-find-active={isFindActive ? "true" : undefined}
    >
      <header className={teamStyles["team-message-header"]}>
        {authorKind === "agent" ? (
          <AssistantAvatar
            identity={
              message?.authorSnapshot?.assistantId ??
              participant?.assistant?.id ??
              message?.authorParticipantId ?? work?.participantId ?? "member"
            }
            motion={!message && work && assistantIsWorking(work.conversation) ? "working" : "static"}
            avatarId={message?.authorSnapshot ? message.authorSnapshot.avatarId : work?.avatarId ?? participant?.avatarId}
          />
        ) : (
          <span className={teamStyles["team-message-avatar"]} aria-hidden="true">
            {authorKind === "user" ? <UserRound size={14} /> : <CircleAlert size={14} />}
          </span>
        )}
        <strong>
          {message?.authorSnapshot?.name ?? work?.displayName ??
            participant?.displayName ??
            t(`participantKind.${authorKind}`)}
        </strong>
        {!message && work ? <StopTeamMember member={work} dispatch={dispatch} /> : null}
        {pendingStatus ? <span>{t(`deliveryStatus.${pendingStatus}`)}</span> : null}
        {message?.status === "failed" ? <span>{t("messageStatus.failed")}</span> : null}
      </header>
      {activity}
      {message && (<>
        <div className={cx(conversationStyles["message-body"], teamStyles["team-message-body"])}>
          {isContinuation ? (
            continuationSourceVisible ? (
              <button type="button" className={teamStyles["team-continuation-source"]} onClick={() =>
                document.getElementById(`group-interruption-${message.continuesDeliveryId}`)?.scrollIntoView({ block: "nearest" })
              }>{continuationLabel}</button>
            ) : continuationLabel
          ) : message.content.map((part) =>
            part.type === "text" ? (
              <ConversationRichText key={part.partId} source={part.text} {...(part.mentions === undefined ? {} : { mentions: part.mentions })} />
            ) : (
              <ResourceCard
                key={part.partId}
                client={client}
                resource={part}
                {...(message.authorSnapshot?.sessionId === undefined
                  ? {}
                  : { sessionId: message.authorSnapshot.sessionId })}
              />
            ),
          )}
        </div>
        {!activity && message.authorSnapshot && message.authorSnapshot.memoryCount > 0 ? (
          <UsedMemoryDisclosure
            key={message.authorSnapshot.turnId}
            sessionId={message.authorSnapshot.sessionId}
            turnId={message.authorSnapshot.turnId}
            client={client}
          />
        ) : null}
        <MessageActions
          rowId={message.messageId}
          timestamp={message.createdAt}
          {...(text ? { text } : {})}
          dispatch={dispatch}
        />
        {showProgress ? (
          <RoundProgress
            round={round}
            mode={mode}
            directRecipient={successor}
            serial={serial}
            message={message}
            deliveries={roundDeliveries}
            memberWork={memberWork}
            participants={participants}
          />
        ) : null}
      </>)}
    </article>
  );
}

function RoundProgress({
  round,
  mode,
  directRecipient,
  serial,
  message,
  deliveries,
  memberWork,
  participants,
}: {
  readonly round: TeamRoundReadModel;
  readonly mode: TeamConversationSummary["mode"];
  readonly directRecipient?: TeamParticipantReadModel | undefined;
  readonly serial: boolean;
  readonly message: TeamMessageReadModel;
  readonly deliveries: readonly TeamDeliveryReadModel[];
  readonly memberWork: Snapshot["team"]["work"];
  readonly participants: ReadonlyMap<string, TeamParticipantReadModel>;
}): ReactNode {
  const { t } = useAppTranslation("controls");
  const needsRecovery = roundNeedsRecovery(round, deliveries, memberWork, [message]);
  const delivery = deliveries[0];
  const speaker = serial && round.status === "running"
    ? participants.get(deliveries.find(item => item.status === "responding")?.participantId ?? "")
    : undefined;
  const label = needsRecovery ? t("groupRoundNeedsRecovery")
    : directRecipient && delivery ? `${directRecipient.displayName} · ${t(`deliveryStatus.${delivery.status}`)}`
    : speaker ? t("discussionMemberResponding", { name: speaker.displayName })
    : roundStatusLabel(round, mode, t);
  return (
    <Disclosure className={teamStyles["team-round"]} data-ui-team-round-status={needsRecovery ? "recovery_required" : round.status}>
      <DisclosureTrigger className={teamStyles["team-round-summary"]}>
        {needsRecovery ? <CircleAlert size={13} /> : <RoundStatusIcon status={round.status} />}
        <span>{label}</span>
      </DisclosureTrigger>
      <ul className={teamStyles["team-deliveries"]} aria-label={t("agentResponses")}>
        {deliveries.map((delivery) => {
          const needsRecovery = deliveryNeedsRecovery(delivery, memberWork);
          return (
            <li key={delivery.deliveryId} data-ui-team-delivery-status={needsRecovery ? "recovery_required" : delivery.status}>
              {needsRecovery ? <CircleAlert size={12} /> : <DeliveryStatusIcon status={delivery.status} />}
              <span>
                {participants.get(delivery.participantId)?.displayName ?? t("participantKind.agent")}
              </span>
              <small>{needsRecovery ? t("groupMemberNeedsRecovery") : delivery.sourceUnavailable ? t("discussionSourceUnavailable") : t(`deliveryStatus.${delivery.status}`)}</small>
            </li>
          );
        })}
      </ul>
    </Disclosure>
  );
}

function TeamUnavailable({
  state,
  message,
  messageCode,
}: {
  readonly state: Snapshot["team"]["state"];
  readonly message: string | undefined;
  readonly messageCode: Snapshot["team"]["messageCode"];
}): ReactNode {
  const { t } = useAppTranslation("controls");
  return (
    <div className={teamStyles["team-empty"]}>
      <span aria-hidden="true">
        <CircleAlert size={20} />
      </span>
      <h2>{t(state === "no-selection" ? "chooseGroup" : "groupUnavailable")}</h2>
      <p>
        {messageCode === undefined
          ? (message ?? t(state === "no-selection" ? "selectOrCreateGroup" : "groupLoadFailed"))
          : t(`teamMessages.${messageCode}`)}
      </p>
    </div>
  );
}

function RoundStatusIcon({ status }: { readonly status: TeamRoundReadModel["status"] }): ReactNode {
  if (status === "running") return <LoaderCircle size={13} className={teamStyles["is-running"]} />;
  if (status === "completed") return <Check size={13} />;
  if (status === "failed") return <CircleAlert size={13} />;
  if (status === "cancelled") return <X size={13} />;
  return <Minus size={13} />;
}

function DeliveryStatusIcon({
  status,
}: {
  readonly status: TeamDeliveryReadModel["status"];
}): ReactNode {
  if (status === "responding")
    return <LoaderCircle size={12} className={teamStyles["is-running"]} />;
  if (status === "replied") return <Check size={12} />;
  if (status === "failed") return <CircleAlert size={12} />;
  if (status === "cancelled") return <X size={12} />;
  if (status === "passed") return <Minus size={12} />;
  return <CircleDashed size={12} />;
}

function roundStatusLabel(
  round: TeamRoundReadModel,
  mode: TeamConversationSummary["mode"],
  t: ControlsTranslator,
): string {
  if (mode === "coordinated") {
    if (round.status === "running") return t("coordinatorResponding");
    if (round.status === "completed") {
      return t(round.replied > 0 ? "coordinatorReplied" : "coordinatorPassed");
    }
    if (round.status === "partial") return t("coordinatorUnfinished");
    if (round.status === "failed") return t("coordinatorFailed");
    return t("coordinatorCancelled");
  }
  if (round.status === "running")
    return t("agentsFinished", {
      finished: round.replied + round.passed,
      expected: round.expected,
    });
  if (round.status === "completed")
    return round.passed === 0
      ? t("agentsReplied", { replied: round.replied })
      : t("agentsRepliedPassed", { replied: round.replied, passed: round.passed });
  if (round.status === "partial")
    return t("agentsUnfinished", {
      replied: round.replied,
      unfinished: round.failed + round.cancelled,
    });
  return t(round.status === "failed" ? "roundFailed" : "roundCancelled");
}
