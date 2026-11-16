// @vitest-environment happy-dom
import { act, createElement, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { AppProps, Client } from "@wanex/assistant-ui/client";
import { ProductRenderer } from "../src/renderer/product.js";
import { ConnectionsSection } from "../src/renderer/server/connections.js";
import { DesktopLanguageProvider } from "../src/renderer/i18n.js";
import { AppLanguageProvider } from "@wanex/assistant-ui/client";
import type { AppLocale } from "@wanex/assistant-ui/localization";

const mounts = vi.hoisted(() => ({ count: 0 }));
vi.mock("@wanex/assistant-ui/client", async (original) => ({
  ...await original<typeof import("@wanex/assistant-ui/client")>(),
  App: ({ onLanguageChange, composerContext }: AppProps) => {
    useLayoutEffect(() => { mounts.count += 1; }, []);
    return createElement(AppLanguageProvider, { locale: "en", children: createElement("div", {}, composerContext,
      ...(["en", "zh-CN"] as const).map((locale) => createElement("button", {
        key: locale, "data-test-locale": locale, onClick: () => onLanguageChange?.(locale),
      }, locale))) });
  },
}));

let root: Root | undefined;
beforeEach(() => { vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); mounts.count = 0; });
afterEach(async () => {
  await act(async () => root?.unmount()); root = undefined;
  document.body.replaceChildren(); document.documentElement.lang = "";
  vi.restoreAllMocks(); vi.unstubAllGlobals();
});

describe("Desktop bilingual renderer", () => {
  it("synchronizes root/document/native display without replacing the Assistant client", async () => {
    const client = {} as Client;
    const createLocalAssistantClient = vi.fn(() => client);
    const setDisplayLocale = vi.fn(async () => {});
    const host = document.createElement("div"); document.body.append(host); root = createRoot(host);
    await act(async () => root!.render(createElement(ProductRenderer, {
      createLocalAssistantClient, assistantLocationClient: undefined, serverProfileClient: undefined,
      initialLocale: "en", clientLanguages: ["en-US"],
      localizationClient: { readState: async () => ({ locale: "en" as const, clientLanguages: ["en-US"] }), setDisplayLocale },
      onLanguageChange: (locale: AppLocale) => { document.documentElement.lang = locale; host.lang = locale; },
    })));
    const renderer = required<HTMLElement>("[data-ui-product-renderer]");
    const chip = required<HTMLElement>("[data-ui-assistant-location-control]");
    expect(chip.textContent).toBe("This computer");
    await click('[data-test-locale="zh-CN"]');
    expect(required("[data-ui-product-renderer]")).toBe(renderer);
    expect(required("[data-ui-assistant-location-control]")).toBe(chip);
    expect(renderer.lang).toBe("zh-CN"); expect(document.documentElement.lang).toBe("zh-CN");
    expect(host.lang).toBe("zh-CN");
    expect(chip.textContent).toBe("本机");
    expect(chip.getAttribute("aria-label")).toBe("对话运行位置");
    expect(setDisplayLocale).toHaveBeenCalledExactlyOnceWith("zh-CN");
    expect(createLocalAssistantClient).toHaveBeenCalledTimes(1); expect(mounts.count).toBe(1);
  });

  it("updates an existing readback failure without replaying the write, losing the draft or changing focus", async () => {
    const saveProfile = vi.fn(async () => profile);
    const listProfiles = vi.fn(async () => { throw new Error("opaque diagnostic /path/原文"); });
    const client = { listProfiles, saveProfile, removeProfile: vi.fn(async () => {}) };
    const host = document.createElement("div"); document.body.append(host); root = createRoot(host);
    const props = { client, profiles: [profile], loading: false, loadError: undefined, onProfilesChanged: vi.fn(), onPendingChange: vi.fn() };
    const render = async (locale: AppLocale) => act(async () => root!.render(createElement(DesktopLanguageProvider, {
      locale, children: createElement(ConnectionsSection, props),
    })));
    await render("en"); await click('[data-ui-server-profile-action="edit"]');
    const name = required<HTMLInputElement>('[data-ui-server-profile-field="name"]');
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(name, "User draft 中文");
      name.dispatchEvent(new Event("input", { bubbles: true })); name.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await act(async () => required<HTMLFormElement>("[data-ui-server-profile-form]").requestSubmit());
    expect(required('[role="alert"]').textContent).toContain("Server updated");
    const focused = document.activeElement;
    await render("zh-CN");
    expect(required('[role="alert"]').textContent).toContain("服务器已更新，但无法刷新连接：opaque diagnostic /path/原文");
    expect(required('[role="alert"]').textContent).toContain("刷新连接");
    expect(document.activeElement).toBe(focused);
    expect(required<HTMLInputElement>('[data-ui-server-profile-field="name"]')).toBe(name);
    expect(name.value).toBe("User draft 中文");
    expect(required<HTMLInputElement>('[data-ui-server-profile-field="profile-id"]').value).toBe("office");
    expect(saveProfile).toHaveBeenCalledTimes(1); expect(listProfiles).toHaveBeenCalledTimes(1);
    expect(client.removeProfile).not.toHaveBeenCalled();
  });

  it("keeps separate Product roots independent and leaves document language to bootstrap", async () => {
    const host = document.createElement("div"); document.body.append(host); root = createRoot(host);
    const clients = [vi.fn(() => ({} as Client)), vi.fn(() => ({} as Client))];
    await act(async () => root!.render(createElement("div", {},
      ...(["en", "zh-CN"] as const).map((initialLocale, index) => createElement(ProductRenderer, {
        key: index, createLocalAssistantClient: clients[index]!, assistantLocationClient: undefined,
        serverProfileClient: undefined, initialLocale, clientLanguages: ["en-US"],
      })),
    )));
    const renderers = [...document.querySelectorAll<HTMLElement>("[data-ui-product-renderer]")];
    expect(renderers.map((renderer) => renderer.lang)).toEqual(["en", "zh-CN"]);
    await act(async () => renderers[1]!.querySelector<HTMLButtonElement>('[data-test-locale="en"]')!.click());
    expect(renderers.map((renderer) => renderer.lang)).toEqual(["en", "en"]);
    await act(async () => renderers[0]!.querySelector<HTMLButtonElement>('[data-test-locale="zh-CN"]')!.click());
    expect(renderers.map((renderer) => renderer.lang)).toEqual(["zh-CN", "en"]);
    expect(document.documentElement.lang).toBe("");
    expect(clients.map((client) => client.mock.calls.length)).toEqual([1, 1]);
    expect(mounts.count).toBe(2);
  });
});

async function click(selector: string): Promise<void> {
  if (['[data-ui-server-profile-action="edit"]', '[data-ui-server-profile-action="remove"]'].includes(selector) && !document.querySelector(selector)) {
    await act(async () => required<HTMLButtonElement>('[data-ui-server-profile-action="more"]').click());
  } await act(async () => required<HTMLButtonElement>(selector).click()); }
function required<T extends Element = Element>(selector: string): T {
  const value = document.querySelector<T>(selector); if (!value) throw new Error(`Missing ${selector}`); return value;
}
const profile = { profileId: "office", name: "Office", serverUrl: "https://office.example/", credentialConfigured: true, createdAt: 1, updatedAt: 1 };
