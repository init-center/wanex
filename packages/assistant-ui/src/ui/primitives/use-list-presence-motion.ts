import { useLayoutEffect, useRef, useState } from "react";

type Row<T> = { readonly record: T; readonly exiting: boolean };
type List<T> = { readonly context: unknown; readonly target: readonly T[]; readonly rows: readonly Row<T>[] };
const same = <T,>(a: readonly T[], b: readonly T[]) => a.length === b.length && a.every((row, index) => row === b[index]);

/** Only inert presentation survives a canonical removal. Callers must revoke
 * outgoing actions immediately. Filter and owner changes cut over. */
export function useListPresenceMotion<T, E extends HTMLElement = HTMLDivElement>(records: readonly T[], context: unknown, key: (record: T) => string, selector = ":scope > [data-ui-list-item]") {
  const [list, setList] = useState<List<T>>(() => ({ context, target: records, rows: records.map(record => ({ record, exiting: false })) }));
  if (context !== list.context || !same(records, list.target)) {
    const rows: Row<T>[] = records.map(record => ({ record, exiting: false }));
    const ids = new Set(records.map(record => key(record)));
    if (context === list.context) for (const [index, row] of list.rows.entries()) {
      if (!ids.has(key(row.record))) rows.splice(index, 0, { ...row, exiting: true });
    }
    setList({ context, target: records, rows });
  }
  const root = useRef<E>(null);
  const positions = useRef(new Map<string, number>());
  const animations = useRef(new Map<HTMLElement, Animation>());
  const exits = useRef(new Set<HTMLElement>());
  const previousContext = useRef(context);
  const settledRemoval = useRef(false);
  const finishExits = () => setList(current => current.rows.some(row => row.exiting) ? { ...current, rows: current.rows.filter(row => !row.exiting) } : current);
  useLayoutEffect(() => {
    const container = root.current;
    if (!container) { positions.current.clear(); return; }
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches || container.closest('[data-motion="reduce"]') !== null || document.hidden;
    const nodes = [...container.querySelectorAll<HTMLElement>(selector)];
    const next = new Map(nodes.map(node => [node.dataset.uiListItem!, node.offsetTop]));
    const styles = getComputedStyle(container);
    for (const [node, animation] of animations.current) if (!node.isConnected) { animation.cancel(); animations.current.delete(node); exits.current.delete(node); }
    const token = styles.getPropertyValue("--dur-slow").trim();
    const duration = (Number.parseFloat(token) * (token.endsWith("ms") ? 1 : 1000)) || 380;
    const gentle = styles.getPropertyValue("--spring-gentle").trim() || "ease-out";
    const soft = styles.getPropertyValue("--spring-soft").trim() || "ease-out";
    if (reduced || typeof container.animate !== "function") {
      for (const animation of animations.current.values()) animation.cancel();
      animations.current.clear(); exits.current.clear(); finishExits();
    } else for (const [index, node] of nodes.entries()) {
      const id = node.dataset.uiListItem!;
      if (node.hasAttribute("data-ui-list-exiting")) {
        if (exits.current.has(node)) continue;
        animations.current.get(node)?.cancel();
        exits.current.add(node);
        node.style.overflow = "hidden";
        const css = getComputedStyle(node);
        const animation = node.animate([
          { height: `${node.offsetHeight}px`, opacity: 1, marginTop: css.marginTop, marginBottom: css.marginBottom },
          { height: "0px", opacity: 0, marginTop: "0px", marginBottom: "0px", paddingTop: "0px", paddingBottom: "0px" },
        ], { duration: 260, easing: "cubic-bezier(.4,0,.2,1)", fill: "forwards" });
        animations.current.set(node, animation);
        void animation.finished.then(() => {
          animations.current.delete(node);
          exits.current.delete(node);
          settledRemoval.current = true;
          positions.current = new Map([...container.querySelectorAll<HTMLElement>(`${selector}:not([data-ui-list-exiting])`)].map(row => [row.dataset.uiListItem!, row.offsetTop]));
          setList(current => current.context === context ? { ...current, rows: current.rows.filter(row => key(row.record) !== id || !row.exiting) } : current);
        }, () => {});
        continue;
      }
      if (exits.current.delete(node)) { animations.current.get(node)?.cancel(); animations.current.delete(node); }
      node.style.removeProperty("overflow");
      const before = previousContext.current === context ? positions.current.get(id) : undefined;
      let animation: Animation | undefined;
      if (settledRemoval.current) continue;
      if (before === undefined) {
        animations.current.get(node)?.cancel();
        animation = node.animate([{ opacity: 0, transform: "translateY(10px)" }, { opacity: 1, transform: "none" }], {
          duration, easing: gentle, delay: positions.current.size && previousContext.current === context ? 0 : index * 34, fill: "both",
        });
      } else if (before !== next.get(id)) {
        const transform = getComputedStyle(node).transform;
        const offset = transform === "none" ? 0 : new DOMMatrixReadOnly(transform).m42;
        animations.current.get(node)?.cancel();
        animation = node.animate([{ transform: `translateY(${before + offset - next.get(id)!}px)` }, { transform: "none" }], { duration: 460, easing: soft });
      }
      if (animation) {
        animations.current.set(node, animation);
        void animation.finished.then(() => { if (animations.current.get(node) === animation) { animation.cancel(); animations.current.delete(node); } }, () => {});
      }
    }
    positions.current = next; previousContext.current = context; settledRemoval.current = false;
  }, [list]);
  useLayoutEffect(() => {
    const media = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    const stop = () => { for (const animation of animations.current.values()) animation.cancel(); animations.current.clear(); exits.current.clear(); finishExits(); };
    const visibility = () => { if (document.hidden) stop(); };
    const reduce = () => { if (media?.matches) stop(); };
    const shell = root.current?.closest("[data-motion]");
    const observer = typeof MutationObserver === "undefined" ? undefined : new MutationObserver(() => { if (shell?.getAttribute("data-motion") === "reduce") stop(); });
    if (shell) observer?.observe(shell, { attributes: true, attributeFilter: ["data-motion"] });
    document.addEventListener("visibilitychange", visibility); media?.addEventListener("change", reduce);
    return () => { observer?.disconnect(); document.removeEventListener("visibilitychange", visibility); media?.removeEventListener("change", reduce); for (const animation of animations.current.values()) animation.cancel(); animations.current.clear(); exits.current.clear(); };
  }, [list.rows.length > 0]);
  return { rows: list.rows, root };
}
