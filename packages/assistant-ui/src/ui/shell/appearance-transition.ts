import { useEffect, useRef } from "react";
import { flushSync } from "react-dom";

export function useAppearanceTransition() {
  const active = useRef<ViewTransition | undefined>(undefined);
  useEffect(() => () => active.current?.skipTransition(), []);
  return async (apply: () => void, origin: DOMRect | undefined, dark: boolean) => {
    const root = document.documentElement;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (!document.startViewTransition || reduced.matches || document.visibilityState === "hidden" ||
      document.querySelector('[data-ui-assistant-shell][data-motion="reduce"]')) { apply(); return; }
    active.current?.skipTransition();
    const x = origin ? origin.x + origin.width / 2 : innerWidth / 2;
    const y = origin ? origin.y + origin.height / 2 : innerHeight / 2;
    root.style.setProperty("--lunar-theme-x", `${x}px`);
    root.style.setProperty("--lunar-theme-y", `${y}px`);
    root.style.setProperty("--lunar-theme-radius", `${Math.ceil(Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y)))}px`);
    root.dataset.lunarThemeTransition = dark ? "close" : "reveal";
    let applied = false;
    const once = () => { if (!applied) { applied = true; flushSync(apply); } };
    let transition: ViewTransition;
    try { transition = document.startViewTransition(once); }
    catch {
      delete root.dataset.lunarThemeTransition;
      for (const name of ["x", "y", "radius"]) root.style.removeProperty(`--lunar-theme-${name}`);
      once();
      return;
    }
    active.current = transition;
    const interrupt = () => { if (reduced.matches || document.visibilityState === "hidden") transition.skipTransition(); };
    document.addEventListener("visibilitychange", interrupt);
    reduced.addEventListener("change", interrupt);
    void transition.finished.catch(() => {}).finally(() => {
      document.removeEventListener("visibilitychange", interrupt);
      reduced.removeEventListener("change", interrupt);
      if (active.current !== transition) return;
      active.current = undefined;
      delete root.dataset.lunarThemeTransition;
      for (const name of ["x", "y", "radius"]) root.style.removeProperty(`--lunar-theme-${name}`);
    });
    // Persist first. Wait only for the DOM commit, never for the animation to finish.
    try { await transition.updateCallbackDone; } catch { once(); }
  };
}
