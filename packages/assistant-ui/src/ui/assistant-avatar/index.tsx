import type { ReactNode } from "react";
import { assistantAvatarId, type AssistantAvatarId } from "@wanex/assistant/assistants";
import { avatarSources } from "./catalog.js";
import styles from "./styles.module.css";

/** Decorative identity media: the adjacent assistant name supplies the accessible label. */
export function AssistantAvatar({
  identity,
  avatarId,
  size = 32,
}: {
  readonly identity: string;
  readonly avatarId?: AssistantAvatarId | undefined;
  readonly size?: 24 | 32 | 48 | 54 | 64 | 76;
}): ReactNode {
  const selected = assistantAvatarId(identity, avatarId);
  return (
    <img
      className={styles.portrait}
      src={avatarSources[selected]}
      width={size}
      height={size}
      alt=""
      aria-hidden="true"
      draggable={false}
      data-ui-avatar={selected}
      data-ui-avatar-owner={identity}
    />
  );
}
