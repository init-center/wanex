import { UsedMemoryDisclosure } from "../settings/used-memory.js";
import { useState, type ReactNode } from "react";
import type { Snapshot } from "../../application/model.js";
import type { Client } from "../../client/contracts.js";
import type { DispatchAction } from "../shared/action.js";
import { TimelineRow } from "../conversation/timeline.js";
import { ChildTasks } from "../conversation/child-tasks.js";
import { ConversationActivity } from "../conversation/activity.js";
import { ConversationRichText } from "../conversation/content.js";
import { assistantStreamText } from "../../application/conversation/stream.js";
import {
  OperationDetailContext,
  useOperationAccessKey,
} from "../conversation/operation-details.js";
import { ApprovalPanel } from "../conversation/approval.js";
import { RecoveryPanel } from "../conversation/recovery.js";
import { useAppTranslation } from "../../i18n/provider.js";
import styles from "./styles.module.css";
import buttons from "../primitives/styles.module.css";

/** One response inside the group's scroll owner. Never mounts a private Session timeline. */
export function TeamMemberActivity({
  member,
  published,
  interrupted = false,
  snapshot,
  dispatch,
  client,
  onSnapshot,
  onError,
  preserveReading,
}: {
  readonly member: NonNullable<Snapshot["team"]["work"]>[number];
  readonly published: boolean;
  readonly interrupted?: boolean;
  readonly snapshot: Snapshot;
  readonly dispatch: DispatchAction;
  readonly client: Client;
  readonly onSnapshot: (snapshot: Snapshot) => void;
  readonly onError: (message: string) => void;
  readonly preserveReading: boolean;
}): ReactNode {
  const conversation = member.conversation;
  const accessKey = useOperationAccessKey(conversation.sessionId, snapshot.workspaceFolders);
  if (!conversation.operation) return null;
  const rowIds = new Set(conversation.operation.transcript.rows.map((row) => row.key));
  const rows = conversation.operation.transcript.rows
    .filter((row) => row.role !== "user")
    .map(
      ({ key, ...row }) =>
        conversation.historyRows.find((item) => item.id === key) ?? { ...row, id: key },
    );
  const stream =
    conversation.transientAssistant?.parts.map((part, index) => ({
      ...part,
      key: `stream:${index}`,
    })) ?? [];
  const text = assistantStreamText(conversation.transientAssistant);
  const active = !conversation.operation.capabilities.terminal;
  return (
    <section
      className={styles["team-member-activity"]}
      data-ui-team-work={member.participantId}
      data-ui-member-state={conversation.state}
      data-ui-team-turn={member.turnId}
    >
      <OperationDetailContext.Provider
        value={{ client, sessionId: conversation.sessionId, accessKey }}
      >
        <ConversationActivity
          conversation={conversation}
          childTasks={conversation.operation.childTasks ?? []}
          dispatch={dispatch}
          parts={[...rows.flatMap((row) => row.parts), ...stream]}
          showFeedback
          preserveReading={preserveReading}
          compactTerminal={interrupted}
          terminalAfterAnswer={interrupted}
        />
        {interrupted ? null : <ChildTasks tasks={conversation.operation.childTasks ?? []} />}
        <>
          {rows.map((row) => (
            <TimelineRow
              key={row.id}
              row={published ? { ...row, parts: [], capabilityRequests: [] } : row}
              timestamp={row.createdAt}
              hideProcess
              grouped
              client={client}
              dispatch={dispatch}
              currentCapabilityRowIds={rowIds}
              {...(conversation.operationId === undefined
                ? {}
                : { operationId: conversation.operationId })}
              {...(conversation.sessionId === undefined
                ? {}
                : { sessionId: conversation.sessionId })}
              onSnapshot={onSnapshot}
              onError={onError}
            />
          ))}
          {!published && text && active ? (
            <div data-ui-transient-assistant>
              <ConversationRichText source={text} />
            </div>
          ) : null}
        </>
      </OperationDetailContext.Provider>
      {(conversation.operation.approvals?.items.length ?? 0) > 0 ? (
        <ApprovalPanel snapshot={{ ...snapshot, conversation }} dispatch={dispatch} />
      ) : null}
      <RecoveryPanel conversation={conversation} dispatch={dispatch} />
      {(member.memoryCount ?? 0) > 0 && conversation.sessionId ? (
        <UsedMemoryDisclosure
          key={`${conversation.sessionId}:${member.turnId}`}
          sessionId={conversation.sessionId}
          turnId={member.turnId}
          client={client}
        />
      ) : null}
    </section>
  );
}

export function StopTeamMember({ member, dispatch }: {
  readonly member: NonNullable<Snapshot["team"]["work"]>[number];
  readonly dispatch: DispatchAction;
}): ReactNode {
  const { t } = useAppTranslation("controls");
  const [stopping, setStopping] = useState(false);
  const { sessionId, operationId, canCancel } = member.conversation;
  if (!canCancel || !sessionId || !operationId) return null;
  return (
    <button type="button" className={buttons.button} data-variant="quiet" disabled={stopping}
      onClick={() => {
        setStopping(true);
        void dispatch({ type: "cancel-conversation", input: {
          sessionId, operationId, reason: "User stopped team member",
        } }).finally(() => setStopping(false));
      }}
    >{t("stopMember")}</button>
  );
}
