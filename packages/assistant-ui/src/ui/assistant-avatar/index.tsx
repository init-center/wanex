import { useEffect, useId, useRef, type ReactNode } from "react";
import { assistantAvatarId, type AssistantAvatarId } from "@wanex/assistant/assistants";
import { avatarArtwork } from "./artwork.js";
import { observeAvatarMotion, type AvatarMotion } from "./motion.js";
import styles from "./styles.module.css";

/** Decorative identity media: the adjacent assistant name supplies the accessible label. */
export function AssistantAvatar({
  identity,
  avatarId,
  size = 32,
  motion = "interactive",
}: {
  readonly identity: string;
  readonly avatarId?: AssistantAvatarId | undefined;
  readonly size?: 20 | 24 | 32 | 40 | 48 | 54 | 56 | 64 | 72 | 76;
  readonly motion?: AvatarMotion;
}): ReactNode {
  const selected = assistantAvatarId(identity, avatarId);
  const idPrefix = useId();
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (motion === "static" || !ref.current) return;
    return observeAvatarMotion(ref.current, motion);
  }, [identity, selected, motion]);
  return (
    <span
      ref={ref}
      className={styles.portrait}
      aria-hidden="true"
      data-ui-avatar-size={size}
      data-ui-avatar={selected}
      data-ui-avatar-owner={identity}
      data-ui-avatar-motion={motion}
    >
      <svg viewBox="0 0 256 256" fill="none" aria-hidden="true" focusable="false">{avatarArtwork[selected](idPrefix)}</svg>
    </span>
  );
}
