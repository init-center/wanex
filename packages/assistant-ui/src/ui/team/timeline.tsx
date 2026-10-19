import { useAppTranslation } from "../../i18n/provider.js";
import {
  ArrowDown,
  ArrowUp,
  Bot,
  Check,
  CircleAlert,
  CircleDashed,
  LoaderCircle,
  MessageSquare,
  Minus,
  UserRound,
  X,
} from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import type {
  Snapshot,
} from "../../application/model.js";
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
import type { DispatchAction } from "../shared/action.js";
import { classes } from "../classes.js";
import type { ControlsTranslator } from "../../i18n/controls.js";

export function TeamTimeline({
  snapshot,
  dispatch,
  client,
}: {
  readonly snapshot: Snapshot;
  readonly dispatch: DispatchAction;
  readonly client: Client;
}): ReactNode {
  const { t } = useAppTranslation("controls");
  const team = snapshot.team;
  const page = team.page;
  const canonicalRevision = page === undefined
    ? team.state
    : [
        page.messages.map((row) => `${row.messageId}:${row.updatedAt}:${row.status}`).join(","),
        page.rounds.map((row) => `${row.roundId}:${row.updatedAt}:${row.status}`).join(","),
        page.deliveries.map((row) => `${row.deliveryId}:${row.updatedAt}:${row.status}`).join(","),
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
    () => new Map(page?.participants.map((participant) => [participant.participantId, participant])),
    [page?.participants],
  );

  useEffect(() => {
    setHistoryLoadState("idle");
    setHistoryLoadError(undefined);
  }, [team.conversationId]);

  async function loadEarlierHistory(): Promise<void> {
    const conversationId = team.conversationId;
    const cursor = page?.nextCursor;
    if (conversationId === undefined || cursor === undefined || historyLoadState === "loading") return;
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
    <div className={classes("timeline-frame team-timeline-frame")}>
      <div
        ref={viewportRef}
        className={classes("timeline team-timeline")}
        role="log"
        aria-label={t("groupMessages")}
        aria-live="polite"
        aria-relevant="additions text"
        data-ui-team-timeline
        data-ui-team-state={team.state}
        onScroll={handleScroll}
      >
        <div ref={contentRef} className={classes("timeline-content team-timeline-content")}>
          {page?.nextCursor === undefined ? null : (
            <div className={classes("history-loader")} data-ui-team-history-loader>
              <button
                type="button"
                disabled={historyLoadState === "loading"}
                onClick={() => void loadEarlierHistory()}
              >
                {historyLoadState === "loading"
                  ? <LoaderCircle size={14} className={classes("is-running")} />
                  : <ArrowUp size={14} />}
                {t(historyLoadState === "loading" ? "loadingEarlier" : "loadEarlier")}
              </button>
              {historyLoadError === undefined ? null : <span role="alert">{t(historyLoadError)}</span>}
            </div>
          )}
          {team.state !== "ready" || page === undefined ? (
            <TeamUnavailable state={team.state} message={team.message} messageCode={team.messageCode} />
          ) : page.messages.length === 0 ? (
            <div className={classes("team-empty")}>
              <span aria-hidden="true"><MessageSquare size={20} /></span>
              <h2>{t("startGroup")}</h2>
              <p>{page.conversation.mode === "coordinated"
                ? t("coordinatedExplanation")
                : t("discussionExplanation")}</p>
            </div>
          ) : (
            page.messages.map((message) => (
              <TeamMessage
                key={message.messageId}
                message={message}
                mode={page.conversation.mode}
                participant={participants.get(message.authorParticipantId)}
                participants={participants}
                rounds={page.rounds}
                deliveries={page.deliveries}
                client={client}
              />
            ))
          )}
        </div>
      </div>
      {showJumpToLatest ? (
        <button type="button" className={classes("jump-latest")} onClick={jumpToLatest}>
          <ArrowDown size={14} aria-hidden="true" /> {t("jumpToLatest")}
        </button>
      ) : null}
    </div>
  );
}

function TeamMessage({
  message,
  mode,
  participant,
  participants,
  rounds,
  deliveries,
  client,
}: {
  readonly message: TeamMessageReadModel;
  readonly mode: TeamConversationSummary["mode"];
  readonly participant: TeamParticipantReadModel | undefined;
  readonly participants: ReadonlyMap<string, TeamParticipantReadModel>;
  readonly rounds: readonly TeamRoundReadModel[];
  readonly deliveries: readonly TeamDeliveryReadModel[];
  readonly client: Client;
}): ReactNode {
  const { t } = useAppTranslation("controls");
  const authorKind = participant?.kind ?? "system";
  const round = rounds.find((candidate) => candidate.sourceMessageId === message.messageId);
  const roundDeliveries = round === undefined
    ? []
    : deliveries.filter((delivery) => delivery.roundId === round.roundId);
  return (
    <article
      className={classes(`team-message is-${authorKind}`)}
      data-ui-team-message
      data-ui-team-message-status={message.status}
    >
      <header className={classes("team-message-header")}>
        <span className={classes("team-message-avatar")} aria-hidden="true">
          {authorKind === "agent" ? <Bot size={14} /> : authorKind === "user" ? <UserRound size={14} /> : <CircleAlert size={14} />}
        </span>
        <strong>{participant?.displayName ?? t(`participantKind.${authorKind}`)}</strong>
        <span>{t(`messageStatus.${message.status}`)}</span>
      </header>
      <div className={classes("message-body team-message-body")}>
        {message.content.map((part) => part.type === "text"
          ? <ConversationRichText key={part.partId} source={part.text} />
          : <ResourceCard key={part.partId} client={client} resource={part} />)}
      </div>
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
    <div className={classes(`team-round is-${round.status}`)} data-ui-team-round-status={round.status}>
      <div className={classes("team-round-summary")}>
        <RoundStatusIcon status={round.status} />
        <span>{roundStatusLabel(round, mode, t)}</span>
      </div>
      <ul className={classes("team-deliveries")} aria-label={t("agentResponses")}>
        {deliveries.map((delivery) => (
          <li key={delivery.deliveryId} data-ui-team-delivery-status={delivery.status}>
            <DeliveryStatusIcon status={delivery.status} />
            <span>{participants.get(delivery.participantId)?.displayName ?? t("participantKind.agent")}</span>
            <small>{t(`deliveryStatus.${delivery.status}`)}</small>
          </li>
        ))}
      </ul>
    </div>
  );
}

function TeamUnavailable({ state, message, messageCode }: {
  readonly state: Snapshot["team"]["state"];
  readonly message: string | undefined;
  readonly messageCode: "missing" | "responseMismatch" | undefined;
}): ReactNode {
  const { t } = useAppTranslation("controls");
  return (
    <div className={classes("team-empty")}>
      <span aria-hidden="true"><CircleAlert size={20} /></span>
      <h2>{t(state === "no-selection" ? "chooseGroup" : "groupUnavailable")}</h2>
      <p>{messageCode === undefined ? message ?? t(state === "no-selection" ? "selectOrCreateGroup" : "groupLoadFailed") : t(`teamMessages.${messageCode}`)}</p>
    </div>
  );
}

function RoundStatusIcon({ status }: { readonly status: TeamRoundReadModel["status"] }): ReactNode {
  if (status === "running") return <LoaderCircle size={13} className={classes("is-running")} />;
  if (status === "completed") return <Check size={13} />;
  if (status === "failed") return <CircleAlert size={13} />;
  if (status === "cancelled") return <X size={13} />;
  return <Minus size={13} />;
}

function DeliveryStatusIcon({ status }: { readonly status: TeamDeliveryReadModel["status"] }): ReactNode {
  if (status === "responding") return <LoaderCircle size={12} className={classes("is-running")} />;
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
  if (round.status === "running") return t("agentsFinished", { finished: round.replied + round.passed, expected: round.expected });
  if (round.status === "completed") return round.passed === 0
    ? t("agentsReplied", { replied: round.replied })
    : t("agentsRepliedPassed", { replied: round.replied, passed: round.passed });
  if (round.status === "partial") return t("agentsUnfinished", { replied: round.replied, unfinished: round.failed + round.cancelled });
  return t(round.status === "failed" ? "roundFailed" : "roundCancelled");
}
