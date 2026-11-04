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
  readonly size?: 24 | 32 | 48 | 54 | 64 | 76;
  readonly motion?: AvatarMotion;
}): ReactNode {
  const selected = assistantAvatarId(identity, avatarId);
  const idPrefix = useId();
  const ref = useRef<SVGSVGElement>(null);
  useEffect(() => {
    if (motion === "static" || !ref.current) return;
    return observeAvatarMotion(ref.current, motion);
  }, [identity, selected, motion]);
  return (
    <svg
      ref={ref}
      className={styles.portrait}
      viewBox="0 0 256 256"
      fill="none"
      width={size}
      height={size}
      aria-hidden="true"
      focusable="false"
      data-ui-avatar={selected}
      data-ui-avatar-owner={identity}
      data-ui-avatar-motion={motion}
    >
      {avatarArtwork[selected](idPrefix)}
    </svg>
  );
}
