import { Disclosure, DisclosureTrigger } from "../primitives/disclosure.js";
import { useCallback, useEffect, useRef, useState, type ComponentProps, type ReactNode } from "react";
import type { TeamDeliveryReadModel, TeamMessageReadModel } from "@wanex/assistant/surface";
import { projectConversationFromResult } from "../../application/conversation/projection.js";
import { TeamMemberActivity } from "./member-activity.js";
import { useAppTranslation } from "../../i18n/provider.js";
import { AssistantAvatar } from "../assistant-avatar/index.js";
import { failureMessage } from "../conversation/failure-message.js";
import conversationStyles from "../conversation/styles.module.css";
import buttons from "../primitives/styles.module.css";
import styles from "./styles.module.css";

type HistoricalSource =
  | { readonly message: TeamMessageReadModel; readonly delivery?: never }
  | {
      readonly message?: never;
      readonly delivery: TeamDeliveryReadModel;
      readonly currentMember: ActivityPropsMember | undefined;
      readonly canContinue: boolean;
      readonly onContinued: () => void;
    };

type ActivityPropsMember = ComponentProps<typeof TeamMemberActivity>["member"];
type ActivityProps = Omit<ComponentProps<typeof TeamMemberActivity>, "member" | "published" | "interrupted">;
export function HistoricalTeamActivity(input: ActivityProps & HistoricalSource): ReactNode {
  const { message, delivery, client } = input;
  const currentMember = delivery === undefined ? undefined : input.currentMember;
  const viewportEntry = useRef<HTMLElement>(null);
  const { t } = useAppTranslation("controls");
  const [member, setMember] = useState<ActivityPropsMember>();
  const [busy, setBusy] = useState(false),
    [failed, setFailed] = useState(false);
  const generation = useRef(0);
  const loadingRef = useRef(false),
    loadedRef = useRef(false);
  const author = message?.authorSnapshot;
  const reference = author ?? delivery?.interruptedExecution;
  const sessionId = reference?.sessionId;
  const turnId = reference?.turnId;
  const participantId = message?.authorParticipantId ?? delivery?.participantId;
  const sourceMessageId = message?.parentMessageId ?? message?.messageId ?? delivery?.sourceMessageId;
  const participant = input.snapshot.team.page?.participants.find((item) => item.participantId === participantId);
  const resolvedAssistant = member?.conversation.operation?.assistant;
  const avatarId = currentMember?.avatarId ?? resolvedAssistant?.avatarId ?? participant?.avatarId;
  const name = currentMember?.displayName ?? resolvedAssistant?.name ?? participant?.displayName ?? t("participantKind.agent");
  const replyMessageId = message?.messageId;
  const authorName = author?.name;
  const memoryCount = author?.memoryCount;
  useEffect(() => {
    generation.current++;
    loadingRef.current = false;
    loadedRef.current = false;
    setMember(undefined);
    setFailed(false);
    return () => {
      generation.current++;
    };
  }, [client, sessionId, turnId]);
  useEffect(() => {
    if (currentMember === undefined) return;
    loadedRef.current = true;
    setMember(currentMember);
    setFailed(false);
  }, [currentMember]);

  const load = useCallback(async (): Promise<void> => {
    if (loadingRef.current || loadedRef.current || sessionId === undefined ||
        turnId === undefined || participantId === undefined || sourceMessageId === undefined) return;
    loadingRef.current = true;
    const current = generation.current;
    setBusy(true);
    setFailed(false);
    try {
      const response = await client.dispatchAction({
        type: "read-team-execution",
        input: { sessionId, turnId },
      });
      if (current !== generation.current) return;
      if (
        response.ok &&
        response.output?.kind === "web.team-execution" &&
        response.output.result.kind === "assistant.conversation-operation.found" &&
        response.output.result.operation.sessionId === sessionId &&
        response.output.result.operation.capabilities.terminal
      ) {
        loadedRef.current = true;
        setMember({
          participantId,
          sourceMessageId,
          ...(replyMessageId === undefined ? {} : { replyMessageId }),
          turnId,
          ...(authorName === undefined ? {} : { displayName: authorName }),
          ...(memoryCount === undefined ? {} : { memoryCount }),
          conversation: projectConversationFromResult(response.output.result),
        });
      } else setFailed(true);
    } catch {
      if (current === generation.current) setFailed(true);
    } finally {
      if (current === generation.current) {
        loadingRef.current = false;
        setBusy(false);
      }
    }
  }, [client, sessionId, turnId, participantId, sourceMessageId, replyMessageId, authorName, memoryCount]);

  useEffect(() => {
    const node = viewportEntry.current;
    if (node === null || currentMember !== undefined) return;
    if (typeof IntersectionObserver === "undefined") {
      void load();
      return;
    }
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      observer.disconnect();
      void load();
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [currentMember, load]);

  if (reference === undefined) return null;
  const retry = failed ? (
    <p role="alert">
      {t("executionUnavailable")}{" "}
      <button type="button" className={buttons.button} data-size="compact" onClick={() => void load()}>
        {t("retry")}
      </button>
    </p>
  ) : null;
  if (delivery !== undefined) {
    const activity = currentMember ?? member;
    return (
      <section ref={viewportEntry} id={`group-interruption-${delivery.deliveryId}`} className={styles["team-member-activity"]} data-ui-team-interrupted-execution={delivery.deliveryId}>
        <header className={styles["team-member-activity-heading"]}>
          <AssistantAvatar identity={participant?.assistant?.id ?? delivery.participantId} avatarId={avatarId} motion="static" />
          <strong>{name}</strong>
        </header>
        {activity ? <TeamMemberActivity {...input} member={activity} published={false} interrupted /> : retry}
        <InterruptedNotice
          {...input}
          conversation={activity?.conversation}
          canContinue={input.canContinue && (activity === undefined ||
            activity.conversation.state === "failed" || activity.conversation.state === "interrupted")}
        />
      </section>
    );
  }
  return (
    <Disclosure
      className={styles["team-history-activity"]}
      data-ui-historical-execution
      onOpenChange={(open) => {
        if (open && !member && !busy && !failed) void load();
      }}
    >
      <DisclosureTrigger>{t("executionDetails")}</DisclosureTrigger>
      {busy ? <p role="status">{t("loadingEarlier")}</p> : null}
      {retry}
      {member ? <TeamMemberActivity {...input} member={member} published /> : null}
    </Disclosure>
  );
}

function InterruptedNotice({ snapshot, dispatch, delivery, conversation, canContinue, onContinued }: {
  readonly snapshot: ActivityProps["snapshot"];
  readonly dispatch: ActivityProps["dispatch"];
  readonly delivery: TeamDeliveryReadModel;
  readonly conversation: ActivityPropsMember["conversation"] | undefined;
  readonly canContinue: boolean;
  readonly onContinued: () => void;
}): ReactNode {
  const { t } = useAppTranslation("conversation");
  const { t: controls } = useAppTranslation("controls");
  const [pending, setPending] = useState(false);
  const [accepted, setAccepted] = useState(false);
  const inFlight = useRef(false);
  const notice = useRef<HTMLElement>(null);
  const conversationId = snapshot.team.conversationId;
  const error = conversation?.operation?.error;
  const detail = error?.code === "incomplete_response" ? undefined
    : failureMessage(error?.code, t) ?? error?.message;
  async function submit(): Promise<void> {
    if (inFlight.current || conversationId === undefined || !canContinue || accepted) return;
    inFlight.current = true;
    setPending(true);
    try {
      if (await dispatch({ type: "submit-team-round", input: { conversationId, continueDeliveryId: delivery.deliveryId } })) {
        setAccepted(true);
        if (notice.current?.isConnected) onContinued();
      }
    } catch {
      // Dispatch owns user-facing errors and refreshes.
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }
  return (
    <aside ref={notice} className={conversationStyles["incomplete-notice"]} data-ui-team-interruption-notice>
      <div>
        <b>{controls(delivery.status === "cancelled" ? "groupReplyStopped" : "groupReplyInterrupted")}</b>
        {detail ? <p>{detail}</p> : null}
      </div>
      {canContinue && !accepted ? (
        <div className={conversationStyles["notice-actions"]}>
          <button type="button" disabled={pending} aria-busy={pending || undefined} onClick={() => void submit()}>
            {t("continueResponse")}
          </button>
        </div>
      ) : null}
    </aside>
  );
}
