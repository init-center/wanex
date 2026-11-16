// @vitest-environment happy-dom
import { act, type CSSProperties } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { useListLayoutMotion } from "../src/ui/primitives/use-list-layout-motion.js";

let root: Root, host: HTMLDivElement;
const actions = vi.fn();
const playback: { node: HTMLElement; frames: Keyframe[]; cancel: ReturnType<typeof vi.fn> }[] = [];
function List({ ids, reduce = false }: { ids: readonly string[]; reduce?: boolean }) {
  const ref = useListLayoutMotion("all");
  return <div data-motion={reduce ? "reduce" : "full"}><ul ref={ref} style={{ "--dur-slow": "380ms", "--dur-layout": "460ms", "--stagger-entry": "34ms", "--spring-gentle": "linear", "--spring-soft": "linear" } as CSSProperties}>
    {ids.map(id => <li key={id} data-ui-list-item={id} style={{ transform: "none" }}><button onClick={() => actions(id)}>{id}</button></li>)}
  </ul></div>;
}
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); playback.length = 0; actions.mockReset();
  vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  vi.spyOn(HTMLElement.prototype, "offsetTop", "get").mockImplementation(function (this: HTMLElement) { return [...this.parentElement!.children].indexOf(this) * 60; });
  vi.spyOn(HTMLElement.prototype, "animate").mockImplementation(function (this: HTMLElement, frames) {
    const cancel = vi.fn(); playback.push({ node: this, frames: frames as Keyframe[], cancel });
    return { cancel, finished: new Promise<void>(() => {}) } as unknown as Animation;
  });
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
it("moves retained controls after insertion without remounting, changing focus or retaining removed actions", async () => {
  await act(async () => root.render(<List ids={["a", "b"]}/>));
  const b = host.querySelector<HTMLButtonElement>('[data-ui-list-item="b"] button')!; b.focus(); playback.length = 0;
  await act(async () => root.render(<List ids={["new", "a", "b"]}/>));
  expect(document.activeElement).toBe(b); expect(host.querySelector('[data-ui-list-item="b"] button')).toBe(b);
  expect(playback.filter(a => a.frames[0]?.transform === "translateY(-60px)")).toHaveLength(2);
  const movement = playback.find(a => a.node.dataset.uiListItem === "a")!;
  await act(async () => root.render(<List ids={["new", "b"]}/>));
  expect(movement.cancel).toHaveBeenCalled(); expect(host.querySelector('[data-ui-list-item="a"]')).toBeNull();
  expect(actions).not.toHaveBeenCalled(); await act(async () => b.click()); expect(actions).toHaveBeenCalledExactlyOnceWith("b");
});
it("cancels ongoing motion for the application preference and never replays a settled unchanged list", async () => {
  await act(async () => root.render(<List ids={["a", "b"]}/>)); const running = [...playback];
  await act(async () => root.render(<List ids={["a", "b"]} reduce/>));
  expect(running.every(a => a.cancel.mock.calls.length > 0)).toBe(true);
  playback.length = 0; await act(async () => root.render(<List ids={["a", "b"]}/>)); expect(playback).toHaveLength(0);
});
