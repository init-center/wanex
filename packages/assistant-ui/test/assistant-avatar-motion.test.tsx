// @vitest-environment happy-dom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import type { ConversationViewModel } from "../src/application/model.js";
import { AssistantAvatar } from "../src/ui/assistant-avatar/index.js";
import { assistantIsWorking } from "../src/ui/assistant-avatar/working.js";

let root: Root,
  host: HTMLDivElement,
  hidden = false,
  reduce = false;
const instances: VisibilityObserver[] = [];
class VisibilityObserver {
  readonly nodes = new Set<Element>();
  readonly disconnect = vi.fn(() => this.nodes.clear());
  constructor(readonly callback: IntersectionObserverCallback) {
    instances.push(this);
  }
  observe(node: Element) {
    this.nodes.add(node);
  }
  unobserve(node: Element) {
    this.nodes.delete(node);
  }
  show(node: Element, isIntersecting = true) {
    this.callback(
      [{ target: node, isIntersecting } as IntersectionObserverEntry],
      this as unknown as IntersectionObserver,
    );
  }
}
let media: MediaQueryList;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("IntersectionObserver", VisibilityObserver);
  hidden = false;
  reduce = false;
  instances.length = 0;
  vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden);
  media = new window.EventTarget() as MediaQueryList;
  Object.defineProperty(media, "matches", { get: () => reduce });
  vi.spyOn(window, "matchMedia").mockReturnValue(media);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
async function render(node: ReactNode) {
  await act(async () => root.render(node));
}
const avatar = () => host.querySelector<SVGSVGElement>("[data-ui-avatar]")!;
const visible = (node = avatar(), on = true) =>
  instances.find((observer) => observer.nodes.has(node))!.show(node, on);
const enter = (node: Element, pointerType = "mouse", relatedTarget: EventTarget | null = null) =>
  node.dispatchEvent(
    new window.PointerEvent("pointerover", { bubbles: true, pointerType, relatedTarget }),
  );
function finish(node = avatar(), target: Element = node.firstElementChild!) {
  const event = new Event("animationend", { bubbles: true });
  target.dispatchEvent(event);
}

it("uses one shared observer, keeps history static, and disposes after the last avatar", async () => {
  const add = vi.spyOn(document, "addEventListener"),
    remove = vi.spyOn(document, "removeEventListener");
  await render(
    <>
      <AssistantAvatar identity="a" avatarId="pearl" />
      <AssistantAvatar identity="b" avatarId="ada" />
      <AssistantAvatar identity="history" motion="static" />
    </>,
  );
  expect(instances).toHaveLength(1);
  expect(instances[0]!.nodes.size).toBe(2);
  expect(add.mock.calls.filter(([name]) => name === "visibilitychange")).toHaveLength(1);
  expect(avatar().getAttribute("aria-hidden")).toBe("true");
  expect(avatar().getAttribute("focusable")).toBe("false");
  await render(<AssistantAvatar identity="history" motion="static" />);
  expect(instances[0]!.disconnect).toHaveBeenCalledOnce();
  expect(remove.mock.calls.filter(([name]) => name === "visibilitychange")).toHaveLength(1);
});
it("plays one full gesture without restarting or stopping on pointer leave, and ignores touch", async () => {
  await render(
    <button>
      <AssistantAvatar identity="a" avatarId="pearl" />
      <span>Writer</span>
    </button>,
  );
  visible();
  const node = avatar(),
    button = host.querySelector("button")!;
  enter(node, "touch");
  expect(node.hasAttribute("data-ui-avatar-greeting")).toBe(false);
  enter(node);
  expect(node.hasAttribute("data-ui-avatar-greeting")).toBe(true);
  const set = vi.spyOn(node, "setAttribute");
  enter(button);
  expect(set).not.toHaveBeenCalled();
  button.dispatchEvent(new window.PointerEvent("pointerout", { bubbles: true }));
  expect(node.hasAttribute("data-ui-avatar-greeting")).toBe(true);
  finish(node, node.querySelector('[data-part="eye-near"] path')!);
  expect(node.hasAttribute("data-ui-avatar-greeting")).toBe(true);
  finish();
  expect(node.hasAttribute("data-ui-avatar-greeting")).toBe(false);
  expect(node.hasAttribute("data-ui-avatar-greeted")).toBe(true);
  enter(node);
  expect(node.hasAttribute("data-ui-avatar-greeting")).toBe(true);
});
it("does not animate disabled controls or static historical avatars", async () => {
  await render(
    <>
      <button disabled>
        <AssistantAvatar identity="a" />
      </button>
      <button>
        <AssistantAvatar identity="history" motion="static" />
      </button>
    </>,
  );
  visible();
  host.querySelectorAll("button").forEach((node) => enter(node));
  expect(host.querySelector("[data-ui-avatar-greeting]")).toBeNull();
});
it("keeps face clips local to each mounted portrait through changes and removal", async () => {
  const view = (first: boolean, changed = false) => (
    <>
      {first ? <AssistantAvatar key="first" identity="same" avatarId="ada" motion="static" /> : null}
      <AssistantAvatar
        key="second"
        identity="same"
        avatarId={changed ? "newton" : "ada"}
        motion="static"
      />
    </>
  );
  const clip = (node: Element) => {
    const definition = node.querySelector("clipPath")!;
    expect(node.querySelector("[clip-path]")!.getAttribute("clip-path")).toBe(
      `url(#${definition.id})`,
    );
    expect(document.getElementById(definition.id)).toBe(definition);
    expect(node.querySelectorAll('[data-part^="eye-"] > g > g > path')).toHaveLength(2);
    return definition.id;
  };
  await render(view(true));
  const [first, second] = [...host.querySelectorAll("[data-ui-avatar]")];
  const firstId = clip(first!);
  const secondId = clip(second!);
  expect(firstId).not.toBe(secondId);
  await render(view(false));
  expect(avatar()).toBe(second);
  expect(clip(avatar())).toBe(secondId);
  expect(document.getElementById(firstId)).toBeNull();
  await render(view(false, true));
  expect(clip(avatar())).not.toBe(secondId);
  expect(document.getElementById(secondId)).toBeNull();
});
it("previews once when first visible, cancels interrupted gestures, and pauses work offscreen", async () => {
  await render(<AssistantAvatar identity="a" motion="preview" />);
  expect(avatar().hasAttribute("data-ui-avatar-greeting")).toBe(false);
  visible();
  expect(avatar().hasAttribute("data-ui-avatar-greeting")).toBe(true);
  visible(avatar(), false);
  expect(avatar().hasAttribute("data-ui-avatar-greeting")).toBe(false);
  visible();
  expect(avatar().hasAttribute("data-ui-avatar-greeting")).toBe(false);
  await render(<AssistantAvatar identity="a" motion="working" />);
  visible();
  expect(avatar().hasAttribute("data-ui-avatar-paused")).toBe(false);
  visible(avatar(), false);
  expect(avatar().hasAttribute("data-ui-avatar-paused")).toBe(true);
  visible();
  expect(avatar().hasAttribute("data-ui-avatar-paused")).toBe(false);
});
it("stops on document hiding/reduced motion and never replays a preview on return", async () => {
  await render(<AssistantAvatar identity="a" motion="preview" />);
  visible();
  hidden = true;
  document.dispatchEvent(new Event("visibilitychange"));
  expect(avatar().hasAttribute("data-ui-avatar-paused")).toBe(true);
  expect(avatar().hasAttribute("data-ui-avatar-greeting")).toBe(false);
  hidden = false;
  document.dispatchEvent(new Event("visibilitychange"));
  expect(avatar().hasAttribute("data-ui-avatar-greeting")).toBe(false);
  reduce = true;
  media.dispatchEvent(new Event("change"));
  expect(avatar().hasAttribute("data-ui-avatar-paused")).toBe(true);
  reduce = false;
  media.dispatchEvent(new Event("change"));
  expect(avatar().hasAttribute("data-ui-avatar-paused")).toBe(false);
  expect(avatar().hasAttribute("data-ui-avatar-greeting")).toBe(false);
});
it("preserves playback through unrelated stream renders and resets when portrait identity changes", async () => {
  const view = (text: string, id: "pearl" | "ada" = "pearl") => (
    <>
      <AssistantAvatar identity="a" avatarId={id} motion="preview" />
      <p>{text}</p>
    </>
  );
  await render(view("first"));
  visible();
  const node = avatar();
  finish();
  await render(view("more streamed text"));
  expect(avatar()).toBe(node);
  expect(instances).toHaveLength(1);
  expect(node.hasAttribute("data-ui-avatar-greeting")).toBe(false);
  await render(view("more streamed text", "ada"));
  visible();
  expect(node.hasAttribute("data-ui-avatar-greeting")).toBe(true);
});

function conversation(
  state: ConversationViewModel["state"] = "running",
  partState?: string,
): ConversationViewModel {
  return {
    state,
    operation: {
      state,
      capabilities: { terminal: false },
      transcript: { rows: partState ? [{ parts: [{ type: "tool", state: partState }] }] : [] },
    },
  } as unknown as ConversationViewModel;
}
it("animates active provider and tool work, but waits and terminal/recovery evidence override stale streams", () => {
  expect(assistantIsWorking(conversation())).toBe(true);
  expect(assistantIsWorking(conversation("running", "running"))).toBe(true);
  for (const state of [
    "queued",
    "waiting",
    "cancel_requested",
    "succeeded",
    "failed",
    "recovery_required",
  ] as const)
    expect(assistantIsWorking(conversation(state))).toBe(false);
  for (const state of ["approval_required", "waiting", "approved"])
    expect(assistantIsWorking(conversation("running", state))).toBe(false);
  const base = conversation();
  expect(
    assistantIsWorking({
      ...base,
      operation: {
        ...base.operation!,
        capabilities: { ...base.operation!.capabilities, terminal: true },
      },
    }),
  ).toBe(false);
  expect(
    assistantIsWorking({
      ...base,
      operation: { ...base.operation!, approvals: { items: [{}] } },
    } as unknown as ConversationViewModel),
  ).toBe(false);
  expect(
    assistantIsWorking({
      ...base,
      operation: { ...base.operation!, recovery: { items: [{}] } },
    } as unknown as ConversationViewModel),
  ).toBe(false);
  expect(
    assistantIsWorking({
      ...base,
      transientAssistant: { parts: [{ type: "tool", state: "waiting" }] },
    } as unknown as ConversationViewModel),
  ).toBe(false);
});
