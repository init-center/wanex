// @vitest-environment happy-dom
import { act, useRef, type CSSProperties } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";
import { useSectionMotion } from "../src/ui/settings/use-section-motion.js";

it("keeps settings controls and scroll stable on snapshots and cancels owned section motion", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div"); document.body.append(host);
  const root = createRoot(host), cancel = vi.fn();
  const animate = vi.spyOn(HTMLElement.prototype, "animate").mockReturnValue({ cancel } as unknown as Animation);
  function Section({ section, reduced = false }: { section: string; reduced?: boolean }) {
    const ref = useRef<HTMLDivElement>(null); useSectionMotion(ref, section);
    return <div data-motion={reduced ? "reduce" : "full"}><div ref={ref} style={{ "--dur-settings-page": "320ms", "--ease-out": "linear" } as CSSProperties}><input defaultValue="retained"/></div></div>;
  }
  try {
    await act(async () => root.render(<Section section="general"/>));
    const input = host.querySelector("input")!, scroll = input.parentElement!.parentElement!;
    input.value = "draft"; input.focus(); scroll.scrollTop = 80;
    await act(async () => root.render(<Section section="general"/>));
    expect(animate).toHaveBeenCalledTimes(1); expect(scroll.scrollTop).toBe(80);
    expect(document.activeElement).toBe(input); expect(input.value).toBe("draft");
    await act(async () => root.render(<Section section="appearance"/>));
    expect(animate).toHaveBeenCalledTimes(2); expect(scroll.scrollTop).toBe(0);
    expect(host.querySelector("input")).toBe(input); expect(input.value).toBe("draft");
    await act(async () => root.render(<Section section="appearance" reduced/>));
    const cancelled = cancel.mock.calls.length;
    expect(cancelled).toBeGreaterThan(0);
    await act(async () => root.render(<Section section="general" reduced/>));
    expect(animate).toHaveBeenCalledTimes(2);
    await act(async () => root.unmount()); expect(cancel.mock.calls.length).toBeGreaterThan(cancelled);
  } finally { await act(async () => root.unmount()); animate.mockRestore(); host.remove(); vi.unstubAllGlobals(); }
});
