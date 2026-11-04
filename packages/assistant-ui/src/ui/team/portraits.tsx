import type { ReactNode } from "react";
import type { AssistantAvatarId } from "@wanex/assistant/assistants";
import { AssistantAvatar } from "../assistant-avatar/index.js";
import { UsersRound } from "../icons/index.js";
import styles from "./styles.module.css";

/** Real member identity, never synthesized from the group title. */
export function TeamPortraits({
  members,
}: {
  readonly members?:
    | readonly { readonly assistantId: string; readonly avatarId: AssistantAvatarId }[]
    | undefined;
}): ReactNode {
  return (
    <span className={styles["team-portraits"]} aria-hidden="true" data-ui-team-portraits>
      {members?.length ? (
        members
          .slice(0, 2)
          .map((member) => (
            <AssistantAvatar
              key={member.assistantId}
              identity={member.assistantId}
              avatarId={member.avatarId}
              size={24}
              motion="static"
            />
          ))
      ) : (
        <UsersRound size={17} />
      )}
    </span>
  );
}
