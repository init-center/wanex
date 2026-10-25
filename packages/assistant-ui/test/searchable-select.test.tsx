// @vitest-environment happy-dom
import { act, useRef, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { ModelSelect } from "../src/ui/settings/model-select.js";
import { useFocusBoundary } from "../src/ui/shared/focus-boundary.js";

let root: Root;
const changed = vi.fn();
const submitted = vi.fn();
const choices = [{ value: "model-a", label: "Alpha · model-a" }, { value: "model-b", label: "Beta · model-b" }];
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById("root")!);
  changed.mockClear(); submitted.mockClear();
});
afterEach(async () => { await act(async () => root.unmount()); vi.unstubAllGlobals(); document.body.replaceChildren(); });
function Fixture({ disabled = false, chinese = false }: { disabled?: boolean; chinese?: boolean }) {
  const [value, setValue] = useState("model-a");
  return <form onSubmit={event => { event.preventDefault(); submitted(); }}>
    <ModelSelect name="conversationModelId" label={chinese ? "模型" : "Model"} options={choices}
      value={value} placeholder={chinese ? "选择模型" : "Choose a model"}
      searchLabel={chinese ? "搜索模型" : "Search models"} emptyLabel={chinese ? "没有匹配的模型" : "No matching models"}
      disabled={disabled} onValueChange={next => { changed(next); setValue(next); }} />
    <button type="submit">Save</button>
  </form>;
}
function el<T extends Element = HTMLElement>(selector: string): T {
  const node = document.querySelector(selector); if (!node) throw new Error(`Missing ${selector}`); return node as T;
}
async function render(props: { disabled?: boolean; chinese?: boolean } = {}) { await act(async () => root.render(<Fixture {...props} />)); }
async function open() { await act(async () => el<HTMLButtonElement>('[data-ui-select]').click()); }
async function search(value: string) {
  await act(async () => {
    const node = el<HTMLInputElement>('[data-ui-model-search]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(node, value);
    node.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function key(value: string, extra: KeyboardEventInit = {}) {
  let event!: KeyboardEvent;
  await act(async () => {
    event = new KeyboardEvent("keydown", { key: value, bubbles: true, cancelable: true, ...extra });
    el('[data-ui-model-search]').dispatchEvent(event);
  });
  return event;
}

it("keeps search inside the popup, filters names and IDs and submits only the selected ID", async () => {
  await render(); expect(el('[data-ui-model-search]').closest('[hidden]')).not.toBeNull();
  await open(); await search(" BETA ");
  expect(document.querySelector('[data-ui-select-option="model-a"]')).toBeNull();
  expect(el('[data-ui-select-option="model-b"]').textContent).toContain("Beta");
  expect(new FormData(el<HTMLFormElement>("form")).getAll("conversationModelId")).toEqual(["model-a"]);
  expect(changed).not.toHaveBeenCalled();
  await act(async () => el<HTMLDivElement>('[data-ui-select-option="model-b"]').click());
  expect(changed).toHaveBeenCalledExactlyOnceWith("model-b");
  expect(new FormData(el<HTMLFormElement>("form")).getAll("conversationModelId")).toEqual(["model-b"]);
  expect(submitted).not.toHaveBeenCalled();
  expect(el('[data-ui-model-search]').closest('[hidden]')).not.toBeNull();
});

it("selects with arrows and Enter without submitting the form", async () => {
  await render(); await open(); await search("model-b");
  await key("ArrowDown"); await key("Enter");
  expect(changed).toHaveBeenCalledExactlyOnceWith("model-b");
  expect(submitted).not.toHaveBeenCalled();
  expect(el('[data-ui-select]').getAttribute("aria-expanded")).toBe("false");
});

it("does not clear the selection or submit when a search has no results", async () => {
  await render(); await open(); await search("missing");
  expect(document.body.textContent).toContain("No matching models");
  expect(document.querySelectorAll('[role="option"]').length).toBe(0);
  const input = el<HTMLInputElement>('[data-ui-model-search]'); input.focus();
  const event = await key("Enter"); expect(event.defaultPrevented).toBe(true);
  expect(document.activeElement).toBe(input);
  expect(el('[data-ui-select]').getAttribute("aria-expanded")).toBe("true");
  expect(changed).not.toHaveBeenCalled(); expect(submitted).not.toHaveBeenCalled();
  expect(new FormData(el<HTMLFormElement>("form")).get("conversationModelId")).toBe("model-a");
});

it("preserves open search DOM, focus, query and selected ID through locale changes", async () => {
  await render(); await open(); await search("beta");
  const input = el<HTMLInputElement>('[data-ui-model-search]'); input.focus();
  await render({ chinese: true });
  expect(el('[data-ui-model-search]')).toBe(input); expect(document.activeElement).toBe(input);
  expect(input.value).toBe("beta"); expect(input.placeholder).toBe("搜索模型");
  expect(el('[data-ui-select]').getAttribute("aria-label")).toBe("模型");
  expect(new FormData(el<HTMLFormElement>("form")).get("conversationModelId")).toBe("model-a");
  expect(changed).not.toHaveBeenCalled();
});

it("closes on Escape without changing selection, and reopens with a fresh search", async () => {
  await render(); await open(); await search("beta"); await key("Escape");
  expect(el('[data-ui-select]').getAttribute("aria-expanded")).toBe("false");
  expect(document.activeElement).toBe(el('[data-ui-select]'));
  expect(changed).not.toHaveBeenCalled(); await open();
  expect(el<HTMLInputElement>('[data-ui-model-search]').value).toBe("");
  expect(document.querySelectorAll('[role="option"]').length).toBe(2);
});

it("closes and prevents reopening while disabled, without changing the value", async () => {
  await render(); await open(); await search("beta"); await render({ disabled: true });
  expect(el('[data-ui-model-search]').closest('[hidden]')).not.toBeNull();
  expect(el<HTMLButtonElement>('[data-ui-select]').disabled).toBe(true);
  await render(); expect(el('[data-ui-select]').getAttribute("aria-expanded")).toBe("false");
  expect(changed).not.toHaveBeenCalled();
});

it.each([{ isComposing: true, keyCode: 13 }, { isComposing: false, keyCode: 229 }])("does not select during IME confirmation (%o)", async composing => {
  await render(); await open(); await search("beta"); await key("ArrowDown");
  await act(async () => el('[data-ui-model-search]').dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true })));
  await key("Enter", composing);
  expect(changed).not.toHaveBeenCalled(); expect(submitted).not.toHaveBeenCalled();
  expect(el('[data-ui-select]').getAttribute("aria-expanded")).toBe("true");
});

it("mounts within the Settings focus owner and leaves popup Tab navigation to the Combobox", async () => {
  const outerKey = vi.fn();
  function SettingsBoundary() {
    const container = useRef<HTMLElement>(null);
    const returnFocus = useRef<HTMLElement>(null);
    const boundary = useFocusBoundary({ active: true, containerRef: container, returnFocusRef: returnFocus,
      initialFocusSelector: '[data-initial]' });
    return <section ref={container} data-ui-settings-panel onKeyDown={event => { outerKey(event.key); boundary.handleKeyDown(event); }}>
      <button data-initial>Back</button><Fixture /><button>Last</button>
    </section>;
  }
  await act(async () => { root.render(<SettingsBoundary />); await new Promise(resolve => requestAnimationFrame(resolve)); });
  await open();
  const input = el<HTMLInputElement>('[data-ui-model-search]'); input.focus();
  expect(input.closest('[data-ui-settings-panel]')).toBe(el('[data-ui-settings-panel]'));
  outerKey.mockClear();
  await key("Tab");
  expect(outerKey).not.toHaveBeenCalled();
  expect(document.activeElement?.textContent).not.toBe("Back");
});
