// @vitest-environment happy-dom
import { act, StrictMode, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import type { Snapshot } from "../src/application/model.js";
import type { Client, NavigationSession } from "../src/client/contracts.js";
import { AppLanguageProvider } from "../src/i18n/provider.js";
import { ArchivedSection } from "../src/ui/settings/archived.js";

let root: Root;
const snapshot = { view: { archivedSessions: [] } } as unknown as Snapshot;
const client = {} as Client;
const dispatch = vi.fn(async () => true);
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(window, "matchMedia").mockImplementation(query => ({ matches: query === "(prefers-reduced-motion: reduce)", addEventListener: vi.fn(), removeEventListener: vi.fn() }) as unknown as MediaQueryList);
  root = createRoot(document.body.appendChild(document.createElement("div"))); dispatch.mockClear();
});
afterEach(async () => { await act(async () => root.unmount()); document.body.replaceChildren(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
const row = (sessionId = "one", extra: Partial<NavigationSession> = {}): NavigationSession => ({ sessionId, label: `Conversation ${sessionId}`, kind: "conversation", status: "archived", revision: 3, updatedAt: 1_789_000_000_000, ...extra } as NavigationSession);
async function render(rows: readonly NavigationSession[], props: Partial<ComponentProps<typeof ArchivedSection>> = {}, locale: "en" | "zh-CN" = "en") {
  await act(async () => root.render(<StrictMode><AppLanguageProvider locale={locale}><ArchivedSection client={client} snapshot={snapshot}
    sessionNavigation={{ sessions: [], archived: rows, startNew: () => {} }} dispatch={dispatch} {...props}/></AppLanguageProvider></StrictMode>));
}
function required<T extends HTMLElement = HTMLElement>(selector: string): T { const node = document.querySelector<T>(selector); if (!node) throw new Error(`Missing ${selector}`); return node; }
function button(id = "one") { return required<HTMLButtonElement>(`[data-ui-archive-restore="${id}"]`); }
function deferred<T>() { let resolve!: (result: T) => void; let reject!: (reason: unknown) => void; const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; }

it("restores directly with the displayed revision and fences repeated activation", async () => {
  const held = deferred<boolean>();
  const restore = vi.fn(() => held.promise);
  await render([row()], { dispatch: restore });
  expect(document.querySelector('[data-ui-session-menu-trigger]')).toBeNull();
  await act(async () => { button().click(); button().click(); });
  expect(restore).toHaveBeenCalledExactlyOnceWith({ type: "restore-session", input: { sessionId: "one", expectedRevision: 3 } });
  expect(button().disabled).toBe(true);
  await act(async () => held.resolve(false));
  expect(required('[role="alert"]').textContent).toContain("could not be restored");
  expect(button().disabled).toBe(false);
  await render([row("one", { revision: 4 })], { dispatch: restore });
  await act(async () => button().click());
  expect(restore).toHaveBeenLastCalledWith({ type: "restore-session", input: { sessionId: "one", expectedRevision: 4 } });
});

it("isolates matching session ids by their owning Client and suppresses late failures", async () => {
  const held = deferred<boolean>(), first = vi.fn(() => held.promise), second = vi.fn(async () => true);
  const navigation = (key: string, target: typeof first | typeof second) => ({ key, locationLabel: key, unavailable: false, select: () => {}, dispatch: target });
  await render([row("one", { navigation: navigation("server-a:one", first) }), row("one", { navigation: navigation("server-b:one", second) })]);
  const buttons = document.querySelectorAll<HTMLButtonElement>('[data-ui-archive-restore]');
  await act(async () => { buttons[0]!.click(); buttons[1]!.click(); });
  expect(first).toHaveBeenCalledTimes(1); expect(second).toHaveBeenCalledTimes(1); expect(dispatch).not.toHaveBeenCalled();
  await render([row("one", { navigation: navigation("server-b:one", second) })]);
  await act(async () => held.reject(new Error("stale server secret")));
  expect(document.querySelector('[role="alert"]')).toBeNull();
  expect(button().disabled).toBe(false);
});

it("resets the pending owner when its dispatch Client changes, even for the same session id", async () => {
  const held = deferred<boolean>(), first = vi.fn(() => held.promise), second = vi.fn(async () => true);
  await render([row()], { dispatch: first });
  await act(async () => button().click());
  await render([row()], { dispatch: second, client: {} as Client });
  expect(button().disabled).toBe(false);
  await act(async () => held.resolve(false));
  expect(document.querySelector('[role="alert"]')).toBeNull();
  await act(async () => button().click());
  expect(second).toHaveBeenCalledTimes(1);
});

it("returns keyboard focus to the next restore action, then search when the list empties", async () => {
  await render([row(), row("two")]);
  button().focus();
  await render([row("two")]);
  expect(document.activeElement).toBe(button("two"));
  await render([]);
  expect(document.activeElement).toBe(required('input[type="search"]'));
  expect(document.querySelector('[data-ui-archived-sessions]')).toBeNull();
});

it("revokes a removed row immediately while retaining only its inert exit presentation", async () => {
  vi.mocked(window.matchMedia).mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() } as unknown as MediaQueryList);
  vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  const exits: ReturnType<typeof deferred<void>>[] = [];
  vi.spyOn(HTMLElement.prototype, "animate").mockImplementation((_frames, _options) => {
    const result = deferred<void>();
    if (Array.isArray(_frames) && _frames.some(frame => "height" in frame)) exits.push(result);
    return { cancel: vi.fn(), finished: result.promise } as unknown as Animation;
  });
  const one = row(), two = row("two");
  await render([one, two]); const removed = button(); removed.focus();
  await render([two]);
  const presentation = removed.closest("li")!;
  expect(presentation.hasAttribute("inert")).toBe(true);
  expect(presentation.getAttribute("aria-hidden")).toBe("true");
  expect(removed.disabled).toBe(true);
  expect(document.querySelector('[data-ui-archive-restore="one"]')).toBeNull();
  await act(async () => removed.click()); expect(dispatch).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(button("two"));
  expect(exits).toHaveLength(1);
  await act(async () => exits[0]!.resolve());
  expect(presentation.isConnected).toBe(false);
  expect(document.activeElement).toBe(button("two"));
});

it("preserves search focus, localizes feedback and never renders a raw restore error", async () => {
  const held = deferred<boolean>(), restore = vi.fn(() => held.promise);
  await render([row()], { dispatch: restore });
  await act(async () => button().click());
  const search = required<HTMLInputElement>('input[type="search"]'); search.focus();
  await render([row()], { dispatch: restore }, "zh-CN");
  expect(button().disabled).toBe(true);
  await act(async () => held.reject(new Error("credential=not-for-display")));
  expect(required('[role="alert"]').textContent).toBe("未能恢复对话，请重试。");
  expect(document.body.textContent).not.toContain("not-for-display");
  expect(document.activeElement).toBe(search);
});

it("keeps an unavailable Client read-only and omits invalid date evidence", async () => {
  const restore = vi.fn(async () => true);
  await render([row("one", { updatedAt: Number.NaN, navigation: { key: "offline:one", unavailable: true, dispatch: restore, select: () => {} } })]);
  await act(async () => button().click());
  expect(button().disabled).toBe(true); expect(restore).not.toHaveBeenCalled();
  expect(document.querySelector('time')).toBeNull();
});

it("retains in-flight feedback across ordinary shell dispatch renders", async () => {
  const held = deferred<boolean>(), restore = vi.fn((_action: import("../src/application/model.js").Action) => held.promise);
  await render([row()], { dispatch: action => restore(action) });
  await act(async () => button().click());
  await render([row()], { dispatch: action => restore(action) });
  expect(button().disabled).toBe(true);
  await act(async () => button().click());
  expect(restore).toHaveBeenCalledTimes(1);
  await act(async () => held.resolve(false));
  expect(required('[role="alert"]').textContent).toContain("could not be restored");
});

it("retires feedback on reconnect to the same location and session", async () => {
  const held = deferred<boolean>(), first = vi.fn(() => held.promise), second = vi.fn(async () => true);
  const navigation = (generation: number, target: typeof first | typeof second) => ({ key: "same-location:one", generation, unavailable: false, select: () => {}, dispatch: target });
  await render([row("one", { navigation: navigation(1, first) })]);
  await act(async () => button().click());
  await render([row("one", { navigation: navigation(2, second) })]);
  expect(button().disabled).toBe(false);
  await act(async () => held.resolve(false));
  expect(document.querySelector('[role="alert"]')).toBeNull();
  await act(async () => button().click());
  expect(second).toHaveBeenCalledTimes(1);
});
