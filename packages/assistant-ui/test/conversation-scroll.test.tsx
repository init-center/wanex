// @vitest-environment happy-dom
import { act, useCallback, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import {
  ConversationScrollMemoryProvider,
  createConversationScrollMemory,
  useConversationScrollOwnership,
  type ConversationScrollMemory,
  type ConversationScrollOwnership,
} from "../src/ui/conversation/scroll.js";

let root: Root;
let host: HTMLDivElement;
let ownership: ConversationScrollOwnership;
let viewport: HTMLDivElement;
let geometry: { top: number; height: number; client: number };
let resize: ResizeObserverCallback | undefined;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class {
    constructor(callback: ResizeObserverCallback) { resize = callback; }
    observe() {} disconnect() {} unobserve() {}
  });
  geometry = { top: 600, height: 1000, client: 400 };
  host = document.createElement("div"); document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); vi.restoreAllMocks();
});
function Fixture({
  revision = "1",
  session = "session",
  persistPosition = true,
  memory,
  children,
}: {
  revision?: string;
  session?: string;
  persistPosition?: boolean;
  memory?: ConversationScrollMemory;
  children?: ReactNode;
}) {
  const inner = (
    <InnerFixture revision={revision} session={session} persistPosition={persistPosition}>
      {children}
    </InnerFixture>
  );
  return memory === undefined ? (
    inner
  ) : (
    <ConversationScrollMemoryProvider value={memory}>{inner}</ConversationScrollMemoryProvider>
  );
}
function InnerFixture({
  revision = "1",
  session = "session",
  persistPosition = true,
  children,
}: {
  revision?: string;
  session?: string;
  persistPosition?: boolean;
  children?: ReactNode;
}) {
  ownership = useConversationScrollOwnership({
    sessionKey: session,
    canonicalRevision: revision,
    persistPosition,
  });
  const bind = useCallback((node: HTMLDivElement | null) => {
    ownership.viewportRef.current = node;
    if (node === null) return;
    viewport = node;
    Object.defineProperties(node, {
      scrollHeight: { configurable: true, get: () => geometry.height },
      clientHeight: { configurable: true, get: () => geometry.client },
      scrollTop: { configurable: true, get: () => geometry.top, set: (top: number) => { geometry.top = Math.max(0, Math.min(top, geometry.height - geometry.client)); } },
    });
  }, []);
  return <div><div ref={bind} tabIndex={0} onScroll={ownership.handleScroll}>
    <div ref={ownership.contentRef}>{children}</div>
  </div><div data-ui-scrollbar><span data-thumb /></div></div>;
}
const render = async (
  revision = "1",
  session = "session",
  children?: ReactNode,
  options?: { persistPosition?: boolean; memory?: ConversationScrollMemory },
) =>
  act(async () =>
    root.render(
      <Fixture
        revision={revision}
        session={session}
        {...(options?.persistPosition === undefined ? {} : { persistPosition: options.persistPosition })}
        {...(options?.memory === undefined ? {} : { memory: options.memory })}
      >
        {children}
      </Fixture>,
    ),
  );
const wheel = (deltaY: number, target: Element = viewport, extra: WheelEventInit = {}) => {
  const event = new WheelEvent("wheel", { bubbles: true, deltaY, ...extra });
  // happy-dom's WheelEvent omits modifier properties supplied to its constructor.
  for (const name of ["ctrlKey", "metaKey"] as const) if (extra[name] !== undefined) Object.defineProperty(event, name, { value: extra[name] });
  return target.dispatchEvent(event);
};
const scroll = () => viewport.dispatchEvent(new Event("scroll", { bubbles: true }));
async function grow(revision = "2") { geometry.height += 200; await render(revision); }

describe("reader-owned conversation scrolling", () => {
  it("moves explicitly to a message and preserves that reading position as content grows", async () => {
    await render("1", "session", <article data-target />);
    const target = host.querySelector<HTMLElement>("[data-target]")!;
    vi.spyOn(viewport, "getBoundingClientRect").mockReturnValue({ top: 100 } as DOMRect);
    vi.spyOn(target, "getBoundingClientRect").mockReturnValue({ top: -200 } as DOMRect);
    await act(async () => ownership.navigateToElement(target));
    expect(geometry.top).toBe(288);
    expect(ownership.showJumpToLatest).toBe(true);
    await grow(); expect(geometry.top).toBe(288);
    await act(async () => ownership.jumpToLatest());
    expect(geometry.top).toBe(800);
    await grow("3"); expect(geometry.top).toBe(1000);
  });
  it("releases on a one-pixel upward intent before scroll or a stream commit", async () => {
    await render();
    await act(async () => { wheel(-1); });
    expect(ownership.showJumpToLatest).toBe(true);
    await grow();
    expect(geometry.top).toBe(600);
    for (let i = 3; i < 12; i++) { await grow(String(i)); expect(geometry.top).toBe(600); }
  });
  it("captures a diagonal upward trackpad intent over the vertical viewport", async () => {
    await render(); await act(async () => { wheel(-1, viewport, { deltaX: 2 }); });
    expect(ownership.showJumpToLatest).toBe(true);
    await grow(); expect(geometry.top).toBe(600);
  });
  it.each([false, true])("routes horizontal nested consumers and their boundary (RTL=%s)", async rtl => {
    await render("1", "session", <div data-horizontal style={{ overflowX: "auto", direction: rtl ? "rtl" : "ltr" }} />);
    const nested = host.querySelector<HTMLElement>("[data-horizontal]")!;
    Object.defineProperties(nested, { scrollWidth: { value: 400 }, clientWidth: { value: 100 }, scrollHeight: { value: 100 }, clientHeight: { value: 100 } });
    nested.scrollLeft = rtl ? -50 : 50;
    await act(async () => { wheel(-1, nested, { deltaX: 2 }); });
    expect(ownership.showJumpToLatest).toBe(false);
    nested.scrollLeft = rtl ? 0 : 300;
    await act(async () => { wheel(-1, nested, { deltaX: 2 }); });
    expect(ownership.showJumpToLatest).toBe(true);
  });
  it("does not reattach on delayed bottom scroll events or asynchronous resize", async () => {
    await render();
    await act(async () => { wheel(-1); scroll(); });
    geometry.height += 200;
    await act(async () => resize?.([], {} as ResizeObserver));
    expect(geometry.top).toBe(600);
    geometry.top = 800;
    await act(async () => scroll());
    await grow();
    expect(geometry.top).toBe(800);
    expect(ownership.showJumpToLatest).toBe(true);
  });
  it("reconciles actual near-bottom upward movement before its scroll event", async () => {
    await render(); geometry.top = 599;
    await grow(); expect(geometry.top).toBe(599);
  });
  it("does not reattach after a completed downward gesture or content collapse", async () => {
    await render(); await act(async () => { wheel(-1); }); geometry.top = 500;
    await act(async () => { scroll(); wheel(1); }); geometry.top = 550;
    await act(async () => { scroll(); viewport.dispatchEvent(new Event("scrollend")); });
    geometry.top = 600;
    await act(async () => scroll());
    await grow(); expect(geometry.top).toBe(600);
    geometry.height = 900; geometry.top = 500;
    await act(async () => { resize?.([], {} as ResizeObserver); scroll(); });
    await grow("3"); expect(geometry.top).toBe(500);
  });
  it("does not let an old scrollend erase fresh downward input before movement", async () => {
    await render(); await act(async () => { wheel(-1); }); geometry.top = 500;
    await act(async () => { scroll(); wheel(1); viewport.dispatchEvent(new Event("scrollend")); });
    geometry.top = 600;
    await act(async () => scroll());
    expect(ownership.showJumpToLatest).toBe(false);
    await grow(); expect(geometry.top).toBe(800);
  });
  it("retains downward movement evidence when layout observes it before scroll notification", async () => {
    await render(); await act(async () => { wheel(-1); }); geometry.top = 500;
    await act(async () => { scroll(); wheel(1); }); geometry.top = 600;
    await render("2"); await act(async () => scroll());
    expect(ownership.showJumpToLatest).toBe(false);
    await grow("3"); expect(geometry.top).toBe(800);
  });
  it("resumes only at the actual bottom on downward input or an explicit jump", async () => {
    await render(); await act(async () => { wheel(-1); }); geometry.top = 550;
    await act(async () => { scroll(); wheel(1); });
    geometry.top = 590;
    await act(async () => scroll());
    expect(ownership.showJumpToLatest).toBe(true);
    geometry.top = 600;
    await act(async () => scroll());
    expect(ownership.showJumpToLatest).toBe(false);
    await grow(); expect(geometry.top).toBe(800);
    await act(async () => { wheel(-1); ownership.jumpToLatest(); });
    await grow("3"); expect(geometry.top).toBe(1000);
  });
  it("does not reuse expired downward input or layout changes to reattach", async () => {
    await render(); await act(async () => { wheel(-1); }); geometry.top = 500;
    await act(async () => { scroll(); wheel(1); });
    vi.spyOn(performance, "now").mockReturnValue(Number.MAX_SAFE_INTEGER);
    geometry.top = 600;
    await act(async () => scroll());
    await grow(); expect(geometry.top).toBe(600);
  });
  it.each(["ArrowUp", "PageUp", "Home", " "])("releases on upward keyboard navigation %s", async key => {
    await render(); await act(async () => viewport.dispatchEvent(new KeyboardEvent("keydown", { key, shiftKey: key === " ", bubbles: true })));
    await grow(); expect(geometry.top).toBe(600);
  });
  it.each([{ key: "Home", ctrlKey: true }, { key: "ArrowUp", metaKey: true }])("captures platform upward navigation $key", async keys => {
    await render(); await act(async () => viewport.dispatchEvent(new KeyboardEvent("keydown", { ...keys, bubbles: true })));
    await grow(); expect(geometry.top).toBe(600);
  });
  it("ignores caret keys, button Space, horizontal and zoom wheel input", async () => {
    await render("1", "session", <><textarea /><button>Action</button></>);
    await act(async () => {
      host.querySelector("textarea")!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
      host.querySelector("button")!.dispatchEvent(new KeyboardEvent("keydown", { key: " ", shiftKey: true, bubbles: true }));
      wheel(-1, viewport, { ctrlKey: true }); wheel(0, viewport, { deltaX: -20 });
    });
    await grow(); expect(geometry.top).toBe(800);
  });
  it("leaves a nested scroll consumer in control but handles chained upward input", async () => {
    await render("1", "session", <div data-nested style={{ overflowY: "auto" }} />);
    const nested = host.querySelector<HTMLElement>("[data-nested]")!;
    Object.defineProperties(nested, { scrollHeight: { value: 400 }, clientHeight: { value: 100 } });
    nested.scrollTop = 20;
    await act(async () => { wheel(-1, nested); });
    expect(ownership.showJumpToLatest).toBe(false);
    nested.scrollTop = 0;
    await act(async () => { wheel(-1, nested); });
    expect(ownership.showJumpToLatest).toBe(true);
  });
  it("does not treat a nested scrollend as completion of the outer gesture", async () => {
    await render("1", "session", <div data-nested />);
    await act(async () => { wheel(-1); }); geometry.top = 500;
    await act(async () => { scroll(); wheel(1); host.querySelector("[data-nested]")!.dispatchEvent(new Event("scrollend", { bubbles: true })); });
    geometry.top = 600;
    await act(async () => scroll());
    expect(ownership.showJumpToLatest).toBe(false);
  });
  it("releases before Radix thumb movement and resets for a new session", async () => {
    await render();
    await act(async () => host.querySelector("[data-thumb]")!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: 1, button: 0 })));
    await grow(); expect(geometry.top).toBe(600);
    await render("3", "another"); expect(geometry.top).toBe(800);
    await act(async () => window.dispatchEvent(new PointerEvent("pointerup", { pointerId: 1 })));
  });
  it("releases on a downward finger movement before native scrolling", async () => {
    await render();
    const touch = (type: string, y: number) => {
      const event = new Event(type, { bubbles: true });
      Object.defineProperty(event, "touches", { value: [{ clientY: y }] });
      viewport.dispatchEvent(event);
    };
    await act(async () => { touch("touchstart", 100); touch("touchmove", 101); });
    await grow(); expect(geometry.top).toBe(600);
  });
  it("keeps history-prepend ownership detached despite its compensation scroll", async () => {
    await render(); geometry.top = 300;
    await act(async () => { wheel(-1); scroll(); ownership.prepareForHistoryPrepend(); });
    await grow(); expect(geometry.top).toBe(500);
    await act(async () => scroll());
    await grow("3"); expect(geometry.top).toBe(500);
  });
  it("removes input listeners on unmount", async () => {
    await render(); const remove = vi.spyOn(viewport, "removeEventListener");
    await act(async () => root.unmount());
    expect(remove.mock.calls.some(([name]) => name === "wheel")).toBe(true);
    root = createRoot(host);
  });
  it("restores a detached reading position when switching sessions and returning", async () => {
    await render("1", "session:a");
    expect(geometry.top).toBe(600);
    await act(async () => { wheel(-1); });
    geometry.top = 240;
    await act(async () => scroll());
    expect(ownership.showJumpToLatest).toBe(true);

    // Switch to an unvisited short session (lands at its bottom without corrupting session:a)
    geometry.height = 400;
    geometry.top = 0;
    await render("1", "session:b");
    expect(geometry.top).toBe(0);
    expect(ownership.showJumpToLatest).toBe(false);

    // Switch back to session:a: exact reading offset and detached state are restored
    geometry.height = 1000;
    await render("1", "session:a");
    expect(geometry.top).toBe(240);
    expect(ownership.showJumpToLatest).toBe(true);

    // Subsequent content growth keeps the restored reading position instead of jumping to bottom
    geometry.height = 1300;
    await render("2", "session:a");
    expect(geometry.top).toBe(240);
    expect(ownership.showJumpToLatest).toBe(true);
  });
  it("keeps follow-latest sessions pinned to the new bottom after returning", async () => {
    await render("1", "session:a");
    expect(geometry.top).toBe(600);

    await render("1", "session:b");
    expect(geometry.top).toBe(600);

    geometry.height = 1400;
    await render("2", "session:a");
    expect(geometry.top).toBe(1000);
    expect(ownership.showJumpToLatest).toBe(false);
  });
  it("preserves scroll position across timeline unmount/remount via ConversationScrollMemoryProvider", async () => {
    const memory = createConversationScrollMemory();
    await render("1", "session:a", undefined, { memory });
    await act(async () => { wheel(-1); });
    geometry.top = 180;
    await act(async () => scroll());

    // Unmount timeline (e.g. switching from 1:1 session to Group timeline or Settings)
    await act(async () => root.render(<ConversationScrollMemoryProvider value={memory}><div /></ConversationScrollMemoryProvider>));

    // Remount back to session:a
    geometry.top = 0;
    await render("1", "session:a", undefined, { memory });
    expect(geometry.top).toBe(180);
    expect(ownership.showJumpToLatest).toBe(true);
  });
  it("completes deferred scroll restoration once async content or virtualization expands height and yields to user input", async () => {
    const memory = createConversationScrollMemory();
    geometry.height = 2400;
    await render("1", "session:long", undefined, { memory });
    await act(async () => { wheel(-1); });
    geometry.top = 1200;
    await act(async () => scroll());

    // Simulate remount where initial virtualized/unloaded scrollHeight is temporarily smaller than saved top
    await act(async () => root.render(<ConversationScrollMemoryProvider value={memory}><div /></ConversationScrollMemoryProvider>));
    geometry.height = 400;
    geometry.top = 0;
    await render("1", "session:long", undefined, { memory });
    expect(geometry.top).toBe(0);

    // VirtualTimeline / images expand scrollHeight and ResizeObserver fires -> restores 1200
    geometry.height = 2400;
    await act(async () => resize?.([], {} as ResizeObserver));
    expect(geometry.top).toBe(1200);
    expect(ownership.showJumpToLatest).toBe(true);

    // Verify user input immediately cancels any pending restore
    await act(async () => root.render(<ConversationScrollMemoryProvider value={memory}><div /></ConversationScrollMemoryProvider>));
    geometry.height = 800;
    geometry.top = 0;
    await render("1", "session:long", undefined, { memory });
    expect(geometry.top).toBe(400);
    await act(async () => { wheel(-1); });
    geometry.top = 200;
    await act(async () => scroll());
    geometry.height = 2400;
    await act(async () => resize?.([], {} as ResizeObserver));
    expect(geometry.top).toBe(200);
  });
  it("does not persist ephemeral non-session keys when persistPosition is false", async () => {
    const memory = createConversationScrollMemory();
    await render("1", "new-conversation", undefined, { persistPosition: false, memory });
    await act(async () => { wheel(-1); });
    geometry.top = 150;
    await act(async () => scroll());
    expect(memory.get("new-conversation")).toBeUndefined();
  });
  it("stays pinned to latest when layout growth or viewport shrinkage fires a scroll event without upward movement", async () => {
    await render("1", "session:goal");
    expect(geometry.top).toBe(600);
    // Consume programmedTop from initial render so the next scroll event has ownWrite=false.
    await act(async () => scroll());

    // Simulate opening a panel (viewport shrinks) or VirtualTimeline expanding scrollHeight before ResizeObserver runs.
    geometry.height = 1800;
    geometry.client = 260;
    await act(async () => scroll());
    expect(ownership.showJumpToLatest).toBe(false);
    expect(ownership.isFollowing()).toBe(true);
    expect(geometry.top).toBe(1540);

    // Real upward movement during a simultaneous layout change still detaches immediately.
    await act(async () => scroll());
    geometry.height = 2000;
    geometry.top = 1200;
    await act(async () => scroll());
    expect(ownership.isFollowing()).toBe(false);
    expect(ownership.showJumpToLatest).toBe(true);
    expect(geometry.top).toBe(1200);
  });
});
