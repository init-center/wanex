import { useLayoutEffect, useRef, type RefObject } from "react";

/** Animate the existing reader; changing a tab must not remount its content. */
export function usePaneMotion(ref: RefObject<HTMLElement | null>, page: string | undefined, { from = 16, animateInitial = true }: { readonly from?: number; readonly animateInitial?: boolean } = {}): void {
  const previous = useRef<string | undefined>(undefined);
  const initial = useRef(true);
  const animation = useRef<Animation | undefined>(undefined);
  useLayoutEffect(() => {
    const node = ref.current;
    const first = initial.current;
    initial.current = false;
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches || node?.closest('[data-motion="reduce"]') !== null || document.hidden;
    if (reduced || !page) animation.current?.cancel();
    if (previous.current === page) return;
    previous.current = page;
    animation.current?.cancel();
    if (first && !animateInitial) return;
    if (!node || !page || reduced || typeof node.animate !== "function") return;
    const style = getComputedStyle(node), time = style.getPropertyValue("--dur-slow").trim();
    const duration = Number.parseFloat(time) * (time.endsWith("ms") ? 1 : 1000);
    if (!Number.isFinite(duration) || duration <= 0) return;
    animation.current = node.animate([{ opacity: 0, transform: `translateX(${from}px)` }, { opacity: 1, transform: "none" }], {
      duration, easing: style.getPropertyValue("--spring-soft").trim(),
    });
  });
  useLayoutEffect(() => {
    const media = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    const cancel = () => { if (media?.matches || document.hidden) animation.current?.cancel(); };
    media?.addEventListener("change", cancel);
    document.addEventListener("visibilitychange", cancel);
    return () => { media?.removeEventListener("change", cancel); document.removeEventListener("visibilitychange", cancel); animation.current?.cancel(); };
  }, []);
}
