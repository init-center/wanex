import { Disclosure, DisclosureTrigger } from "../primitives/disclosure.js";
import { useEffect, useRef, useState, type ComponentProps, type ReactNode } from "react";
import type { TeamMessageReadModel } from "@wanex/assistant/surface";
import { projectConversationFromResult } from "../../application/conversation/projection.js";
import { TeamMemberActivity } from "./member-activity.js";
import { useAppTranslation } from "../../i18n/provider.js";
import buttons from "../primitives/styles.module.css";
import styles from "./styles.module.css";

type ActivityProps = Omit<ComponentProps<typeof TeamMemberActivity>, "member" | "published">;
export function HistoricalTeamActivity({
  message,
  ...props
}: ActivityProps & { readonly message: TeamMessageReadModel }): ReactNode {
  const { t } = useAppTranslation("controls");
  const [member, setMember] = useState<ComponentProps<typeof TeamMemberActivity>["member"]>();
  const [busy, setBusy] = useState(false),
    [failed, setFailed] = useState(false);
  const generation = useRef(0);
  const loadingRef = useRef(false),
    loadedRef = useRef(false);
  const author = message.authorSnapshot!;
  useEffect(() => {
    generation.current++;
    loadingRef.current = false;
    loadedRef.current = false;
    setMember(undefined);
    setFailed(false);
    return () => {
      generation.current++;
    };
  }, [props.client, author.sessionId, author.turnId]);
  async function load(): Promise<void> {
    if (loadingRef.current || loadedRef.current) return;
    loadingRef.current = true;
    const current = generation.current;
    setBusy(true);
    setFailed(false);
    try {
      const response = await props.client.dispatchAction({
        type: "read-team-execution",
        input: { sessionId: author.sessionId, turnId: author.turnId },
      });
      if (current !== generation.current) return;
      if (
        response.ok &&
        response.output?.kind === "web.team-execution" &&
        response.output.result.kind === "assistant.conversation-operation.found" &&
        response.output.result.operation.sessionId === author.sessionId &&
        response.output.result.operation.capabilities.terminal
      ) {
        loadedRef.current = true;
        setMember({
          participantId: message.authorParticipantId,
          sourceMessageId: message.parentMessageId ?? message.messageId,
          replyMessageId: message.messageId,
          turnId: author.turnId,
          displayName: author.name,
          memoryCount: author.memoryCount,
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
      {failed ? (
        <p role="alert">
          {t("executionUnavailable")}{" "}
          <button
            type="button"
            className={buttons.button}
            data-size="compact"
            onClick={() => void load()}
          >
            {t("retry")}
          </button>
        </p>
      ) : null}
      {member ? <TeamMemberActivity {...props} member={member} published /> : null}
    </Disclosure>
  );
}
