// @vitest-environment happy-dom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import type { ConversationViewModel, Snapshot } from "../src/application/model.js";
import { AssistantAvatar } from "../src/ui/assistant-avatar/index.js";
import { assistantIsWorking } from "../src/ui/assistant-avatar/working.js";
import { TeamPortraits } from "../src/ui/team/portraits.js";
import { Topbar } from "../src/ui/navigation/topbar.js";
import { AppLanguageProvider } from "../src/i18n/provider.js";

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
const avatar = () => host.querySelector<HTMLSpanElement>("[data-ui-avatar]")!;
const visible = (node = avatar(), on = true) =>
  instances.find((observer) => observer.nodes.has(node))!.show(node, on);
const enter = (node: Element, pointerType = "mouse", relatedTarget: EventTarget | null = null) =>
  node.dispatchEvent(
    new window.PointerEvent("pointerover", { bubbles: true, pointerType, relatedTarget }),
  );
function finish(node = avatar(), target: Element = node.querySelector('svg > g')!) {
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
  expect(avatar().querySelector('svg')!.getAttribute("focusable")).toBe("false");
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
it("greets the pointed group portrait independently through overlapping siblings", async () => {
  await render(<button><TeamPortraits members={[
    { assistantId: "first", avatarId: "pearl" },
    { assistantId: "second", avatarId: "ada" },
  ]} /><span>Group</span></button>);
  const [first, second] = [...host.querySelectorAll<HTMLSpanElement>("[data-ui-avatar]")];
  expect(instances[0]?.nodes.size).toBe(2);
  visible(first!); visible(second!);
  enter(host.querySelector("button > span:last-child")!);
  expect(first!.hasAttribute("data-ui-avatar-greeting")).toBe(true);
  expect(second!.hasAttribute("data-ui-avatar-greeting")).toBe(false);
  finish(first!);
  enter(first!);
  expect(first!.hasAttribute("data-ui-avatar-greeting")).toBe(true);
  expect(second!.hasAttribute("data-ui-avatar-greeting")).toBe(false);
  enter(second!, "mouse", first!);
  expect(second!.hasAttribute("data-ui-avatar-greeting")).toBe(true);
  finish(first!); finish(second!);
  enter(second!.querySelector("svg > g")!, "mouse", second!);
  expect(second!.hasAttribute("data-ui-avatar-greeting")).toBe(false);
  expect(host.querySelector("[data-ui-avatar][tabindex]")).toBeNull();
  const button = host.querySelector("button")!;
  vi.spyOn(button, "matches").mockImplementation(selector => selector === ":focus-visible");
  button.dispatchEvent(new window.FocusEvent("focusin", { bubbles: true }));
  expect(first!.hasAttribute("data-ui-avatar-greeting")).toBe(true);
  expect(second!.hasAttribute("data-ui-avatar-greeting")).toBe(false);
});
it("portrait targeting cannot bypass disabled labels, disabled hosts or inert groups", async () => {
  await render(<>
    <label><input disabled /><AssistantAvatar identity="label" /></label>
    <button disabled><AssistantAvatar identity="button" /></button>
    <div aria-disabled="true"><AssistantAvatar identity="aria" /></div>
    <div inert><AssistantAvatar identity="inert" /></div>
  </>);
  for (const node of host.querySelectorAll<HTMLSpanElement>("[data-ui-avatar]")) {
    visible(node); enter(node);
  }
  expect(host.querySelector("[data-ui-avatar-greeting]")).toBeNull();
});
it("shows only the exact selected group's current agent identities in the title", async () => {
  const snapshot = {
    view: { selection: { kind: "team", conversationId: "group" }, title: "Group", providerRunGate: { state: "ready" } },
    team: { page: { conversation: { conversationId: "group" }, participants: [
      { participantId: "requester", kind: "user", state: "active" },
      { participantId: "a", kind: "agent", state: "active", assistant: { id: "writer" }, avatarId: "pearl" },
      { participantId: "b", kind: "agent", state: "muted", avatarId: "mona" },
      { participantId: "gone", kind: "agent", state: "left", avatarId: "ada" },
    ] } },
  } as unknown as Snapshot;
  const view = (value: Snapshot) => <AppLanguageProvider locale="en"><Topbar snapshot={value}
    streamAvailable streamReconnecting={false} sessionsOpen={false} sidebarCollapsed={false}
    inactive={false} openSessions={() => {}} toggleSidebar={() => {}} reconnectStream={() => {}} /></AppLanguageProvider>;
  await render(view(snapshot));
  const stack = host.querySelector('[data-ui-title-avatars]')!;
  expect(stack).not.toBeNull();
  expect([...stack.querySelectorAll('[data-ui-avatar]')].map(node => node.getAttribute('data-ui-avatar-owner'))).toEqual(['writer', 'b']);
  expect(stack.querySelector('[tabindex]')).toBeNull();
  await render(view({ ...snapshot, view: { ...snapshot.view, selection: { kind: "team", conversationId: "other" } } }));
  expect(host.querySelector('[data-ui-title-avatars]')).toBeNull();
  await render(view({ ...snapshot, view: { ...snapshot.view, selection: { kind: "session", sessionId: "ordinary" } } }));
  expect(host.querySelector('[data-ui-title-avatars]')).toBeNull();
});
it("greets from a member identity row or portrait without turning work or history into a greeting", async () => {
  await render(<>
    <div data-ui-avatar-greets><AssistantAvatar identity="member" /><span>Member</span></div>
    <div role="button" tabIndex={0}><AssistantAvatar identity="group" /></div>
    <AssistantAvatar identity="standalone" />
    <button><AssistantAvatar identity="working" motion="working" /></button>
    <div data-ui-avatar-greets><AssistantAvatar identity="history" motion="static" /></div>
  </>);
  for (const node of host.querySelectorAll<HTMLSpanElement>('[data-ui-avatar]:not([data-ui-avatar-motion="static"])')) visible(node);
  enter(host.querySelector('[data-ui-avatar-greets] span')!);
  enter(host.querySelector('[role="button"]')!);
  enter(host.querySelector('[data-ui-avatar-owner="standalone"]')!);
  enter(host.querySelector('button')!);
  enter(host.querySelectorAll('[data-ui-avatar-greets]')[1]!);
  expect([...host.querySelectorAll('[data-ui-avatar-greeting]')].map(node => node.getAttribute('data-ui-avatar-owner'))).toEqual(['member', 'group', 'standalone']);
  expect(host.querySelector('[data-ui-avatar-owner="working"]')!.hasAttribute('data-ui-avatar-greeting')).toBe(false);
});
it("cancels an active greeting when the app reduces motion and does not replay it on return", async () => {
  await render(<div data-motion="full"><button><AssistantAvatar identity="a" /></button></div>);
  visible(); enter(avatar());
  expect(avatar().hasAttribute('data-ui-avatar-greeting')).toBe(true);
  host.firstElementChild!.setAttribute('data-motion', 'reduce');
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
  expect(avatar().hasAttribute('data-ui-avatar-greeting')).toBe(false);
  expect(avatar().hasAttribute('data-ui-avatar-paused')).toBe(true);
  enter(avatar()); expect(avatar().hasAttribute('data-ui-avatar-greeting')).toBe(false);
  host.firstElementChild!.setAttribute('data-motion', 'full');
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
  expect(avatar().hasAttribute('data-ui-avatar-paused')).toBe(false);
  expect(avatar().hasAttribute('data-ui-avatar-greeting')).toBe(false);
  enter(avatar()); expect(avatar().hasAttribute('data-ui-avatar-greeting')).toBe(true);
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
    expect(node.querySelectorAll('[data-part^="eye-"] > path[data-ui-avatar-part="eye"]')).toHaveLength(2);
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
