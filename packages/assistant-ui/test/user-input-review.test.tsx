// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";
import { AppLanguageProvider } from "../src/i18n/provider.js";
import { UserInputCard } from "../src/ui/composer/user-input.js";

it("reviews multiple answers before dispatch, preserves drafts and does not intercept typing", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div"); document.body.append(host);
  const root = createRoot(host), dispatch = vi.fn(async () => true), drafts = new Map();
  const request = { requestId: "scope", state: "pending" as const, questions: [
    { id: "first", question: "Choose scope", options: [{ id: "page", label: "Current page" }, { id: "all", label: "All pages" }] },
    { id: "second", question: "Choose priority", options: [{ id: "spacing", label: "Spacing" }, { id: "controls", label: "Controls" }] },
  ] };
  const render = (locale: "en" | "zh-CN") => <AppLanguageProvider locale={locale}><UserInputCard request={request} sessionId="session" dispatch={dispatch} drafts={drafts} onStop={vi.fn()}/></AppLanguageProvider>;
  const press = async (node: Element, key: string) => act(async () => node.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })));
  const submit = async () => act(async () => host.querySelector<HTMLButtonElement>('button[type="submit"]')!.click());
  try {
    await act(async () => root.render(render("en")));
    await press(host.querySelector("h2")!, "2");
    expect(host.querySelector<HTMLInputElement>('input[value="all"]')!.checked).toBe(true);
    await press(host.querySelector("textarea")!, "1");
    expect(host.querySelector<HTMLInputElement>('input[value="all"]')!.checked).toBe(true);
    await submit();
    await press(host.querySelector("h2")!, "1");
    await submit();
    expect(dispatch).not.toHaveBeenCalled();
    expect(host.querySelector("[data-ui-question-review]")?.textContent).toContain("All pages");
    await act(async () => root.render(render("zh-CN")));
    expect(host.querySelector("h2")?.textContent).toBe("核对回答");
    await act(async () => host.querySelector<HTMLButtonElement>("[data-ui-question-review] button")!.click());
    expect(host.querySelector<HTMLInputElement>('input[value="all"]')!.checked).toBe(true);
    await submit(); await submit();
    expect(dispatch).not.toHaveBeenCalled();
    await submit();
    expect(dispatch).toHaveBeenCalledExactlyOnceWith({ type: "answer-conversation-question", input: { sessionId: "session", requestId: "scope", response: { status: "answered", answers: [{ questionId: "first", optionId: "all" }, { questionId: "second", optionId: "spacing" }] } } });
    expect(drafts.size).toBe(0);
  } finally { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); }
});
