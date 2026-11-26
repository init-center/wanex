// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vite-plus/test";
import { installScrollReveal } from "../src/ui/shared/scroll-reveal.js";

afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

it("marks actively scrolling containers with data-scrolling and clears after idle or disposal", () => {
  vi.useFakeTimers();
  const pane = document.createElement("div");
  document.body.append(pane);
  const dispose = installScrollReveal(document);

  expect(pane.dataset.scrolling).toBeUndefined();
  pane.dispatchEvent(new Event("scroll", { bubbles: false }));
  expect(pane.dataset.scrolling).toBe("true");

  vi.advanceTimersByTime(500);
  expect(pane.dataset.scrolling).toBe("true");
  pane.dispatchEvent(new Event("scroll", { bubbles: false }));
  vi.advanceTimersByTime(500);
  expect(pane.dataset.scrolling).toBe("true");

  vi.advanceTimersByTime(300);
  expect(pane.dataset.scrolling).toBeUndefined();

  pane.dispatchEvent(new Event("scroll", { bubbles: false }));
  expect(pane.dataset.scrolling).toBe("true");
  dispose();
  expect(pane.dataset.scrolling).toBeUndefined();
});

it("ref-counts overlapping installs on the same document with idempotent disposal", () => {
  vi.useFakeTimers();
  const pane = document.createElement("div");
  document.body.append(pane);
  const disposeFirst = installScrollReveal(document);
  const disposeSecond = installScrollReveal(document);

  pane.dispatchEvent(new Event("scroll", { bubbles: false }));
  expect(pane.dataset.scrolling).toBe("true");

  disposeSecond();
  disposeSecond(); // idempotent — must not decrement refCount twice
  expect(pane.dataset.scrolling).toBe("true");

  vi.advanceTimersByTime(800);
  expect(pane.dataset.scrolling).toBeUndefined();

  pane.dispatchEvent(new Event("scroll", { bubbles: false }));
  expect(pane.dataset.scrolling).toBe("true");

  disposeFirst();
  expect(pane.dataset.scrolling).toBeUndefined();

  pane.dispatchEvent(new Event("scroll", { bubbles: false }));
  expect(pane.dataset.scrolling).toBeUndefined();
});
