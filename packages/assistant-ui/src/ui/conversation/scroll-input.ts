export type ConversationScrollInput = "up" | "down" | "drag";

export function observeConversationScrollInput(
  viewport: HTMLDivElement,
  onInput: (input: ConversationScrollInput) => void,
  onInputEnd: (reason: "scrollend" | "cancel") => void,
): () => void {
  const container = viewport.parentElement ?? viewport;
  const window = viewport.ownerDocument.defaultView;
  let fingerY: number | undefined;
  let pointerId: number | undefined;
  const options = { capture: true, passive: true };
  const wheel = (event: WheelEvent) => {
    if (event.ctrlKey || event.metaKey) return;
    const direction = event.deltaY < 0 ? "up" : event.deltaY > 0 ? "down" : undefined;
    const horizontal = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : 0;
    if (direction !== undefined && reachesViewport(viewport, event.target, direction, horizontal)) onInput(direction);
  };
  const keydown = (event: KeyboardEvent) => {
    if (event.defaultPrevented || event.altKey) return;
    const target = event.target instanceof Element ? event.target : null;
    if (target?.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="slider"], [role="spinbutton"], [role="combobox"], [role="listbox"]')) return;
    if (event.key === " " && target?.closest('button, a, summary, [role="button"]')) return;
    if (event.key === " " && (event.ctrlKey || event.metaKey)) return;
    const direction = ["ArrowUp", "PageUp", "Home"].includes(event.key) || (event.key === " " && event.shiftKey)
      ? "up" : ["ArrowDown", "PageDown", "End", " "].includes(event.key) ? "down" : undefined;
    if (direction !== undefined && reachesViewport(viewport, event.target, direction)) onInput(direction);
  };
  const touchstart = (event: TouchEvent) => {
    fingerY = event.touches.length === 1 ? event.touches[0]?.clientY : undefined;
  };
  const touchmove = (event: TouchEvent) => {
    const y = event.touches.length === 1 ? event.touches[0]?.clientY : undefined;
    if (y !== undefined && fingerY !== undefined && y !== fingerY) {
      const direction = y > fingerY ? "up" : "down";
      if (reachesViewport(viewport, event.target, direction)) onInput(direction);
    }
    fingerY = y;
  };
  const touchend = () => { fingerY = undefined; };
  const touchcancel = () => { touchend(); onInputEnd("cancel"); };
  const pointerdown = (event: PointerEvent) => {
    if (event.button !== 0 || viewport.scrollHeight <= viewport.clientHeight) return;
    const target = event.target instanceof Element ? event.target : null;
    const scrollbar = target?.closest("[data-ui-scrollbar]");
    const rect = viewport.getBoundingClientRect();
    const nativeGutter = event.target === viewport && (
      event.clientX >= rect.left + viewport.clientLeft + viewport.clientWidth || event.clientX < rect.left + viewport.clientLeft
    );
    if (scrollbar?.parentElement !== container && !nativeGutter) return;
    pointerId = event.pointerId;
    onInput("drag");
  };
  const pointermove = (event: PointerEvent) => {
    if (pointerId === event.pointerId) onInput("drag");
  };
  const pointerend = (event: PointerEvent) => {
    if (pointerId === event.pointerId) pointerId = undefined;
  };
  const pointercancel = (event: PointerEvent) => {
    if (pointerId === event.pointerId) { pointerend(event); onInputEnd("cancel"); }
  };
  const scrollend = (event: Event) => { if (event.target === viewport) onInputEnd("scrollend"); };
  viewport.addEventListener("wheel", wheel, options);
  viewport.addEventListener("keydown", keydown, options);
  viewport.addEventListener("touchstart", touchstart, options);
  viewport.addEventListener("touchmove", touchmove, options);
  viewport.addEventListener("touchend", touchend, options);
  viewport.addEventListener("touchcancel", touchcancel, options);
  viewport.addEventListener("scrollend", scrollend, options);
  container.addEventListener("pointerdown", pointerdown, options);
  window?.addEventListener("pointermove", pointermove, options);
  window?.addEventListener("pointerup", pointerend, options);
  window?.addEventListener("pointercancel", pointercancel, options);
  return () => {
    viewport.removeEventListener("wheel", wheel, options);
    viewport.removeEventListener("keydown", keydown, options);
    viewport.removeEventListener("touchstart", touchstart, options);
    viewport.removeEventListener("touchmove", touchmove, options);
    viewport.removeEventListener("touchend", touchend, options);
    viewport.removeEventListener("touchcancel", touchcancel, options);
    viewport.removeEventListener("scrollend", scrollend, options);
    container.removeEventListener("pointerdown", pointerdown, options);
    window?.removeEventListener("pointermove", pointermove, options);
    window?.removeEventListener("pointerup", pointerend, options);
    window?.removeEventListener("pointercancel", pointercancel, options);
    fingerY = undefined; pointerId = undefined;
  };
}

function reachesViewport(viewport: HTMLElement, target: EventTarget | null, direction: "up" | "down", horizontal = 0): boolean {
  if (viewport.scrollHeight <= viewport.clientHeight) return false;
  let node = target instanceof Element ? target : null;
  while (node !== null && node !== viewport) {
    if (node instanceof HTMLElement) {
      const style = getComputedStyle(node);
      const horizontalRange = node.scrollWidth - node.clientWidth;
      if (horizontal !== 0 && horizontalRange > 0 && /(auto|scroll|overlay)/.test(style.overflowX)) {
        // RTL offsets are negative; normalize to a physical left-to-right range.
        const left = Math.max(0, Math.min(horizontalRange, style.direction === "rtl" ? horizontalRange + node.scrollLeft : node.scrollLeft));
        if (horizontal < 0 ? left > 0 : left < horizontalRange) return false;
      }
      if (/(auto|scroll|overlay)/.test(style.overflowY)) {
        const remaining = node.scrollHeight - node.clientHeight;
        if (remaining > 0 && (direction === "up" ? node.scrollTop > 0 : node.scrollTop < remaining)) return false;
        if (style.overscrollBehaviorY === "contain" || style.overscrollBehaviorY === "none") return false;
      }
    }
    node = node.parentElement;
  }
  return node === viewport;
}
