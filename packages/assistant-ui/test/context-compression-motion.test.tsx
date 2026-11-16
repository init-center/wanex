// @vitest-environment happy-dom
import { act, type CSSProperties } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { useContextCompressionMotion } from "../src/ui/conversation/use-context-compression-motion.js";

let root: Root;
const cancel = vi.fn();
const animate = vi.fn(() => ({ cancel, finished: new Promise<void>(() => {}) }));
const descriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "animate");
function Reader({ tokens, id, done = false, reduce = false }: { tokens: number; id?: string; done?: boolean; reduce?: boolean }) {
  const ref = useContextCompressionMotion(tokens, id, done, !!id && !done);
  return <div data-ui-assistant-shell data-motion={reduce ? "reduce" : "full"}><div ref={ref} style={{ "--dur-context-squeeze": "700ms", "--spring-gentle": "linear" } as CSSProperties} /></div>;
}
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  Object.defineProperty(HTMLElement.prototype, "animate", { configurable: true, value: animate });
  const host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  animate.mockClear(); cancel.mockClear();
});
afterEach(async () => {
  await act(async () => root.unmount()); document.body.replaceChildren();
  if (descriptor) Object.defineProperty(HTMLElement.prototype, "animate", descriptor); else Reflect.deleteProperty(HTMLElement.prototype, "animate");
  vi.unstubAllGlobals();
});
it("requires both a new successful operation and its actual reduction, including a delayed canonical refresh", async () => {
  await act(async () => root.render(<Reader tokens={500} />));
  await act(async () => root.render(<Reader tokens={400} />));
  expect(animate).not.toHaveBeenCalled();
  await act(async () => root.render(<Reader tokens={400} id="first" />));
  await act(async () => root.render(<Reader tokens={400} id="first" done />));
  expect(animate).not.toHaveBeenCalled();
  await act(async () => root.render(<Reader tokens={100} id="first" done />));
  expect(animate).toHaveBeenCalledTimes(1);
  await act(async () => root.render(<Reader tokens={50} id="first" done />));
  expect(animate).toHaveBeenCalledTimes(1);
});
it("does not replay a saved completion on entry or animate unrelated later edits", async () => {
  await act(async () => root.render(<Reader tokens={100} id="saved" done />));
  await act(async () => root.render(<Reader tokens={50} id="saved" done />));
  expect(animate).not.toHaveBeenCalled();
});
it("cancels a live squeeze when the application reduces motion and never resumes it", async () => {
  await act(async () => root.render(<Reader tokens={500} id="live" />));
  await act(async () => root.render(<Reader tokens={100} id="live" done />));
  expect(animate).toHaveBeenCalledTimes(1);
  await act(async () => root.render(<Reader tokens={100} id="live" done reduce />));
  expect(cancel).toHaveBeenCalled();
  await act(async () => root.render(<Reader tokens={100} id="live" done />));
  expect(animate).toHaveBeenCalledTimes(1);
});
