import { useEffect, useRef, useState, type RefObject } from "react";
import { flushSync } from "react-dom";

/** Interaction owns retention; virtualization must not destroy an active reader. */
export function useTimelineReader(items: readonly { readonly key: string }[], viewportRef: RefObject<HTMLDivElement | null>) {
  const [pins, setPins] = useState<ReadonlySet<string>>(new Set());
  const [findAll, setFindAll] = useState(false);
  const [selectionAll, setSelectionAll] = useState(false);
  const itemsRef = useRef(items); itemsRef.current = items;
  useEffect(() => {
    const viewport = viewportRef.current;
    if (viewport === null) return;
    const rowKey = (node: Node | null) => (node instanceof Element ? node : node?.parentElement)?.closest<HTMLElement>("[data-ui-timeline-item]")?.dataset.uiTimelineItem;
    const pin = (keys: readonly (string | undefined)[]) => setPins(previous => {
      const added = keys.filter((key): key is string => key !== undefined && !previous.has(key));
      return added.length === 0 ? previous : new Set([...previous, ...added]);
    });
    const focus = (event: FocusEvent) => pin([rowKey(event.target as Node)]);
    const click = (event: MouseEvent) => {
      if ((event.target as Element)?.closest("[data-ui-process-summary] button, [data-ui-tool-group-toggle], [data-ui-disclosure-trigger], [data-ui-edit-question]")) pin([rowKey(event.target as Node)]);
    };
    const selection = () => {
      const selected = viewport.ownerDocument.getSelection();
      if (!selected || selected.isCollapsed) { setSelectionAll(false); return; }
      if (viewport.contains(selected.anchorNode) || viewport.contains(selected.focusNode)) {
        const touched = [...viewport.querySelectorAll<HTMLElement>("[data-ui-timeline-item]")].filter(node => {
          for (let index = 0; index < selected.rangeCount; index++) if (selected.getRangeAt(index).intersectsNode(node)) return true;
          return false;
        });
        const keys = itemsRef.current.map(item => item.key);
        const a = keys.indexOf(rowKey(selected.anchorNode) ?? ""), b = keys.indexOf(rowKey(selected.focusNode) ?? "");
        // Preserve the entire selected interval, including rows not currently
        // mounted between the endpoints, so copying cannot silently omit text.
        pin([...touched.map(node => node.dataset.uiTimelineItem), ...(a < 0 || b < 0 ? [] : keys.slice(Math.min(a, b), Math.max(a, b) + 1))]);
      }
    };
    const keys = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (event.key === "Escape") { setFindAll(false); setSelectionAll(false); return; }
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return;
      const target = event.target as Element;
      if (target?.closest("input, textarea, [contenteditable=true]")) return;
      if (event.key.toLowerCase() === "f") flushSync(() => setFindAll(true));
      if (event.key.toLowerCase() === "a" && viewport.contains(target)) flushSync(() => setSelectionAll(true));
    };
    viewport.addEventListener("focusin", focus);
    viewport.addEventListener("click", click, true);
    viewport.ownerDocument.addEventListener("selectionchange", selection);
    viewport.ownerDocument.addEventListener("keydown", keys, true);
    return () => {
      viewport.removeEventListener("focusin", focus);
      viewport.removeEventListener("click", click, true);
      viewport.ownerDocument.removeEventListener("selectionchange", selection);
      viewport.ownerDocument.removeEventListener("keydown", keys, true);
    };
  }, [viewportRef]);

  return { pins, revealAll: findAll || selectionAll };
}
