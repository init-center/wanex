import { Disclosure, DisclosureTrigger } from "../primitives/disclosure.js";
import { AssistantAvatar } from "../assistant-avatar/index.js";
import { HistoricalTeamActivity } from "./historical-activity.js";
import { UsedMemoryDisclosure } from "../settings/used-memory.js";
import { MemoryDialog } from "../settings/memory.js";
import { MessageActions } from "../conversation/message-actions.js";
import { Memory } from "../icons/index.js";
import { TeamMemberActivity } from "./member-activity.js";
import { Fragment } from "react";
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
import { useEffect, useMemo, useState, useRef, type ReactNode } from "react";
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
import { useConversationScrollOwnership } from "../conversation/scroll.js";
import { ResourceCard } from "../resources/card.js";
import type { DispatchAction, DispatchActionResult } from "../shared/action.js";
import { cx } from "../cx.js";
import type { ControlsTranslator } from "../../i18n/controls.js";

export function TeamTimeline({
  snapshot,
  dispatch,
  dispatchResult,
  client,
  onSnapshot,
  onError,
}: {
  readonly snapshot: Snapshot;
  readonly dispatch: DispatchAction;
  readonly dispatchResult: DispatchActionResult;
  readonly client: Client;
  readonly onSnapshot: (snapshot: Snapshot) => void;
  readonly onError: (message: string) => void;
}): ReactNode {
  const { t } = useAppTranslation("controls");
  const team = snapshot.team;
  const page = team.page;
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
    prepareForHistoryPrepend,
    cancelHistoryPrepend,
  } = useConversationScrollOwnership({
    sessionKey: team.conversationId ?? "no-team",
    canonicalRevision,
  });
  const [historyLoadState, setHistoryLoadState] = useState<"idle" | "loading" | "failed">("idle");
  const [historyLoadError, setHistoryLoadError] = useState<"groupHistoryFailed">();
  const participants = useMemo(
    () =>
      new Map(page?.participants.map((participant) => [participant.participantId, participant])),
    [page?.participants],
  );

  useEffect(() => {
    setHistoryLoadState("idle");
    setHistoryLoadError(undefined);
  }, [team.conversationId]);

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
    if (loaded) {
      setHistoryLoadState("idle");
      return;
    }
    cancelHistoryPrepend();
    setHistoryLoadState("failed");
    setHistoryLoadError("groupHistoryFailed");
  }

  return (
    <div className={cx(conversationStyles["timeline-frame"], teamStyles["team-timeline-frame"])}>
      <div
        ref={viewportRef}
        className={cx(conversationStyles["timeline"], teamStyles["team-timeline"])}
        role="log"
        aria-label={t("groupMessages")}
        aria-live="polite"
        aria-relevant="additions text"
        data-ui-team-timeline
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
            page.messages.map((message) => {
              const published = snapshot.team.work?.find(
                (work) => work.replyMessageId === message.messageId,
              );
              return (
                <Fragment key={message.messageId}>
                  <TeamMessage
                    conversationId={page.conversation.conversationId}
                    dispatch={dispatch}
                    dispatchResult={dispatchResult}
                    message={message}
                    mode={page.conversation.mode}
                    participant={participants.get(message.authorParticipantId)}
                    participants={participants}
                    rounds={page.rounds}
                    deliveries={page.deliveries}
                    client={client}
                    activity={
                      published === undefined ? (
                        message.authorSnapshot === undefined ? undefined : (
                          <HistoricalTeamActivity
                            message={message}
                            snapshot={snapshot}
                            dispatch={dispatch}
                            client={client}
                            onSnapshot={onSnapshot}
                            onError={onError}
                            preserveReading={showJumpToLatest}
                          />
                        )
                      ) : published.conversation.operation?.childTasks?.length ? undefined : (
                        <TeamMemberActivity
                          member={published}
                          published
                          snapshot={snapshot}
                          dispatch={dispatch}
                          client={client}
                          onSnapshot={onSnapshot}
                          onError={onError}
                          preserveReading={showJumpToLatest}
                        />
                      )
                    }
                  />
                  {snapshot.team.work
                    ?.filter(
                      (work) =>
                        work.sourceMessageId === message.messageId &&
                        (work.replyMessageId === undefined ||
                          (work.conversation.operation?.childTasks?.length ?? 0) > 0),
                    )
                    .map((work) => (
                      <TeamMemberActivity
                        key={`${work.participantId}:${work.turnId}`}
                        member={work}
                        published={work.replyMessageId !== undefined}
                        snapshot={snapshot}
                        dispatch={dispatch}
                        client={client}
                        onSnapshot={onSnapshot}
                        onError={onError}
                        preserveReading={showJumpToLatest}
                      />
                    ))}
                </Fragment>
              );
            })
          )}
        </div>
      </div>
      {showJumpToLatest ? (
        <button type="button" className={conversationStyles["jump-latest"]} onClick={jumpToLatest}>
          <ArrowDown size={14} aria-hidden="true" /> {t("jumpToLatest")}
        </button>
      ) : null}
    </div>
  );
}

function TeamMessage({
  conversationId,
  dispatch,
  dispatchResult,
  message,
  mode,
  participant,
  participants,
  rounds,
  deliveries,
  client,
  activity,
}: {
  readonly conversationId: string;
  readonly dispatch: DispatchAction;
  readonly dispatchResult: DispatchActionResult;
  readonly message: TeamMessageReadModel;
  readonly mode: TeamConversationSummary["mode"];
  readonly participant: TeamParticipantReadModel | undefined;
  readonly participants: ReadonlyMap<string, TeamParticipantReadModel>;
  readonly rounds: readonly TeamRoundReadModel[];
  readonly deliveries: readonly TeamDeliveryReadModel[];
  readonly client: Client;
  readonly activity?: ReactNode;
}): ReactNode {
  const { t } = useAppTranslation("controls");
  const { t: memoryText } = useAppTranslation("memories");
  const memoryTrigger = useRef<HTMLButtonElement>(null);
  const [savingMemory, setSavingMemory] = useState(false);
  const text = message.content
    .filter((part) => part.type === "text")
    .map((part) => part.text)
    .join("\n\n");
  const authorKind = participant?.kind ?? "system";
  const round = rounds.find((candidate) => candidate.sourceMessageId === message.messageId);
  const roundDeliveries =
    round === undefined ? [] : deliveries.filter((delivery) => delivery.roundId === round.roundId);
  return (
    <article
      className={cx(teamStyles["team-message"], authorKind === "user" && teamStyles["is-user"])}
      data-ui-team-message
      data-ui-team-message-status={message.status}
    >
      <header className={teamStyles["team-message-header"]}>
        {authorKind === "agent" ? (
          <AssistantAvatar
            identity={
              message.authorSnapshot?.assistantId ??
              participant?.assistant?.id ??
              message.authorParticipantId
            }
            motion="static"
            avatarId={
              message.authorSnapshot ? message.authorSnapshot.avatarId : participant?.avatarId
            }
          />
        ) : (
          <span className={teamStyles["team-message-avatar"]} aria-hidden="true">
            {authorKind === "user" ? <UserRound size={14} /> : <CircleAlert size={14} />}
          </span>
        )}
        <strong>
          {message.authorSnapshot?.name ??
            participant?.displayName ??
            t(`participantKind.${authorKind}`)}
        </strong>
        {message.status === "failed" ? <span>{t("messageStatus.failed")}</span> : null}
      </header>
      {activity}
      <div className={cx(conversationStyles["message-body"], teamStyles["team-message-body"])}>
        {message.content.map((part) =>
          part.type === "text" ? (
            <ConversationRichText key={part.partId} source={part.text} />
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
      >
        {text ? (
          <button
            ref={memoryTrigger}
            type="button"
            aria-label={memoryText("saveConclusion")}
            title={memoryText("saveConclusion")}
            onClick={() => setSavingMemory(true)}
          >
            <Memory size={14} aria-hidden="true" />
          </button>
        ) : null}
      </MessageActions>
      {savingMemory ? (
        <MemoryDialog
          returnFocus={memoryTrigger}
          key={message.messageId}
          scope={{ kind: "group", id: conversationId }}
          dispatch={dispatchResult}
          onClose={() => setSavingMemory(false)}
          sourceMessageId={message.messageId}
          initialText={text}
        />
      ) : null}
      {round === undefined ? null : (
        <RoundProgress
          round={round}
          mode={mode}
          deliveries={roundDeliveries}
          participants={participants}
        />
      )}
    </article>
  );
}

function RoundProgress({
  round,
  mode,
  deliveries,
  participants,
}: {
  readonly round: TeamRoundReadModel;
  readonly mode: TeamConversationSummary["mode"];
  readonly deliveries: readonly TeamDeliveryReadModel[];
  readonly participants: ReadonlyMap<string, TeamParticipantReadModel>;
}): ReactNode {
  const { t } = useAppTranslation("controls");
  return (
    <Disclosure className={teamStyles["team-round"]} data-ui-team-round-status={round.status}>
      <DisclosureTrigger className={teamStyles["team-round-summary"]}>
        <RoundStatusIcon status={round.status} />
        <span>{roundStatusLabel(round, mode, t)}</span>
      </DisclosureTrigger>
      <ul className={teamStyles["team-deliveries"]} aria-label={t("agentResponses")}>
        {deliveries.map((delivery) => (
          <li key={delivery.deliveryId} data-ui-team-delivery-status={delivery.status}>
            <DeliveryStatusIcon status={delivery.status} />
            <span>
              {participants.get(delivery.participantId)?.displayName ?? t("participantKind.agent")}
            </span>
            <small>{t(`deliveryStatus.${delivery.status}`)}</small>
          </li>
        ))}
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
  readonly messageCode: "missing" | "responseMismatch" | undefined;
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
