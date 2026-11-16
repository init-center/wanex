// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { useAppearanceTransition } from "../src/ui/shell/appearance-transition.js";
let dispose: (() => Promise<void>) | undefined;
const originalTransition = Object.getOwnPropertyDescriptor(document, "startViewTransition");
afterEach(async () => { await dispose?.(); dispose = undefined; vi.restoreAllMocks(); vi.unstubAllGlobals(); if (originalTransition) Object.defineProperty(document, "startViewTransition", originalTransition); else Reflect.deleteProperty(document, "startViewTransition"); delete document.documentElement.dataset.lunarThemeTransition; });
async function fixture() {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  let change!: ReturnType<typeof useAppearanceTransition>;
  const host = document.createElement("div"); document.body.append(host); const root = createRoot(host);
  function Harness() { change = useAppearanceTransition(); return null; }
  await act(async () => root.render(<Harness/>));
  dispose = async () => { await act(async () => root.unmount()); host.remove(); };
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  return { change };
}
it("commits immediately when a transition is unavailable, reduced, hidden or throws", async () => {
  const { change } = await fixture(); const apply = vi.fn();
  const start = vi.fn(() => { throw new Error("Unavailable compositor"); });
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  Object.defineProperty(document, "startViewTransition", { configurable: true, value: start });
  await change(apply, undefined, true);
  expect(apply).toHaveBeenCalledTimes(1); expect(document.documentElement.dataset.lunarThemeTransition).toBeUndefined();
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  await change(apply, undefined, false); expect(start).toHaveBeenCalledOnce(); expect(apply).toHaveBeenCalledTimes(2);
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  await change(apply, undefined, false); expect(start).toHaveBeenCalledOnce(); expect(apply).toHaveBeenCalledTimes(3);
});
it("skips an old animation on reversal without letting its cleanup erase the new owner", async () => {
  const { change } = await fixture(); const apply = vi.fn();
  const media = { matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }; vi.stubGlobal("matchMedia", () => media);
  const transitions: { skipTransition: ReturnType<typeof vi.fn>; updateCallbackDone: Promise<void>; finished: Promise<void>; finish: () => void }[] = [];
  Object.defineProperty(document, "startViewTransition", { configurable: true, value: (update: () => void) => {
    let finish!: () => void; const finished = new Promise<void>(done => { finish = done; });
    const value = { finished, finish, updateCallbackDone: Promise.resolve().then(update), skipTransition: vi.fn() }; transitions.push(value); return value;
  } });
  await change(apply, undefined, true); await change(apply, undefined, false);
  expect(apply).toHaveBeenCalledTimes(2); expect(transitions[0]!.skipTransition).toHaveBeenCalledOnce();
  transitions[0]!.finish(); await Promise.resolve(); await Promise.resolve();
  expect(document.documentElement.dataset.lunarThemeTransition).toBe("reveal");
  await dispose?.(); dispose = undefined; expect(transitions[1]!.skipTransition).toHaveBeenCalledOnce();
  transitions[1]!.finish(); await Promise.resolve(); await Promise.resolve();
  expect(document.documentElement.dataset.lunarThemeTransition).toBeUndefined();
  expect(media.removeEventListener).toHaveBeenCalledTimes(2);
});
