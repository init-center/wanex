import { useEffect, useRef, type ReactNode } from "react";
import { classes } from "../classes.js";
import { useAppTranslation } from "../../i18n/provider.js";

export function Reasoning({ text, active = false, visible = true }: {
  readonly text: string;
  readonly active?: boolean;
  readonly visible?: boolean;
}): ReactNode {
  const { t } = useAppTranslation("conversation");
  const viewport = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const scrollPosition = useRef(0);
  useEffect(() => {
    const node = viewport.current;
    if (visible && node !== null) node.scrollTop = following.current ? node.scrollHeight : scrollPosition.current;
  }, [text, visible]);
  if (text.length === 0 || !visible) return null;
  return <div ref={viewport} className={classes("activity-reasoning-content")} data-ui-reasoning
    aria-label={t("reasoningContent")} aria-busy={active} tabIndex={0}
    onScroll={() => { const node = viewport.current;
      if (node !== null) {
        scrollPosition.current = node.scrollTop;
        following.current = node.scrollHeight - node.scrollTop - node.clientHeight <= 4;
      }
    }}>{text}</div>;
}
