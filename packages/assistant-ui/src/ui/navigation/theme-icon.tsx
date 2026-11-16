import { animate, motionValue } from "motion";
import { useId, useLayoutEffect, useRef, useState } from "react";

const geometrySpring = { type: "spring", stiffness: 160, damping: 30, mass: 1 } as const;
const raySpring = { type: "spring", stiffness: 210, damping: 20, mass: 1 } as const;

/** One continuous sun/crescent, driven only by the accepted appearance state. */
export function ThemeIcon({ theme, motion, inactive = false }: {
  readonly theme: string;
  readonly motion?: string | undefined;
  readonly inactive?: boolean;
}) {
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const dotsMask = `theme-dots-${id}`, cutoutMask = `theme-cutout-${id}`, crescentMask = `theme-crescent-${id}`;
  const node = useRef<SVGSVGElement>(null);
  const [initialDark] = useState(() => theme === "dark" || theme === "system" && window.matchMedia?.("(prefers-color-scheme: dark)").matches === true);
  const [progress] = useState(() => motionValue(initialDark ? 1 : 0));
  const [rayValues] = useState(() => Array.from({ length: 8 }, () => motionValue(initialDark ? 0 : 1)));
  const initialized = useRef(false);

  useLayoutEffect(() => {
    const svg = node.current;
    if (!svg) return;
    const color = window.matchMedia?.("(prefers-color-scheme: dark)");
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    const shell = svg.closest("[data-motion]");
    const shape = svg.querySelector("[data-theme-shape]")!;
    const body = svg.querySelector("[data-theme-body]")!;
    const cutouts = svg.querySelectorAll("[data-theme-cutout]");
    const clip = svg.querySelector("[data-theme-crescent]")!;
    const rays = [...svg.querySelectorAll<SVGCircleElement>("[data-theme-ray]")];
    let animations: { stop(): void }[] = [];
    const stop = () => { for (const animation of animations) animation.stop(); animations = []; };
    const draw = (value: number) => {
      shape.setAttribute("transform", `rotate(${90 - 50 * value} 12 12)`);
      body.setAttribute("r", String(6 + 3.5 * value));
      clip.setAttribute("r", String(7 + 3.5 * value));
      for (const circle of cutouts) circle.setAttribute("cy", String(-4 + 8 * value));
    };
    const unsubscribe = progress.on("change", draw);
    const unsubscribeRays = rays.map((ray, index) => rayValues[index]!.on("change", value => { ray.style.transform = `scale(${value})`; }));
    const update = () => {
      const dark = theme === "dark" || theme === "system" && color?.matches === true;
      const immediate = !initialized.current || inactive || document.hidden || reduce?.matches || motion === "reduce" || shell?.getAttribute("data-motion") === "reduce";
      stop();
      svg.setAttribute("data-theme-state", dark ? "dark" : "light");
      if (immediate) { progress.jump(dark ? 1 : 0); draw(dark ? 1 : 0); }
      else animations.push(animate(progress, dark ? 1 : 0, geometrySpring));
      rays.forEach((ray, index) => {
        // Going dark hides the dots immediately; returning light releases them
        // from behind the sun disc, with the reference's softer trailing spring.
        const value = rayValues[index]!;
        if (immediate || dark) {
          value.jump(dark ? 0 : 1);
          ray.style.transform = `scale(${value.get()})`;
        } else animations.push(animate(value, 1, { ...raySpring, delay: index * .012 }));
      });
      initialized.current = true;
    };
    update();
    color?.addEventListener("change", update);
    reduce?.addEventListener("change", update);
    document.addEventListener("visibilitychange", update);
    const observer = new MutationObserver(update);
    if (shell) observer.observe(shell, { attributes: true, attributeFilter: ["data-motion"] });
    return () => {
      observer.disconnect(); stop(); unsubscribe(); for (const unsubscribeRay of unsubscribeRays) unsubscribeRay();
      color?.removeEventListener("change", update);
      reduce?.removeEventListener("change", update);
      document.removeEventListener("visibilitychange", update);
    };
  }, [theme, motion, inactive, progress, rayValues]);

  return <svg ref={node} data-ui-theme-icon aria-hidden="true" width="16" height="16" viewBox="0 0 24 24">
    <g data-theme-shape transform={`rotate(${initialDark ? 40 : 90} 12 12)`}>
      <defs>
        <mask id={dotsMask}><rect x="-10" y="-10" width="44" height="44" fill="white" /><circle cx="12" cy="12" r="6" fill="black" /></mask>
        <mask id={cutoutMask}><rect width="24" height="24" fill="white" /><circle data-theme-cutout cx="12" cy={initialDark ? 4 : -4} r="8" fill="black" /></mask>
        <mask id={crescentMask}><rect width="24" height="24" fill="black" /><circle data-theme-crescent cx="12" cy="12" r={initialDark ? 10.5 : 7} fill="white" /></mask>
      </defs>
      <g mask={`url(#${dotsMask})`}>
        {Array.from({ length: 8 }, (_, index) => <circle key={index} data-theme-ray cx={12 + 10 * Math.cos(index * Math.PI / 4)} cy={12 + 10 * Math.sin(index * Math.PI / 4)} r="1.5" fill="currentColor" />)}
      </g>
      <g mask={`url(#${cutoutMask})`}><circle data-theme-body cx="12" cy="12" r={initialDark ? 9.5 : 6} stroke="currentColor" strokeWidth="2" fill="none" /></g>
      <g mask={`url(#${crescentMask})`}><circle data-theme-cutout cx="12" cy={initialDark ? 4 : -4} r="8" stroke="currentColor" strokeWidth="2" fill="none" /></g>
    </g>
  </svg>;
}
