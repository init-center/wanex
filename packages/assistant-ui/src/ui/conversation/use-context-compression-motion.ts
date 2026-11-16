import { useLayoutEffect, useRef } from "react";

/** Only a newly confirmed compression can squeeze an already mounted reader. */
export function useContextCompressionMotion(tokens: number, operationId: string | undefined, succeeded: boolean, working: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  const previous = useRef(tokens);
  const baseline = useRef(tokens);
  const armed = useRef(false);
  const wasWorking = useRef(false);
  const consumed = useRef(succeeded ? operationId : undefined);
  useLayoutEffect(() => {
    if (working && !wasWorking.current) {
      baseline.current = previous.current;
      armed.current = true;
      consumed.current = undefined;
    }
    wasWorking.current = working;
    if (!working && !succeeded) armed.current = false;
    previous.current = tokens;
    if (!armed.current || !succeeded || !operationId || consumed.current === operationId || tokens >= baseline.current) return;
    consumed.current = operationId;
    const node = ref.current;
    if (!node || typeof node.animate !== "function") return;
    const document = node.ownerDocument, view = document.defaultView;
    const owner = node.closest('[data-ui-assistant-shell]');
    const media = view?.matchMedia("(prefers-reduced-motion: reduce)");
    const reduced = () => document.hidden || media?.matches || owner?.getAttribute("data-motion") === "reduce";
    if (!view || reduced()) return;
    const style = view.getComputedStyle(node), time = style.getPropertyValue("--dur-context-squeeze").trim();
    const duration = Number.parseFloat(time) * (time.endsWith("ms") ? 1 : 1000);
    const easing = style.getPropertyValue("--spring-gentle").trim();
    if (!Number.isFinite(duration) || duration <= 0 || !easing) return;
    const animation = node.animate([{ scale: "1", easing }, { scale: "1 1.6", offset: .3, easing }, { scale: "1" }], { duration });
    const cancel = () => { if (reduced()) animation.cancel(); };
    const observer = new MutationObserver(cancel);
    if (owner) observer.observe(owner, { attributes: true, attributeFilter: ["data-motion"] });
    document.addEventListener("visibilitychange", cancel);
    media?.addEventListener("change", cancel);
    const release = () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", cancel);
      media?.removeEventListener("change", cancel);
    };
    void animation.finished.then(release, release);
    return () => { release(); animation.cancel(); };
  }, [tokens, operationId, succeeded, working]);
  return ref;
}
