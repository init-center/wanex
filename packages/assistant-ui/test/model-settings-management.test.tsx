// @vitest-environment happy-dom
import { createHash } from "node:crypto";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import type { Client, Provider, ProviderList, ProviderConnectionMutationResult } from "../src/client/contracts.js";
import type { Snapshot } from "../src/application/model.js";
import { createAppI18n } from "../src/i18n/instance.js";
import { ModelsSection } from "../src/ui/settings/models.js";
let root: Root;
beforeEach(() => { vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); document.body.innerHTML = '<div id="root"></div>'; root = createRoot(document.getElementById("root")!); });
afterEach(async () => { await act(async () => root.unmount()); vi.unstubAllGlobals(); vi.restoreAllMocks(); document.body.replaceChildren(); });
function provider(id: "openai" | "deepseek", active: boolean): Provider { return { connectionId: id, providerId: id, presetId: id, active, credentialConfigured: true, endpoints: [], inventory: { connectionId: id, connectionRevision: 2, modelsDigest: "saved-digest", models: [] } }; }
function list(providers: readonly Provider[]): ProviderList { return { kind: "assistant-host.configured-provider-list", providers }; }
function client(providers: readonly Provider[], overrides: Partial<Client> = {}): Client { return { readSnapshot: vi.fn(), dispatchAction: vi.fn(), listProviders: vi.fn(async () => list(providers)), configureProviderConnection: vi.fn(), removeProvider: vi.fn(), ...overrides }; }
async function mount(owner: Client, locale: "en" | "zh-CN" = "en") {
  const i18n = createAppI18n(locale), onSnapshot = vi.fn();
  const render = async (next: Client) => act(async () => root.render(<I18nextProvider i18n={i18n}><ModelsSection client={next} onSnapshot={onSnapshot} onError={vi.fn()}/></I18nextProvider>));
  await render(owner); return { render, onSnapshot, i18n, language: async (next: "en" | "zh-CN") => act(async () => { await i18n.changeLanguage(next); }) };
}
function el<T extends Element = HTMLElement>(selector: string): T { const node = document.querySelector(selector); if (!node) throw new Error(`Missing ${selector}`); return node as T; }
async function click(selector: string) { await act(async () => el<HTMLButtonElement>(selector).click()); }
async function input(name: string, value: string) { const node = el<HTMLInputElement>(`input[name="${name}"]`); await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(node, value); node.dispatchEvent(new Event("input", { bubbles: true })); }); }
async function menu(name: string) { await act(async () => { const trigger = el<HTMLButtonElement>('[data-ui-provider-menu]'); trigger.focus(); trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })); }); await act(async () => { const item = [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(node => node.textContent === name); if (!item) throw new Error(`Missing ${name}`); item.click(); }); }
function expectNoMutations(owner: Client) { expect(owner.configureProviderConnection).not.toHaveBeenCalled(); expect(owner.removeProvider).not.toHaveBeenCalled(); expect(owner.dispatchAction).not.toHaveBeenCalled(); }
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; }
it.each(["en", "zh-CN"] as const)("uses one bundled decorative brand mark per identity with readable provider names in %s", async locale => {
  const base = provider("openai", false);
  const configured: Provider[] = [base,
    { ...base, connectionId: "anthropic", providerId: "anthropic", presetId: "anthropic" },
    provider("deepseek", false),
    { ...base, connectionId: "custom", providerId: "custom", presetId: "openai-compatible" },
    { connectionId: "unknown", providerId: "Unknown service", active: false, credentialConfigured: true, endpoints: base.endpoints },
  ];
  const owner = client(configured), mounted = await mount(owner, locale);
  const hashes: Record<string, string> = {
    openai: "a595df6b423920c67a7f8f73c063e4bfb72d415948097b6cac063a2366bb5186",
    anthropic: "e833fdfa7e7187a86a05b870925067556a506dcd4239089aed73e1e58c9366a3",
    deepseek: "8f9443e351b6dacce71871790201b799d92e8bf96a45ef79aeb5e9bf4db423e2",
  };
  const cases = [["openai", "openai", "OpenAI"], ["anthropic", "anthropic", "Anthropic"],
    ["deepseek", "deepseek", "DeepSeek"], ["custom", "custom", mounted.i18n.t("customProvider", { ns: "settings" })],
    ["unknown", "custom", "Unknown service"]] as const;
  for (const [id, mark, name] of cases) {
    await click(`[data-ui-provider-select="${id}"]`);
    const row = el(`[data-ui-provider-select="${id}"]`);
    const detail = el(`[data-ui-provider-details="${id}"]`);
    expect(row.querySelector("strong")?.textContent).toBe(name);
    expect(detail.getAttribute("aria-label")).toBe(name);
    expect(detail.closest('[aria-hidden="true"]')).toBeNull();
    for (const identity of [row]) {
      expect(identity.querySelectorAll("svg[data-ui-provider-mark]")).toHaveLength(1);
      const svg = identity.querySelector("svg[data-ui-provider-mark]")!;
      expect(svg.getAttribute("data-ui-provider-mark")).toBe(mark);
      expect(svg.getAttribute("aria-hidden")).toBe("true");
      expect(svg.getAttribute("focusable")).toBe("false");
      expect(svg.hasAttribute("tabindex")).toBe(false);
      expect(svg.querySelector("title, image, use")).toBeNull();
      expect(svg.getAttribute("width")).toBe("20");
      expect(svg.getAttribute("height")).toBe("20");
      if (mark === "custom") expect(svg.getAttribute("data-ui-icon")).toBe("ProviderEndpoint");
      else {
        expect(svg.querySelectorAll("path")).toHaveLength(1);
        expect(svg.getAttribute("fill")).toBe("currentColor");
        expect(svg.getAttribute("fill-rule")).toBe("evenodd");
        expect(svg.getAttribute("viewBox")).toBe("0 0 24 24");
        // Reconstruct the pinned upstream SVG wrapper to detect any geometry drift.
        const original = `<svg fill="currentColor" fill-rule="evenodd" height="1em" style="flex:none;line-height:1" viewBox="0 0 24 24" width="1em" xmlns="http://www.w3.org/2000/svg"><title>${name}</title><path d="${svg.querySelector("path")!.getAttribute("d")}"></path></svg>`;
        expect(createHash("sha256").update(original).digest("hex")).toBe(hashes[mark]);
      }
    }
  }
  expect(document.querySelector("[data-ui-icon=Cloud]")).toBeNull();
  expectNoMutations(owner);
});


it.each(["en", "zh-CN"] as const)("preserves a dirty modal and nested confirmation through locale changes (%s)", async locale => {
  const owner = client([provider("openai", true)]), mounted = await mount(owner, locale);
  await menu(locale === "en" ? "Change API key" : "更换密钥"); await input("credential", "private-draft");
  const field = el<HTMLInputElement>('[name="credential"]'), form = el('[data-ui-provider-form]');
  await act(async () => field.focus()); await mounted.language(locale === "en" ? "zh-CN" : "en");
  expect(el('[name="credential"]')).toBe(field); expect(document.activeElement).toBe(field); expect(field.value).toBe("private-draft");
  await click('[data-ui-editor-dialog] header button'); const prompt = el('[data-ui-settings-confirmation="provider-draft"]');
  await mounted.language(locale); expect(el('[data-ui-settings-confirmation="provider-draft"]')).toBe(prompt);
  await click('[data-ui-settings-cancel-action="provider-draft"]'); expect(el('[data-ui-provider-form]')).toBe(form); expect(field.value).toBe("private-draft"); expectNoMutations(owner);
});
it("retains the connection row, expansion and focus while refreshing its inventory", async () => {
  const pending = deferred<ProviderConnectionMutationResult>(); const owner = client([provider("openai", true)], { configureProviderConnection: vi.fn(() => pending.promise) });
  await mount(owner); await click('[data-ui-provider-select]'); const row = el('[data-ui-provider-select]');
  await menu("Refresh model list"); expect(owner.configureProviderConnection).toHaveBeenCalledExactlyOnceWith({ action: "refresh-models", connectionId: "openai", expectedModelsDigest: "saved-digest" });
  await act(async () => pending.resolve({ kind: "web.provider-mutated", providers: list([provider("openai", true)]), snapshot: {} as Snapshot }));
  expect(el('[data-ui-provider-select]')).toBe(row); expect(row.getAttribute("aria-expanded")).toBe("true"); expect(document.activeElement).toBe(el('[data-ui-provider-menu]'));
});
it("keeps failed removal in its modal and retries only the same explicit connection", async () => {
  let reject!: (error: Error) => void; const pending = new Promise<ProviderConnectionMutationResult>((_resolve, no) => { reject = no; });
  const removeProvider = vi.fn().mockImplementationOnce(() => pending).mockResolvedValue({ kind: "web.provider-mutated", providers: list([]), snapshot: {} as Snapshot });
  const owner = client([provider("openai", true)], { removeProvider }); await mount(owner); await menu("Disconnect");
  await click('[data-ui-settings-confirm-action="provider-remove"]'); await click('[data-ui-settings-confirm-action="provider-remove"]'); expect(removeProvider).toHaveBeenCalledTimes(1);
  await act(async () => reject(new Error("PRIVATE_FAILURE")));
  expect(el('[data-ui-settings-confirmation="provider-remove"] [role="alert"]').textContent).toContain("could not be confirmed"); expect(document.body.textContent).not.toContain("PRIVATE_FAILURE");
  await click('[data-ui-settings-confirm-action="provider-remove"]'); expect(removeProvider.mock.calls).toEqual([[{ connectionId: "openai" }], [{ connectionId: "openai" }]]);
  expect(document.querySelector('[data-ui-provider="openai"]')).toBeNull();
});
it("rejects late removal after replacing the Client", async () => {
  const pending = deferred<ProviderConnectionMutationResult>(), owner = client([provider("openai", true)], { removeProvider: vi.fn(() => pending.promise) });
  const mounted = await mount(owner); await menu("Disconnect"); await click('[data-ui-settings-confirm-action="provider-remove"]');
  const next = client([provider("deepseek", true)]); await mounted.render(next);
  await act(async () => pending.resolve({ kind: "web.provider-mutated", providers: list([]), snapshot: {} as Snapshot }));
  expect(document.querySelector('[data-ui-provider="deepseek"]')).not.toBeNull(); expect(mounted.onSnapshot).not.toHaveBeenCalled(); expect(next.configureProviderConnection).not.toHaveBeenCalled();
});
it("stops showing the loading placeholder when initial provider listing fails", async () => {
  const owner = client([], { listProviders: vi.fn(async () => { throw new Error("unreachable"); }) });
  await mount(owner);
  expect(document.querySelector("[data-ui-provider-load-error]")).not.toBeNull();
  expect(document.querySelector("[data-ui-provider-loading]")).toBeNull();
});
it("allows keyless test and connect when a loopback openai-compatible URL is typed manually", async () => {
  const discoverProviderModels = vi.fn(async () => ({ kind: "assistant-host.provider-model-list" as const, source: "provider" as const, models: [] }));
  const configureProviderConnection = vi.fn(async () => ({ kind: "web.provider-mutated" as const, providers: list([]), snapshot: {} as Snapshot }));
  const owner = client([], { discoverProviderModels, configureProviderConnection });
  await mount(owner);
  await click('[data-ui-action="add-provider"]');
  await click('[data-ui-provider-preset="openai-compatible"]');
  await input("baseUrl", "http://127.0.0.1:11434/v1");
  const credInput = el<HTMLInputElement>('input[name="credential"]');
  expect(credInput.required).toBe(false);
  const testButton = el<HTMLButtonElement>("[data-ui-provider-test]");
  expect(testButton.disabled).toBe(false);
  await click("[data-ui-provider-test]");
  expect(discoverProviderModels).toHaveBeenCalledExactlyOnceWith({
    presetId: "openai-compatible",
    baseUrl: "http://127.0.0.1:11434/v1",
    credential: "ollama",
  });
  await act(async () => {
    el<HTMLFormElement>("[data-ui-provider-form]").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  expect(configureProviderConnection).toHaveBeenCalledWith(
    expect.objectContaining({
      action: "connect",
      presetId: "openai-compatible",
      baseUrl: "http://127.0.0.1:11434/v1",
      credential: "ollama",
    }),
  );
});
