import { useLayoutEffect, useRef } from "react";

/** Only the user's edit/cancel transition owns this motion. Snapshot refreshes,
 * typing and mounting a stale editor never manufacture another expansion. */
export function useQuestionBubbleMotion(editing: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  const previous = useRef<{ node: HTMLElement; editing: boolean; width: number; height: number } | undefined>(undefined);
  const animation = useRef<Animation | undefined>(undefined);
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) { previous.current = undefined; return; }
    const old = previous.current;
    if (old?.node === node && old.editing === editing) {
      if (!animation.current) {
        const rect = node.getBoundingClientRect();
        previous.current = { node, editing, width: rect.width, height: rect.height };
      }
      return;
    }
    const from = animation.current ? node.getBoundingClientRect() : old;
    animation.current?.cancel(); animation.current = undefined;
    const to = node.getBoundingClientRect();
    previous.current = { node, editing, width: to.width, height: to.height };
    const reduce = document.hidden || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches || node.closest('[data-motion="reduce"]');
    if (reduce || !from || old?.node !== node || typeof node.animate !== "function") return;
    const current = node.animate([
      { width: `${from.width}px`, height: `${from.height}px`, maxWidth: "none" },
      { width: `${to.width}px`, height: `${to.height}px`, maxWidth: "none" },
    ], { duration: editing ? 420 : 360, easing: editing ? getComputedStyle(node).getPropertyValue("--spring-gentle").trim() : "cubic-bezier(.2,.8,.2,1)" });
    animation.current = current;
    void current.finished.then(() => {
      if (animation.current === current) {
        current.cancel(); animation.current = undefined;
        const rect = node.getBoundingClientRect();
        previous.current = { node, editing, width: rect.width, height: rect.height };
      }
    }, () => {});
  });
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    const stop = () => { animation.current?.cancel(); animation.current = undefined; };
    const media = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    const visibility = () => { if (document.hidden || media?.matches) stop(); };
    const resize = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(() => {
      if (!node || animation.current || previous.current?.node !== node) return;
      const rect = node.getBoundingClientRect();
      previous.current = { ...previous.current, width: rect.width, height: rect.height };
    });
    if (node) resize?.observe(node);
    const shell = node?.closest("[data-motion]");
    const observer = new MutationObserver(() => { if (shell?.getAttribute("data-motion") === "reduce") stop(); });
    if (shell) observer.observe(shell, { attributes: true, attributeFilter: ["data-motion"] });
    media?.addEventListener("change", visibility); document.addEventListener("visibilitychange", visibility);
    return () => { resize?.disconnect(); observer.disconnect(); media?.removeEventListener("change", visibility); document.removeEventListener("visibilitychange", visibility); stop(); };
  }, []);
  return ref;
}
