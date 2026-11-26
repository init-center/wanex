// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { activeMentionQuery, insertMention, rebaseMentionPicks, resolveMentions } from "../src/ui/team/mentions.js";
import { ConversationRichText } from "../src/ui/conversation/markdown.js";
import { TeamComposer } from "../src/ui/team/composer.js";
import type { DispatchActionResult } from "../src/ui/shared/action.js";
import type { Snapshot } from "../src/application/model.js";

const members = [
  { participantId: "first", displayName: "Ada" },
  { participantId: "second", displayName: "Ada" },
  { participantId: "third", displayName: "Ana Lee" },
];
const picks = [
  { start: 0, end: 4, ...members[0]! },
  { start: 5, end: 9, ...members[1]! },
];
let cleanup: (() => Promise<void>) | undefined;
afterEach(async () => { await cleanup?.(); cleanup = undefined; document.body.replaceChildren(); vi.unstubAllGlobals(); });

it("binds each duplicate-name occurrence independently and blocks an unselected duplicate", () => {
  const result = resolveMentions("@Ada @Ada", members, picks);
  expect(result.participantIds).toEqual(["first", "second"]);
  expect(result.mentions).toEqual(picks);
  expect(result.ambiguous).toEqual([]);
  expect(resolveMentions("@Ada @Ada", members, picks.slice(0, 1)).ambiguous).toEqual(["Ada"]);
});

it("handles longest manual names, email boundaries and deterministic recipient order", () => {
  expect(resolveMentions("a@Ada @@Ada @Ana Lee, @Ana Lee", members).participantIds).toEqual(["third"]);
  expect(activeMentionQuery("email@Ada", 9)).toBeUndefined();
  expect(insertMention("Hi @An!", { start: 3, query: "An" }, 6, "Ana Lee")).toEqual({ text: "Hi @Ana Lee !", caret: 12 });
});

it("rebases edits outside mentions and revokes edits within exactly one occurrence", () => {
  const shifted = rebaseMentionPicks("@Ada @Ada", "Hi @Ada @Ada", picks, 3);
  expect(shifted.map(item => item.start)).toEqual([3, 8]);
  expect(rebaseMentionPicks("@Ada @Ada", "@Ada @Axa", picks, 8)).toEqual(picks.slice(0, 1));
  expect(rebaseMentionPicks("@Ada @Ada", "@Ada", picks, 0, { start: 0, end: 5 })).toEqual([{ ...picks[1], start: 0, end: 4 }]);
  // Inserting an identical occurrence at the start must not transfer the first member's identity.
  expect(rebaseMentionPicks("@Ada @Ada", "@Ada @Ada @Ada", picks, 5, { start: 0, end: 0 }).map(item => item.start)).toEqual([5, 10]);
});

it("never converts a departed or renamed selected recipient into default delivery", () => {
  expect(resolveMentions("@Ada @Ada", members.slice(1), picks).invalid).toBe(true);
  expect(resolveMentions("@Ada", [{ participantId: "first", displayName: "Changed" }], picks.slice(0, 1)).invalid).toBe(true);
});

it("decorates persisted exact mentions while preserving Markdown and excluding code and links", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div"); document.body.append(host);
  const root = createRoot(host); cleanup = () => act(async () => root.unmount());
  const source = "**@Ada** and `@Ada` and [@Ada](https://example.com)";
  const mentions = [2, 14, 25].map(start => ({ ...members[0]!, start, end: start + 4 }));
  await act(async () => root.render(<ConversationRichText source={source} mentions={mentions} />));
  expect(host.querySelector("strong [data-mention-participant]")?.textContent).toBe("@Ada");
  expect(host.querySelectorAll("[data-mention-participant]")).toHaveLength(1);
  expect(host.querySelector("code")?.textContent).toBe("@Ada");
});

function state(): Snapshot {
  return { status: { ok: false }, settings: { ok: false }, team: { state: "ready", conversationId: "group", page: {
    conversation: { conversationId: "group", state: "open", mode: "discussion", activeAgentCount: 3 },
    participants: members.map(item => ({ ...item, kind: "agent", state: "active", assistant: { id: item.participantId } })),
    assistants: members.map(item => ({ id: item.participantId })), rounds: [],
  } }, view: { settings: { profile: { activeModelEndpointId: "model", endpoints: [{
    id: "model", protocol: { id: "fake" }, model: { operations: ["conversation"], inputModalities: ["text"], outputModalities: ["text"] },
  }] } } } } as unknown as Snapshot;
}

async function composer() {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div"); document.body.append(host);
  const root = createRoot(host); cleanup = () => act(async () => root.unmount());
  const drafts = new Map();
  const dispatch = vi.fn<DispatchActionResult>(async () => undefined);
  await act(async () => root.render(<TeamComposer snapshot={state()} drafts={drafts} dispatch={dispatch} onOpenModels={vi.fn()} />));
  const input = host.querySelector("textarea")!;
  async function type(text: string) {
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input, text);
      input.setSelectionRange(text.length, text.length);
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.focus(); input.dispatchEvent(new Event("select", { bubbles: true }));
    });
  }
  async function key(key: string, extra: KeyboardEventInit = {}) {
    await act(async () => input.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, ...extra })));
  }
  return { host, input, type, key, dispatch, drafts };
}

it("supports keyboard selection and submits occurrence IDs without changing text", async () => {
  const c = await composer();
  await c.type("@Ad");
  expect(c.host.querySelectorAll('[role="option"]')).toHaveLength(2);
  await c.key("ArrowDown"); await c.key("Tab");
  expect(c.input.value).toBe("@Ada ");
  expect(c.dispatch).not.toHaveBeenCalled();
  await c.key("Enter");
  expect(c.dispatch).toHaveBeenCalledOnce();
  expect(c.dispatch.mock.calls[0]?.[0]).toMatchObject({ type: "submit-team-round", input: {
    text: "@Ada ", targetParticipantIds: ["second"], mentions: [{ start: 0, end: 4, participantId: "second", displayName: "Ada" }],
  } });
});

it("does not adopt or submit while IME is composing and Escape closes suggestions", async () => {
  const c = await composer(); await c.type("@Ad");
  await c.key("Enter", { isComposing: true });
  expect(c.input.value).toBe("@Ad"); expect(c.dispatch).not.toHaveBeenCalled();
  await c.key("Escape");
  expect(c.host.querySelector('[role="listbox"]')).toBeNull();
  await c.key("Enter");
  expect(c.dispatch).toHaveBeenCalledOnce();
});

it("retains a failed submission's identity but creates a new identity after an edit", async () => {
  const c = await composer(); await c.type("Hello"); await c.key("Enter"); await c.key("Enter");
  const first = c.dispatch.mock.calls[0]?.[0];
  expect(c.dispatch.mock.calls[1]?.[0]).toEqual(first);
  await c.type("Hello again"); await c.key("Enter");
  const third = c.dispatch.mock.calls[2]?.[0];
  if (first?.type !== "submit-team-round" || third?.type !== "submit-team-round") throw new Error("Missing submit");
  expect(third.input.idempotencyKey).not.toBe(first.input.idempotencyKey);
});
