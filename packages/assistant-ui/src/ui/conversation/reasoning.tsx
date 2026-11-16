import { useReasoningVisibility } from "../shared/renderer-preferences.js";
import shared from "../shared/styles.module.css";
import activityStyles from "./activity.module.css";
import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useAppTranslation } from "../../i18n/provider.js";
import { ConversationRichText } from "./markdown.js";

/** A preview in the timeline, never a second vertical scroll owner. */
export function Reasoning({ text, active = false, visible = true }: {
  readonly text: string;
  readonly active?: boolean;
  readonly visible?: boolean;
}): ReactNode {
  const { t } = useAppTranslation("conversation");
  const [expanded, setExpanded] = useState(false);
  const [overflows, setOverflows] = useState(false);
  const [previewHeight, setPreviewHeight] = useState(63);
  const content = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const id = useId();
  const enabled = useReasoningVisibility();
  const open = active || expanded;
  useLayoutEffect(() => {
    const node = content.current;
    if (!node) return;
    const measure = () => {
      const lineHeight = Number.parseFloat(getComputedStyle(node).lineHeight);
      if (typeof node.ownerDocument.createRange().getClientRects !== "function") {
        setOverflows(node.scrollHeight > lineHeight * 3 + 1); return;
      }
      const top = node.getBoundingClientRect().top;
      const lines: { top: number; bottom: number }[] = [];
      const walker = node.ownerDocument.createTreeWalker(node, NodeFilter.SHOW_TEXT);
      let textNode: Node | null;
      while (lines.length < 4 && (textNode = walker.nextNode())) {
        if (!textNode.textContent?.trim() || textNode.parentElement?.closest('button, [aria-hidden="true"]')) continue;
        const range = node.ownerDocument.createRange(); range.selectNodeContents(textNode);
        for (const rect of range.getClientRects()) {
          if (!rect.height) continue;
          const line = lines.find(line => Math.abs(line.top - rect.top) < 2);
          if (line) line.bottom = Math.max(line.bottom, rect.bottom);
          else lines.push({ top: rect.top, bottom: rect.bottom });
          if (lines.length >= 4) break;
        }
      }
      const height = lines.length > 3 ? Math.ceil(lines[2]!.bottom - top + 2) : Math.max(node.scrollHeight, lineHeight * 3);
      const overflow = node.scrollHeight > height + 1;
      // Ancestor scroll anchoring runs in the same layout phase. Publish measured
      // geometry now; the state update mirrors it without a second size change.
      if (!open && node.parentElement) node.parentElement.style.maxHeight = `${height}px`;
      if (toggle.current) toggle.current.hidden = !(overflow || expanded);
      setPreviewHeight(height);
      setOverflows(overflow);
    };
    measure();
    const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(measure);
    observer?.observe(node);
    return () => observer?.disconnect();
  }, [text, active, enabled, visible, open, expanded]);
  if (!enabled || !text.trim() || !visible) return null;
  return <div className={activityStyles["reasoning"]}>
    {!open ? <span className={shared["sr-only"]}>{text.slice(0, 240)}</span> : null}
    <div id={id} className={activityStyles["activity-reasoning-content"]} data-ui-reasoning
      data-ui-reasoning-expanded={open} aria-label={t("reasoningContent")} aria-busy={active}
      style={open ? undefined : { maxHeight: previewHeight }}
      onFocusCapture={() => { if (active) setExpanded(true); }}
      onPointerDownCapture={() => { if (active) setExpanded(true); }}
      {...(open ? { tabIndex: 0 } : { inert: true })}>
      <div ref={content}><ConversationRichText source={text} compact streaming={active} caret={false} /></div>
    </div>
    {!active ? <button ref={toggle} hidden={!overflows && !expanded} type="button" className={activityStyles["reasoning-expand"]} aria-controls={id} aria-expanded={expanded}
      onClick={() => setExpanded(current => !current)}>{t(expanded ? "collapseReasoning" : "expandReasoning")}</button> : null}
  </div>;
}
