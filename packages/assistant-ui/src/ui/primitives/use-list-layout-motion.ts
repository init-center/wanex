import { useLayoutEffect, useRef, useState } from "react";

/** Animate the current list only. Removed records and their actions never survive
 * a canonical change merely to finish a visual transition. */
export function useListLayoutMotion(scope: string) {
  const [node, setNode] = useState<HTMLElement | null>(null);
  const previous = useRef<{ node: HTMLElement | null; scope: string; positions: Map<HTMLElement, number> }>({ node: null, scope, positions: new Map() });
  const animations = useRef(new Map<HTMLElement, Animation>());
  useLayoutEffect(() => {
    const positions = new Map([...node?.querySelectorAll<HTMLElement>(":scope > [data-ui-list-item]") ?? []].map(row => [row, row.offsetTop]));
    const old = previous.current;
    previous.current = { node, scope, positions };
    const reduced = document.hidden || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches || node?.closest('[data-motion="reduce"]');
    for (const [row, animation] of animations.current) if (reduced || !positions.has(row) || old.node !== node || old.scope !== scope) { animation.cancel(); animations.current.delete(row); }
    if (!node || reduced || typeof node.animate !== "function") return;
    const style = getComputedStyle(node);
    const time = (name: string) => { const value = style.getPropertyValue(name).trim(); return Number.parseFloat(value) * (value.endsWith("ms") ? 1 : 1000); };
    const enterDuration = time("--dur-slow"), moveDuration = time("--dur-layout"), stagger = time("--stagger-entry");
    if (![enterDuration, moveDuration, stagger].every(Number.isFinite)) return;
    for (const [index, [row, top]] of [...positions].entries()) {
      const from = old.node === node && old.scope === scope ? old.positions.get(row) : undefined;
      let animation: Animation | undefined;
      if (from === undefined) {
        animation = row.animate([{ opacity: 0, transform: "translateY(10px)" }, { opacity: 1, transform: "none" }], {
          duration: enterDuration, delay: old.positions.size ? 0 : index * stagger, easing: style.getPropertyValue("--spring-gentle").trim(), fill: "both",
        });
      } else if (from !== top) {
        const transform = getComputedStyle(row).transform;
        const offset = transform === "none" ? 0 : new DOMMatrixReadOnly(transform).m42;
        animations.current.get(row)?.cancel();
        animation = row.animate([{ transform: `translateY(${from + offset - top}px)` }, { transform: "none" }], {
          duration: moveDuration, easing: style.getPropertyValue("--spring-soft").trim(),
        });
      }
      if (animation) {
        animations.current.set(row, animation);
        void animation.finished.then(() => { if (animations.current.get(row) === animation) { animation.cancel(); animations.current.delete(row); } }, () => {});
      }
    }
  });
  useLayoutEffect(() => {
    const stop = () => { for (const animation of animations.current.values()) animation.cancel(); animations.current.clear(); };
    const media = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    const visibility = () => { if (document.hidden || media?.matches) stop(); };
    const shell = node?.closest("[data-motion]");
    const observer = new MutationObserver(() => { if (shell?.getAttribute("data-motion") === "reduce") stop(); });
    if (shell) observer.observe(shell, { attributes: true, attributeFilter: ["data-motion"] });
    document.addEventListener("visibilitychange", visibility); media?.addEventListener("change", visibility);
    return () => { observer.disconnect(); document.removeEventListener("visibilitychange", visibility); media?.removeEventListener("change", visibility); stop(); };
  }, [node]);
  return setNode;
}
