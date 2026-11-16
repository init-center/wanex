import { useLayoutEffect, useRef, type RefObject } from "react";

/** Settings transitions keep the mounted controls and their current drafts. */
export function useSectionMotion(ref: RefObject<HTMLDivElement | null>, section: string): void {
  const previous = useRef<string | undefined>(undefined);
  const animation = useRef<Animation | undefined>(undefined);
  useLayoutEffect(() => {
    const node = ref.current;
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ||
      node?.closest('[data-motion="reduce"]') !== null || document.hidden;
    if (reduced) animation.current?.cancel();
    if (previous.current === section) return;
    previous.current = section;
    animation.current?.cancel();
    if (!node) return;
    if (node.parentElement) node.parentElement.scrollTop = 0;
    if (reduced || typeof node.animate !== "function") return;
    const style = getComputedStyle(node), time = style.getPropertyValue("--dur-settings-page").trim();
    const duration = Number.parseFloat(time) * (time.endsWith("ms") ? 1 : 1000);
    if (!Number.isFinite(duration) || duration <= 0) return;
    animation.current = node.animate([{ opacity: 0, transform: "translateY(8px)" }, { opacity: 1, transform: "none" }], {
      duration, easing: style.getPropertyValue("--ease-out").trim(),
    });
  });
  useLayoutEffect(() => {
    const media = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    const cancel = () => { if (media?.matches || document.hidden) animation.current?.cancel(); };
    media?.addEventListener("change", cancel);
    document.addEventListener("visibilitychange", cancel);
    return () => {
      media?.removeEventListener("change", cancel);
      document.removeEventListener("visibilitychange", cancel);
      animation.current?.cancel();
    };
  }, []);
}
