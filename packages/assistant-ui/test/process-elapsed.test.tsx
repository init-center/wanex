// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { ProcessSummary } from "../src/ui/conversation/process-summary.js";

let root: Root;
let host: HTMLDivElement;
let visibility: DocumentVisibilityState;
const start = 1_000_000;
beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(start);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  visibility = "visible";
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visibility);
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers();
});
async function render(state = "running", label = "Thinking", createdAt: number | null = start, finishedAt?: number) {
  await act(async () => root.render(<ProcessSummary hasAnswer state={state} activityLabel={label} hasDetails
    {...(createdAt === null ? {} : {createdAt})} {...(finishedAt === undefined ? {} : {finishedAt})}>
    <div>Ordered process</div>
  </ProcessSummary>));
}
const elapsed = () => host.querySelector('[data-ui-process-elapsed]');
it("ticks live elapsed time without renaming or repeatedly announcing the phase", async () => {
  await render(); expect(elapsed()).toBeNull();
  await act(async () => vi.advanceTimersByTime(1000));
  expect(elapsed()?.textContent).toContain("1s elapsed");
  expect(elapsed()?.getAttribute("role")).toBe("timer");
  expect(elapsed()?.getAttribute("aria-live")).toBe("off");
  expect(host.querySelector('[role="status"]')?.textContent).toBe("Thinking");
  expect(host.querySelector('button')?.getAttribute('aria-label')).toBe("Thinking");
});
it("retains time and reader choice across phases and uses authoritative completion instead of the last tick", async () => {
  await render(); await act(async () => { host.querySelector('button')!.click(); host.querySelector('button')!.click(); });
  await act(async () => vi.advanceTimersByTime(5000));
  await render("running", "Executing tools"); expect(elapsed()?.textContent).toContain("5s elapsed");
  await act(async () => vi.advanceTimersByTime(2000));
  await render("running", "Waiting for approval"); expect(elapsed()?.textContent).toContain("7s elapsed");
  expect(host.querySelector('button')?.getAttribute('aria-expanded')).toBe("true");
  await render("succeeded", "Thinking", start, start+6500);
  expect(elapsed()).toBeNull(); expect(host.querySelector('button')?.textContent).toBe("Completed · Total time 6s");
  expect(vi.getTimerCount()).toBe(0);
  await act(async () => vi.advanceTimersByTime(10_000));
  expect(host.querySelector('button')?.textContent).toBe("Completed · Total time 6s");
});
it("recomputes timestamp differences after delayed ticks and hidden-document suspension", async () => {
  await render(); vi.setSystemTime(start+31_000);
  await act(async () => vi.advanceTimersByTime(1000)); expect(elapsed()?.textContent).toContain("32s elapsed");
  visibility = "hidden";
  await act(async () => document.dispatchEvent(new Event('visibilitychange')));
  expect(vi.getTimerCount()).toBe(0);
  vi.setSystemTime(start+75_000); visibility = "visible";
  await act(async () => document.dispatchEvent(new Event('visibilitychange')));
  expect(elapsed()?.textContent).toContain("1m 15s elapsed"); expect(vi.getTimerCount()).toBe(1);
});
it.each([null, NaN, -1, Infinity])("omits missing or invalid start evidence %s", async createdAt => {
  await render("running", "Thinking", createdAt);
  await act(async () => vi.advanceTimersByTime(3000));
  expect(elapsed()).toBeNull(); expect(vi.getTimerCount()).toBe(0);
});
it.each(["failed", "cancelled", "interrupted", "recovery_required"])("stops the clock without inventing final duration for %s", async state => {
  await render(); await act(async () => vi.advanceTimersByTime(3000));
  expect(elapsed()?.textContent).toContain("3s elapsed");
  await render(state);
  // Base UI closes the settled disclosure on its next animation frame.
  // Flush that frame; a leaked one-second clock would still remain pending.
  await act(async () => vi.advanceTimersToNextFrame());
  expect(elapsed()).toBeNull(); expect(vi.getTimerCount()).toBe(0);
  expect(host.textContent).not.toContain("Total time");
  visibility = "visible";
  await act(async () => document.dispatchEvent(new Event('visibilitychange')));
  expect(vi.getTimerCount()).toBe(0);
});
it("does not invent elapsed time before a future timestamp, resets for new evidence and clears on unmount", async () => {
  await render("running", "Thinking", start+10_000);
  await act(async () => vi.advanceTimersByTime(5000)); expect(elapsed()).toBeNull();
  await render("running", "Thinking", start+4000); expect(elapsed()?.textContent).toContain("1s elapsed");
  const remove = vi.spyOn(document, "removeEventListener");
  await act(async () => root.unmount());
  expect(vi.getTimerCount()).toBe(0);
  expect(remove.mock.calls.some(([name]) => name === "visibilitychange")).toBe(true);
  root = createRoot(host);
});
