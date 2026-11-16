// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import type { ConversationHistoryRow } from "../src/application/model.js";
import { ConversationMap } from "../src/ui/conversation/conversation-map.js";

let root: Root, main: HTMLDivElement, viewport: HTMLDivElement, content: HTMLDivElement, host: HTMLDivElement;
const navigate = vi.fn(), reveal = vi.fn();
function rows(ids = ["a", "b", "c", "d"]): ConversationHistoryRow[] {
  return ids.map(id => ({ id, kind: "message", role: "user", status: "completed", createdAt: 1, updatedAt: 1,
    capabilityRequests: [], parts: [{ key: id, type: "text", text: `Question ${id}` }] }));
}
const render = (items: ConversationHistoryRow[], virtual = true) => act(async () => root.render(<ConversationMap rows={items}
  viewportRef={{ current: viewport }} contentRef={{ current: content }} navigate={navigate} {...(virtual ? { navigateRow: reveal } : {})}/>));
const marker = (id: string) => main.querySelector<HTMLButtonElement>(`[data-ui-map-row="${id}"]`)!;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); navigate.mockReset(); reveal.mockReset();
  main = document.createElement("div"); main.dataset.uiConversationMain = ""; document.body.append(main);
  viewport = document.createElement("div"); content = document.createElement("div"); host = document.createElement("div");
  main.append(viewport); viewport.append(content, host); root = createRoot(host);
  Object.defineProperties(viewport, { scrollHeight: { value: 2000 }, clientHeight: { value: 500 } });
});
afterEach(async () => { await act(async () => root.unmount()); main.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
it("keeps a stable keyboard stop across history updates and can dismiss a focused preview before revealing an absent row", async () => {
  await render(rows());
  expect(main.querySelector('[data-ui-conversation-map]')?.parentElement).toBe(main);
  await act(async () => marker("c").focus());
  expect(marker("c").getAttribute("tabindex")).toBe("0");
  await render(rows(["new", "a", "b", "c", "d"]));
  expect(document.activeElement).toBe(marker("c")); expect(marker("c").getAttribute("tabindex")).toBe("0");
  await act(async () => marker("c").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
  expect(main.querySelector('[role="tooltip"][aria-hidden="false"]')).toBeNull(); expect(marker("c").hasAttribute("aria-describedby")).toBe(false);
  await act(async () => marker("c").click());
  expect(reveal).toHaveBeenCalledExactlyOnceWith("c"); expect(navigate).not.toHaveBeenCalled();
  await render(rows(["new", "a", "b"]));
  expect(main.querySelectorAll('button[tabindex="0"]')).toHaveLength(1);
});
it("uses Home, End and arrow keys without executing navigation and preserves the existing local row scroll owner", async () => {
  const target = document.createElement("article"); target.dataset.uiConversationRow = "b"; content.append(target);
  await render(rows(), false);
  await act(async () => marker("a").focus());
  for (const [key, id] of [["End", "d"], ["ArrowUp", "c"], ["Home", "a"], ["ArrowRight", "b"]] as const) {
    await act(async () => document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })));
    expect(document.activeElement).toBe(marker(id));
  }
  expect(navigate).not.toHaveBeenCalled(); expect(reveal).not.toHaveBeenCalled();
  await act(async () => marker("b").click()); expect(navigate).toHaveBeenCalledExactlyOnceWith(target);
  await render(rows(["a", "b"])); expect(main.querySelector('[data-ui-conversation-map]')).toBeNull();
});
