import activityStyles from "./activity.module.css";
import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import { useAppTranslation } from "../../i18n/provider.js";
import { observeConversationScrollInput, type ConversationScrollInput } from "./scroll-input.js";
import { ConversationRichText } from "./markdown.js";

export function Reasoning({ text, active = false, visible = true }: {
  readonly text: string;
  readonly active?: boolean;
  readonly visible?: boolean;
}): ReactNode {
  const { t } = useAppTranslation("conversation");
  const viewport = useRef<HTMLDivElement>(null);
  const following = useRef(active);
  const scrollPosition = useRef(0);
  const input = useRef<ConversationScrollInput | undefined>(undefined);
  const programmedTop = useRef<number | undefined>(undefined);
  const hasText = text.trim().length > 0;
  const pauseFollowing = () => {
    following.current = false;
    if (viewport.current !== null) scrollPosition.current = viewport.current.scrollTop;
  };
  useLayoutEffect(() => {
    const node = viewport.current;
    if (!visible || node === null) return;
    const cleanup = observeConversationScrollInput(node, direction => {
      input.current = direction;
      programmedTop.current = undefined;
      scrollPosition.current = node.scrollTop;
      if (direction === "up" || direction === "drag") following.current = false;
      else if (node.scrollHeight - node.clientHeight - node.scrollTop <= 4) following.current = true;
    }, reason => { if (reason === "cancel") input.current = undefined; });
    const onSelection = () => {
      const selection = node.ownerDocument.getSelection();
      if (selection === null || selection.isCollapsed) return;
      for (let index = 0; index < selection.rangeCount; index++) {
        if (selection.getRangeAt(index).intersectsNode(node)) {
          following.current = false;
          scrollPosition.current = node.scrollTop;
          break;
        }
      }
    };
    node.ownerDocument.addEventListener("selectionchange", onSelection);
    return () => { cleanup(); node.ownerDocument.removeEventListener("selectionchange", onSelection); };
  }, [visible, hasText]);
  useEffect(() => {
    const node = viewport.current;
    if (visible && node !== null) {
      node.scrollTop = following.current ? node.scrollHeight : scrollPosition.current;
      programmedTop.current = node.scrollTop;
      scrollPosition.current = node.scrollTop;
    }
  }, [text, visible]);
  if (!hasText || !visible) return null;
  return <div ref={viewport} className={activityStyles["activity-reasoning-content"]} data-ui-reasoning
    aria-label={t("reasoningContent")} aria-busy={active} tabIndex={0}
    onPointerDown={pauseFollowing} onFocus={pauseFollowing}
    onScroll={() => { const node = viewport.current;
      if (node !== null) {
        const ownWrite = programmedTop.current === node.scrollTop;
        programmedTop.current = undefined;
        if (!ownWrite) {
          if (input.current === "up" || node.scrollTop < scrollPosition.current || node.scrollHeight - node.scrollTop - node.clientHeight > 4) following.current = false;
          else if (input.current === "down" && node.scrollHeight - node.scrollTop - node.clientHeight <= 4) following.current = true;
        }
        scrollPosition.current = node.scrollTop;
      }
    }}><ConversationRichText source={text} compact /></div>;
}
