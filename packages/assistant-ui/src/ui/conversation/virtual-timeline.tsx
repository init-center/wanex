import { defaultRangeExtractor, useVirtualizer } from "@tanstack/react-virtual";
import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import styles from "./styles.module.css";
import { useTimelineReader } from "./use-timeline-reader.js";

export interface TimelineItem {
  readonly key: string;
  readonly rowIds: readonly string[];
  readonly content: ReactNode;
}
export interface TimelineNavigation {
  ownsPrepend(): boolean;
  top(rowId: string): number | undefined;
  reveal(rowId: string, onReady: (element: HTMLElement) => void): void;
}

const VIRTUAL_THRESHOLD = 24;

/** History owns a measured window; a growing final response stays in normal flow.
 * Reader-interacted rows stay mounted, preserving disclosure, focus and selection.
 */
export const VirtualTimeline = forwardRef<TimelineNavigation, {
  readonly items: readonly TimelineItem[];
  readonly viewportRef: RefObject<HTMLDivElement | null>;
  readonly liveTail: boolean;
  readonly isFollowing: () => boolean;
}>(function VirtualTimeline({ items, viewportRef, liveTail, isFollowing }, ref) {
  const container = useRef<HTMLDivElement>(null);
  // Base UI publishes its forwarded viewport ref during its own layout phase,
  // after this child's layout effects. Admit it after the complete commit.
  const [scrollElement, setScrollElement] = useState<HTMLDivElement | null>(null);
  useEffect(() => { setScrollElement(viewportRef.current); }, [viewportRef]);
  const [margin, setMargin] = useState(0);
  const { pins, revealAll } = useTimelineReader(items, viewportRef);
  const count = items.length - (liveTail ? 1 : 0);
  const canVirtualize = count > VIRTUAL_THRESHOLD;
  const enabled = canVirtualize && !revealAll;
  const rowIndexes = useMemo(() => new Map(items.flatMap((item, index) => item.rowIds.map(id => [id, index] as const))), [items]);
  const pinnedIndexes = items.flatMap((item, index) => pins.has(item.key) && index < count ? [index] : []);
  const virtualizer = useVirtualizer<HTMLDivElement, HTMLDivElement>({
    count,
    enabled: canVirtualize && scrollElement !== null,
    getScrollElement: () => scrollElement,
    getItemKey: index => items[index]!.key,
    estimateSize: index => items[index]?.rowIds.length === 1 ? 140 : 360,
    initialOffset: () => viewportRef.current?.scrollTop ?? 0,
    overscan: 4,
    anchorTo: enabled && !isFollowing() ? "end" : "start",
    followOnAppend: false,
    scrollMargin: margin,
    rangeExtractor: range => [...new Set([...defaultRangeExtractor(range), ...pinnedIndexes])].sort((a, b) => a - b),
  });
  // The existing conversation scroll owner alone decides whether to follow output.
  virtualizer.shouldAdjustScrollPositionOnItemSizeChange = (item, _delta, instance) => enabled && !isFollowing() && item.start < (instance.scrollOffset ?? 0);

  useLayoutEffect(() => {
    const node = container.current, viewport = viewportRef.current;
    if (node === null || viewport === null) return;
    const offset = node.getBoundingClientRect().top - viewport.getBoundingClientRect().top + viewport.scrollTop;
    setMargin(previous => Math.abs(previous - offset) < 0.5 ? previous : offset);
  }, [count, enabled, viewportRef, scrollElement]);

  const revealFrame = useRef<number | undefined>(undefined);
  useEffect(() => () => { if (revealFrame.current !== undefined) cancelAnimationFrame(revealFrame.current); }, []);
  useImperativeHandle(ref, () => ({
    ownsPrepend: () => enabled && scrollElement !== null,
    top(rowId) {
      const index = rowIndexes.get(rowId), viewport = viewportRef.current;
      if (index === undefined || viewport === null || !enabled || index >= count) return undefined;
      const measurement = virtualizer.measurementsCache[index];
      return measurement === undefined ? undefined : viewport.getBoundingClientRect().top + measurement.start - viewport.scrollTop;
    },
    reveal(rowId, onReady) {
      const index = rowIndexes.get(rowId);
      if (index === undefined) return;
      if (enabled && index < count) virtualizer.scrollToIndex(index, { align: "start" });
      if (revealFrame.current !== undefined) cancelAnimationFrame(revealFrame.current);
      let frames = 0;
      const finish = () => {
        const node = [...(viewportRef.current?.querySelectorAll<HTMLElement>("[data-ui-conversation-row]") ?? [])].find(node => node.dataset.uiConversationRow === rowId);
        if (node !== undefined) { revealFrame.current = undefined; onReady(node); }
        else if (++frames < 8) revealFrame.current = requestAnimationFrame(finish);
      };
      revealFrame.current = requestAnimationFrame(finish);
    },
  }), [count, enabled, rowIndexes, viewportRef, virtualizer, scrollElement]);

  const measured = new Map(virtualizer.getVirtualItems().map(item => [item.index, item]));
  const indexes = enabled ? [...measured.keys()] : Array.from({ length: count }, (_, index) => index);
  if (liveTail && items.length > 0) indexes.push(items.length - 1);
  return <div ref={container} className={styles["timeline-items"]} data-ui-virtual-timeline={enabled ? "true" : "false"}>
    <div className={styles["virtual-history"]} style={{ height: enabled ? virtualizer.getTotalSize() : 0 }} aria-hidden="true" />
    {indexes.map(index => {
      const item = items[index]!, measurement = enabled && index < count ? measured.get(index) : undefined;
      return <div key={item.key} ref={measurement ? virtualizer.measureElement : undefined} data-index={index}
        aria-live={index < count ? "off" : undefined} data-ui-timeline-item={item.key} data-ui-live-tail={index === count && liveTail ? "true" : undefined}
        className={measurement ? styles["virtual-item"] : styles["timeline-item"]}
        style={measurement ? { transform: `translateY(${measurement.start - margin}px)` } : undefined}>{item.content}</div>;
    })}
  </div>;
});
