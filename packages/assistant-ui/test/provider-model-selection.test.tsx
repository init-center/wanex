import { disclosureOpen, setDisclosureOpen } from "./support/disclosure.js";
// @vitest-environment happy-dom
import { act, startTransition, Suspense, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import type { Client, Provider, ProviderList, ProviderModelList, ModelCatalogReadResult } from "../src/client/contracts.js";
import type { Snapshot } from "../src/application/model.js";
import { ProviderModelDiscoveryError } from "../src/client/model-discovery.js";
import { createAppI18n } from "../src/i18n/instance.js";
import { ModelsSection } from "../src/ui/settings/models.js";
import { chooseOption } from "./support/select.js";

let root: Root;
beforeEach(() => { vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); document.body.innerHTML = '<div id="root"></div>'; root = createRoot(document.getElementById("root")!); });
afterEach(async () => { await act(async () => root.unmount()); vi.unstubAllGlobals(); vi.restoreAllMocks(); document.body.replaceChildren(); });
const empty: ProviderList = { kind: "assistant-host.configured-provider-list", providers: [] };
const catalog = (suggestions: ModelCatalogReadResult["suggestions"] = { openai: ["model-a", "model-b"], deepseek: ["deepseek-flash"], anthropic: ["claude-test"] }): ModelCatalogReadResult => ({ kind: "web.model-catalog", suggestions });
const listed = (...ids: string[]): ProviderModelList => ({ kind: "assistant-host.provider-model-list", source: "provider", models: ids.map(id => ({ id })) });
function client(overrides: Partial<Client> = {}): Client {
  return { readSnapshot: vi.fn(), dispatchAction: vi.fn(), listProviders: vi.fn(async () => empty),
    saveProvider: vi.fn(async () => ({ kind: "web.provider-mutated" as const, providers: empty, snapshot: {} as Snapshot })),
    removeProvider: vi.fn(), readModelCatalog: vi.fn(async () => catalog()),
    discoverProviderModels: vi.fn(async () => listed("listed-a", "listed-b")), ...overrides };
}
async function mount(owner: Client, locale: "en" | "zh-CN" = "en") {
  const i18n = createAppI18n(locale);
  let committed: Client | undefined;
  const render = async (next: Client, openNew = true) => { const changed = committed !== undefined && committed !== next; committed = next;
    await act(async () => root.render(<I18nextProvider i18n={i18n}><ModelsSection client={next} onSnapshot={vi.fn()} onError={vi.fn()} /></I18nextProvider>));
    if (changed && openNew && !document.querySelector('[data-ui-provider-form]')) await click('[data-ui-action="add-provider"]');
  };
  await render(owner);
  if (document.querySelector('[data-ui-provider-count="0"], [data-ui-provider-loading], [data-ui-provider-load-error]')) await click('[data-ui-action="add-provider"]');
  return { render, language: async (value: "en" | "zh-CN") => { await act(async () => { await i18n.changeLanguage(value); }); } };
}
function el<T extends Element = HTMLElement>(selector: string): T {
  const value = document.querySelector(selector);
  if (!value) throw new Error(`Missing ${selector}`);
  return value as T;
}
async function click(selector: string) { await act(async () => el<HTMLButtonElement>(selector).click()); }
async function input(name: string, value: string) {
  const node = el<HTMLInputElement>(`input[name="${name}"]`);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(node, value);
    node.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function preset(id: string) { await click(`[data-ui-provider-preset="${id}"]`); }
async function select(id: string) { await chooseOption(el<HTMLButtonElement>('[data-ui-select="conversationModelId"]'), id); }
async function submit() { await act(async () => el<HTMLFormElement>("[data-ui-provider-form]").dispatchEvent(new SubmitEvent("submit", { bubbles: true, cancelable: true }))); }
async function cancelDraft() {
  await act(async () => [...el<HTMLFormElement>("[data-ui-provider-form]").querySelectorAll("button")]
    .find(button => button.textContent === "Cancel")!.click());
}
function deferred<T>() { let resolve!: (value: T) => void; let reject!: (reason: Error) => void; const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail; }); return { promise, resolve, reject }; }

it("counts unique configured IDs and presents capabilities only from saved endpoint evidence", async () => {
  const model = { id: "same-model", operations: ["conversation"], inputModalities: ["text"], outputModalities: ["text"], features: ["reasoning", "tool_calling"], reasoning: { kind: "disabled", source: "custom", options: [] } } as const;
  const provider: Provider = { connectionId: "configured", providerId: "openai", presetId: "openai", active: true, credentialConfigured: true,
    endpoints: [{ id: "chat", active: true, protocol: { id: "openai-chat-completions" }, model },
      { id: "image", active: true, protocol: { id: "openai-images" }, model: { ...model, operations: ["image.generate"], inputModalities: ["text", "image"], features: [] } },
      { id: "other", active: false, protocol: { id: "openai-chat-completions" }, model: { ...model, id: "same-model-next", features: [] } }] };
  const mounted = await mount(client({ listProviders: async () => ({ ...empty, providers: [provider] }) }));
  expect(el('[data-ui-provider-select="configured"]').textContent).toContain("2 models");
  await click('[data-ui-provider-select="configured"]');
  const row = el('[data-ui-provider-model="same-model"]');
  expect(document.querySelectorAll('[data-ui-provider-model]')).toHaveLength(2);
  expect(row.textContent).toContain("Vision");
  expect(row.textContent).toContain("Tools");
  expect(row.textContent).toContain("Image generation");
  expect(row.textContent).toContain("Chat default");
  expect(row.textContent).not.toContain("Reasoning");
  expect(el('[data-ui-provider-model="same-model-next"]').textContent).toBe("same-model-next");
  await mounted.language("zh-CN");
  expect(row.textContent).toContain("对话默认");
});

it("keeps the underlying provider disclosure and its controls mounted while creating or editing", async () => {
  const provider: Provider = { connectionId: "configured", providerId: "openai", presetId: "openai", active: true, credentialConfigured: true, endpoints: [] };
  await mount(client({ listProviders: async () => ({ ...empty, providers: [provider] }) }));
  await click('[data-ui-provider-select="configured"]');
  const summary = el('[data-ui-provider-details="configured"]'), add = el<HTMLButtonElement>('[data-ui-action="add-provider"]');
  await click('[data-ui-provider-edit="configured"]');
  expect(el('[data-ui-provider-details="configured"]')).toBe(summary);
  expect(el('[data-ui-provider-select="configured"]').getAttribute("aria-expanded")).toBe("true");
  expect(el('[data-ui-action="add-provider"]')).toBe(add);
  await click('[data-ui-action="cancel-provider-edit"]');
  expect(document.querySelector('[data-ui-editor-dialog]')).toBeNull();
  await click('[data-ui-action="add-provider"]');
  expect(el('[data-ui-provider-details="configured"]')).toBe(summary);
  expect(el('[data-ui-provider-select="configured"]').getAttribute("aria-expanded")).toBe("true");
});

it.each(["en", "zh-CN"] as const)("selects a catalog model and saves exact values in %s without discovery", async locale => {
  const owner = client();
  await mount(owner, locale);
  expect(document.querySelector('input:not([aria-hidden="true"])[name="conversationModelId"]')).toBeNull();
  expect(el<HTMLButtonElement>('button[type="submit"]').disabled).toBe(true);
  await select("model-b");
  await input("credential", "user-secret");
  expect(owner.discoverProviderModels).not.toHaveBeenCalled();
  expect(owner.saveProvider).not.toHaveBeenCalled();
  await submit();
  expect(owner.saveProvider).toHaveBeenCalledExactlyOnceWith({ presetId: "openai", conversationModelId: "model-b", credential: "user-secret", makeConversationActive: true });
  expect(owner.readModelCatalog).toHaveBeenCalledTimes(1);
  expect(el<HTMLInputElement>('input[name="credential"]').value).toBe("");
  expect(el<HTMLButtonElement>('button[type="submit"]').disabled).toBe(true);
  expect(document.body.textContent).not.toContain("user-secret");
});

it("loads custom provider candidates without saving the draft or selecting automatically", async () => {
  const owner = client(); await mount(owner); await preset("openai-compatible");
  await input("baseUrl", "http://127.0.0.1:1234/v1"); await input("credential", "draft-secret");
  await click('[data-ui-action="discover-models"]');
  expect(owner.discoverProviderModels).toHaveBeenCalledExactlyOnceWith({ presetId: "openai-compatible", baseUrl: "http://127.0.0.1:1234/v1", credential: "draft-secret" });
  expect(el<HTMLButtonElement>('button[type="submit"]').disabled).toBe(true);
  await select("listed-b");
  expect(el<HTMLInputElement>('input[name="credential"]').value).toBe("draft-secret");
  expect(owner.saveProvider).not.toHaveBeenCalled();
  await submit();
  expect(owner.saveProvider).toHaveBeenCalledExactlyOnceWith({ presetId: "openai-compatible", conversationModelId: "listed-b", baseUrl: "http://127.0.0.1:1234/v1", credential: "draft-secret", conversationInputModalities: ["text"], conversationFeatures: [], conversationReasoning: "automatic", conversationReasoningTemplate: null, makeConversationActive: true });
});

it("refreshes catalog choices without changing the selected model or saving", async () => {
  const owner = client({ refreshModelCatalog: vi.fn(async () => ({ kind: "web.model-catalog-refreshed" as const, revision: "new", providerCount: 1, modelCount: 1, suggestions: { openai: ["new-model"] } })) });
  await mount(owner); await select("model-a");
  await click('button[title="Fetch the latest list of known models"]');
  expect(el('[data-ui-select="conversationModelId"]').textContent).toContain("model-a");
  await select("new-model");
  expect(owner.saveProvider).not.toHaveBeenCalled();
  expect(owner.discoverProviderModels).not.toHaveBeenCalled();
});

it("does not adopt an older initial catalog after a successful refresh", async () => {
  const pending = deferred<ModelCatalogReadResult>();
  const owner = client({ readModelCatalog: () => pending.promise,
    refreshModelCatalog: vi.fn(async () => ({ kind: "web.model-catalog-refreshed" as const, revision: "new", providerCount: 1, modelCount: 1, suggestions: { openai: ["fresh-model"] } })) });
  await mount(owner); await click('button[title="Fetch the latest list of known models"]');
  await act(async () => pending.resolve(catalog({ openai: ["stale-model"] })));
  await select("fresh-model");
  expect(el('[data-ui-select="conversationModelId"]').textContent).not.toContain("stale-model");
});

it.each(["credential", "baseUrl"])("discards a pending old result when %s changes", async field => {
  const pending = deferred<ProviderModelList>();
  const owner = client({ discoverProviderModels: vi.fn(() => pending.promise) });
  await mount(owner); await preset("openai-compatible"); await input("baseUrl", "http://localhost:1234/v1");
  await click('[data-ui-action="discover-models"]');
  expect(el<HTMLButtonElement>('[data-ui-action="discover-models"]').disabled).toBe(true);
  await input(field, field === "credential" ? "replacement-secret" : "http://localhost:5678/v1");
  await act(async () => pending.resolve(listed("stale-id")));
  expect(el<HTMLButtonElement>('[data-ui-action="discover-models"]').disabled).toBe(false);
  expect(el<HTMLButtonElement>('[data-ui-select="conversationModelId"]').disabled).toBe(true);
  expect(document.body.textContent).not.toContain("stale-id");
  expect(owner.saveProvider).not.toHaveBeenCalled();
});

it("discards a pending result after switching preset or Client", async () => {
  const pending = deferred<ProviderModelList>(); const owner = client({ discoverProviderModels: () => pending.promise });
  const mounted = await mount(owner); await input("credential", "first-key"); await click('[data-ui-action="discover-models"]'); await preset("deepseek");
  await act(async () => pending.resolve(listed("old-openai"))); await select("deepseek-flash");
  const secondPending = deferred<ProviderModelList>(); const second = client({ discoverProviderModels: () => secondPending.promise });
  await mounted.render(second); await input("credential", "second-key"); await click('[data-ui-action="discover-models"]');
  const third = client(); await mounted.render(third); await act(async () => secondPending.resolve(listed("old-host")));
  expect(el<HTMLButtonElement>('[data-ui-action="discover-models"]').disabled).toBe(true);
  expect(document.body.textContent).not.toContain("old-host");
  expect(third.saveProvider).not.toHaveBeenCalled();
});

it.each(["empty", "failed"])("preserves selected models after %s discovery", async state => {
  const owner = client({ discoverProviderModels: vi.fn(async () => {
    if (state === "failed") throw new ProviderModelDiscoveryError("provider_model_discovery_timeout");
    return listed();
  }) });
  const mounted = await mount(owner); await select("model-a"); await input("credential", "test-key"); await click('[data-ui-action="discover-models"]');
  expect(el('[data-ui-select="conversationModelId"]').textContent).toContain("model-a");
  expect(document.body.textContent).toContain("Your selection is unchanged");
  await mounted.language("zh-CN");
  expect(document.body.textContent).toContain("当前选择保持不变");
  expect(owner.discoverProviderModels).toHaveBeenCalledTimes(1);
});

it("retains a saved model missing from the catalog and uses its stored connection for discovery", async () => {
  const provider: Provider = { connectionId: "deepseek", providerId: "deepseek", presetId: "deepseek", credentialConfigured: true, active: true,
    endpoints: [{ id: "deepseek", active: true, protocol: { id: "openai-chat-completions" }, model: { id: "saved-private-model", operations: ["conversation"], inputModalities: ["text"], outputModalities: ["text"], features: [] } }] };
  const owner = client({ listProviders: vi.fn(async () => ({ ...empty, providers: [provider] })) });
  await mount(owner); await click('[data-ui-provider-edit="deepseek"]');
  expect(el('[data-ui-select="conversationModelId"]').textContent).toContain("saved-private-model");
  expect(el<HTMLInputElement>('input[name="credential"]').value).toBe("");
  await click('[data-ui-action="discover-models"]');
  expect(owner.discoverProviderModels).toHaveBeenCalledExactlyOnceWith({ presetId: "deepseek", connectionId: "deepseek" });
  expect(el('[data-ui-select="conversationModelId"]').textContent).toContain("saved-private-model");
});

it("keeps an explicit manual ID and focus unchanged across language changes", async () => {
  const owner = client(); const mounted = await mount(owner); await click('[data-ui-action="enter-model-id"]');
  await input("conversationModelId", "manual/model-id"); const node = el<HTMLInputElement>('input[name="conversationModelId"]'); node.focus();
  await mounted.language("zh-CN");
  expect(el('input[name="conversationModelId"]')).toBe(node); expect(document.activeElement).toBe(node); expect(node.value).toBe("manual/model-id");
  expect(owner.readModelCatalog).toHaveBeenCalledTimes(1); expect(owner.discoverProviderModels).not.toHaveBeenCalled();
  await click('[data-ui-action="select-model-id"]');
  expect(el('[data-ui-select="conversationModelId"]').textContent).toContain("manual/model-id");
});

it("filters a large list and preserves the selected value through filtering", async () => {
  const owner = client({ readModelCatalog: async () => catalog({ openai: Array.from({ length: 12 }, (_, index) => `model-${index}`) }) });
  await mount(owner); await select("model-1");
  await act(async () => el<HTMLButtonElement>('[data-ui-select="conversationModelId"]').click());
  const node = el<HTMLInputElement>('[data-ui-model-search]');
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(node, "model-11"); node.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(document.querySelector('[data-ui-select-option="model-0"]')).toBeNull();
  await click('[data-ui-select-option="model-11"]'); expect(el('[data-ui-select="conversationModelId"]').textContent).toContain("model-11");
  expect(owner.saveProvider).not.toHaveBeenCalled();
});

it("keeps manual escape available when catalog loading fails", async () => {
  const owner = client({ readModelCatalog: vi.fn(async () => { throw new Error("private catalog diagnostic"); }) });
  await mount(owner); expect(document.body.textContent).toContain("The model catalog is unavailable");
  expect(document.body.textContent).not.toContain("private catalog diagnostic");
  await click('[data-ui-action="enter-model-id"]'); await input("conversationModelId", "fallback-id");
  expect(el<HTMLInputElement>('input[name="conversationModelId"]').value).toBe("fallback-id");
});

it("does not transmit a previous provider's draft credential after changing preset", async () => {
  const owner = client(); await mount(owner); await input("credential", "openai-draft-key");
  await preset("anthropic");
  expect(el<HTMLInputElement>('input[name="credential"]').value).toBe("");
  expect(el<HTMLButtonElement>('[data-ui-action="discover-models"]').disabled).toBe(true);
  expect(owner.discoverProviderModels).not.toHaveBeenCalled();
  await input("credential", "anthropic-key"); await click('[data-ui-action="discover-models"]');
  expect(owner.discoverProviderModels).toHaveBeenCalledExactlyOnceWith({ presetId: "anthropic", credential: "anthropic-key" });
});

it("does not transmit a draft credential to a changed custom endpoint", async () => {
  const owner = client(); await mount(owner); await preset("openai-compatible");
  await input("baseUrl", "http://localhost:1234/v1"); await input("credential", "first-endpoint-key");
  await input("baseUrl", "http://localhost:5678/v1"); await click('[data-ui-action="discover-models"]');
  expect(owner.discoverProviderModels).toHaveBeenCalledExactlyOnceWith({ presetId: "openai-compatible", baseUrl: "http://localhost:5678/v1" });
  expect(el<HTMLInputElement>('input[name="credential"]').value).toBe("");
});

it("rejects old discovery after Client A to B to A and clears credentials on each transition", async () => {
  const pending = deferred<ProviderModelList>();
  const owner = client({ discoverProviderModels: vi.fn(() => pending.promise) });
  const mounted = await mount(owner); await input("credential", "client-a-key"); await click('[data-ui-action="discover-models"]');
  await mounted.render(client()); expect(el<HTMLInputElement>('input[name="credential"]').value).toBe("");
  await mounted.render(owner); await act(async () => pending.resolve(listed("stale-client-a")));
  expect(document.body.textContent).not.toContain("stale-client-a");
  await select("model-a"); expect(owner.saveProvider).not.toHaveBeenCalled();
});

it("clears credential drafts when opening and cancelling an edited connection", async () => {
  const provider: Provider = { connectionId: "deepseek", providerId: "deepseek", presetId: "deepseek", credentialConfigured: true, active: true, endpoints: [] };
  const owner = client({ listProviders: vi.fn(async () => ({ ...empty, providers: [provider] })) });
  await mount(owner); await click('[data-ui-action="add-provider"]'); await input("credential", "new-provider-key");
  await click('[data-ui-provider-select="deepseek"]'); await click('[data-ui-action="discard-provider-draft"]');
  await click('[data-ui-provider-edit="deepseek"]');
  expect(el<HTMLInputElement>('input[name="credential"]').value).toBe("");
  await input("credential", "edited-provider-key");
  await cancelDraft(); await click('[data-ui-action="discard-provider-draft"]');
  expect(document.querySelector('[data-ui-provider-form]')).toBeNull();
  await click('[data-ui-action="add-provider"]');
  expect(el<HTMLInputElement>('input[name="credential"]').value).toBe("");
  expect(owner.saveProvider).not.toHaveBeenCalled();
});

it("disables submit after an edit-save resets the selected model", async () => {
  const provider: Provider = { connectionId: "openai", providerId: "openai", presetId: "openai", credentialConfigured: true, active: true,
    endpoints: [{ id: "openai", active: true, protocol: { id: "openai-chat-completions" }, model: { id: "model-a", operations: ["conversation"], inputModalities: ["text"], outputModalities: ["text"], features: [] } }] };
  const saved = { ...provider, endpoints: [{ ...provider.endpoints[0]!, model: { ...provider.endpoints[0]!.model, id: "model-b" } }] };
  const owner = client({ listProviders: vi.fn(async () => ({ ...empty, providers: [provider] })),
    saveProvider: vi.fn(async () => ({ kind: "web.provider-mutated" as const, providers: { ...empty, providers: [saved] }, snapshot: {} as Snapshot })) });
  await mount(owner); await click('[data-ui-provider-edit="openai"]'); await select("model-b"); await submit();
  expect(owner.saveProvider).toHaveBeenCalledExactlyOnceWith({ connectionId: "openai", presetId: "openai", conversationModelId: "model-b", makeConversationActive: true });
  expect(document.querySelector('[data-ui-provider-form]')).toBeNull();
  expect(el('[data-ui-provider-edit="openai"]')).not.toBeNull();
  await click('[data-ui-action="add-provider"]');
  expect(el('[data-ui-select="conversationModelId"]').textContent).toContain("Choose a model");
  expect(el<HTMLButtonElement>('button[type="submit"]').disabled).toBe(true);
});

it("settles discovery for the committed Client during an abandoned suspended transition", async () => {
  const pending = deferred<ProviderModelList>(); const owner = client({ discoverProviderModels: () => pending.promise });
  const next = client(); const suspended = new Promise<never>(() => {});
  let replace!: () => void;
  function Suspend({ active }: { active: boolean }) { if (active) throw suspended; return null; }
  function Fixture() {
    const [current, setCurrent] = useState(owner); replace = () => startTransition(() => setCurrent(next));
    return <I18nextProvider i18n={createAppI18n("en")}><Suspense fallback={<div>Loading another client</div>}>
      <ModelsSection client={current} onSnapshot={vi.fn()} onError={vi.fn()} />
      <Suspend active={current === next} />
    </Suspense></I18nextProvider>;
  }
  await act(async () => root.render(<Fixture />)); await click('[data-ui-action="add-provider"]'); await input("credential", "committed-key"); await click('[data-ui-action="discover-models"]');
  await act(async () => replace());
  await act(async () => pending.resolve(listed("committed-model")));
  expect(el<HTMLButtonElement>('[data-ui-action="discover-models"]').disabled).toBe(false);
  await select("committed-model");
  expect(el('[data-ui-select="conversationModelId"]').textContent).toContain("committed-model");
});

it("clears candidates and loading state when the new Client has no catalog capability", async () => {
  const mounted = await mount(client()); const next = client(); delete next.readModelCatalog;
  await mounted.render(next); await click('[data-ui-action="select-model-id"]');
  expect(el<HTMLButtonElement>('[data-ui-select="conversationModelId"]').disabled).toBe(true);
  expect(document.body.textContent).not.toContain("Loading model catalog");
});

it("does not save another Client's uncontrolled advanced draft", async () => {
  const mounted = await mount(client()); await click('[data-ui-action="enter-image-model-id"]'); await input("imageGenerationModelId", "client-a-image");
  const next = client(); await mounted.render(next); await select("model-b"); await input("credential", "client-b-key"); await submit();
  expect(next.saveProvider).toHaveBeenCalledExactlyOnceWith({ presetId: "openai", conversationModelId: "model-b", credential: "client-b-key", makeConversationActive: true });
});

it("clears advanced drafts when changing preset or opening an edit target", async () => {
  const provider: Provider = { connectionId: "openai", providerId: "openai", presetId: "openai", credentialConfigured: true, active: true, endpoints: [] };
  const owner = client({ listProviders: async () => ({ ...empty, providers: [provider] }) });
  await mount(owner); await click('[data-ui-action="add-provider"]'); await click('[data-ui-action="enter-image-model-id"]'); await input("imageGenerationModelId", "new-image-draft");
  await cancelDraft(); await click('[data-ui-action="discard-provider-draft"]'); await click('[data-ui-provider-edit="openai"]');
  expect(el('[data-ui-select="imageGenerationModelId"]').textContent).toContain("Not configured");
  await cancelDraft(); await click('[data-ui-action="add-provider"]');
  await click('[data-ui-action="enter-image-model-id"]'); await input("imageGenerationModelId", "openai-image-draft"); await preset("openai-compatible");
  expect(el<HTMLInputElement>('input[name="imageGenerationModelId"]').value).toBe("");
});

it("reveals standard discovery only with credentials and keeps custom no-auth discovery", async () => {
  const owner = client(); await mount(owner);
  expect(el<HTMLButtonElement>('[data-ui-action="discover-models"]').disabled).toBe(true);
  await input("credential", "   ");
  expect(el<HTMLButtonElement>('[data-ui-action="discover-models"]').disabled).toBe(true);
  await input("credential", "test-key");
  expect(el<HTMLButtonElement>('[data-ui-action="discover-models"]').disabled).toBe(false);
  await input("credential", "");
  expect(el<HTMLButtonElement>('[data-ui-action="discover-models"]').disabled).toBe(true);
  await preset("openai-compatible");
  expect(el<HTMLButtonElement>('[data-ui-action="discover-models"]').disabled).toBe(true);
  await input("baseUrl", "http://localhost:1234/v1");
  await click('[data-ui-action="discover-models"]');
  expect(owner.discoverProviderModels).toHaveBeenCalledExactlyOnceWith({ presetId: "openai-compatible", baseUrl: "http://localhost:1234/v1" });
});

it("keeps catalog progress and errors beside refresh while the draft remains editable", async () => {
  let reject!: (reason: Error) => void;
  const pending = new Promise<never>((_, fail) => { reject = fail; });
  const owner = client({ refreshModelCatalog: vi.fn(() => pending) });
  const mounted = await mount(owner); await select("model-a");
  await act(async () => {
    el<HTMLButtonElement>('[data-ui-action="refresh-model-catalog"]').click();
    el<HTMLButtonElement>('[data-ui-action="refresh-model-catalog"]').click();
  });
  expect(owner.refreshModelCatalog).toHaveBeenCalledTimes(1);
  expect(el('[data-ui-catalog-feedback]').textContent).toContain("Updating catalog");
  expect(el<HTMLButtonElement>('[data-ui-select="conversationModelId"]').disabled).toBe(false);
  await input("credential", "still-editable");
  await mounted.language("zh-CN");
  expect(el('[data-ui-catalog-feedback]').textContent).toContain("正在更新目录");
  await act(async () => reject(new Error("private upstream diagnostic")));
  expect(el('[data-ui-catalog-feedback]').textContent).toContain("目录更新失败");
  expect(el('[data-ui-catalog-feedback]').closest("header")).not.toBeNull();
  expect(document.body.textContent).not.toContain("private upstream diagnostic");
  expect(el('[data-ui-select="conversationModelId"]').textContent).toContain("model-a");
  expect(el<HTMLInputElement>('input[name="credential"]').value).toBe("still-editable");
  expect(owner.saveProvider).not.toHaveBeenCalled();
});

it("does not switch an existing default when adding a provider unless explicitly chosen", async () => {
  const existing: Provider = { connectionId: "deepseek", providerId: "deepseek", presetId: "deepseek", credentialConfigured: true, active: true, endpoints: [] };
  const owner = client({ listProviders: vi.fn(async () => ({ ...empty, providers: [existing] })) });
  await mount(owner); await click('[data-ui-action="add-provider"]'); await select("model-a"); await input("credential", "key");
  const toggle = el<HTMLInputElement>('input[name="makeConversationActive"]');
  expect(toggle.checked).toBe(false);
  expect(toggle.getAttribute("role")).toBe("switch");
  await submit();
  expect(owner.saveProvider).toHaveBeenLastCalledWith({ presetId: "openai", conversationModelId: "model-a", credential: "key", makeConversationActive: false });
});

it("waits for configured providers before offering or saving a default choice", async () => {
  const pending = deferred<ProviderList>();
  const owner = client({ listProviders: () => pending.promise });
  await mount(owner); await select("model-a"); await input("credential", "key");
  expect(el<HTMLButtonElement>('button[type="submit"]').disabled).toBe(true);
  await submit(); expect(owner.saveProvider).not.toHaveBeenCalled();
  await act(async () => pending.resolve({ ...empty, providers: [{ connectionId: "deepseek", providerId: "deepseek", presetId: "deepseek", active: true, credentialConfigured: true, endpoints: [] }] }));
  expect(el<HTMLInputElement>('input[name="makeConversationActive"]').checked).toBe(false);
  await click('input[name="makeConversationActive"]'); await submit();
  expect(owner.saveProvider).toHaveBeenCalledExactlyOnceWith({ presetId: "openai", conversationModelId: "model-a", credential: "key", makeConversationActive: true });
});

it.each(["en", "zh-CN"] as const)("retries provider loading explicitly while retaining the draft and existing default in %s", async locale => {
  const pending = deferred<ProviderList>();
  const listProviders = vi.fn<NonNullable<Client["listProviders"]>>()
    .mockRejectedValueOnce(new Error("private initial diagnostic"))
    .mockImplementationOnce(() => pending.promise);
  const owner = client({ listProviders });
  await mount(owner, locale);
  expect(el('[data-ui-provider-load-error]').textContent).toContain(locale === "en" ? "Configured providers could not be loaded" : "无法加载已配置的服务商");
  expect(document.body.textContent).not.toContain("private initial diagnostic");
  await select("model-a"); await input("credential", "draft-key");
  await click('[data-ui-action="enter-image-model-id"]'); await input("imageGenerationModelId", "draft-image");
  const form = el<HTMLFormElement>('[data-ui-provider-form]');
  expect(listProviders).toHaveBeenCalledTimes(1);
  await submit(); expect(owner.saveProvider).not.toHaveBeenCalled();
  await act(async () => {
    el<HTMLButtonElement>('[data-ui-action="retry-load-providers"]').click();
    el<HTMLButtonElement>('[data-ui-action="retry-load-providers"]').click();
  });
  expect(listProviders).toHaveBeenCalledTimes(2);
  expect(el<HTMLButtonElement>('[data-ui-action="retry-load-providers"]').disabled).toBe(true);
  expect(el<HTMLButtonElement>('button[type="submit"]').disabled).toBe(true);
  await input("credential", "updated-draft-key");
  await submit(); expect(owner.saveProvider).not.toHaveBeenCalled();
  await act(async () => pending.resolve({ ...empty, providers: [{ connectionId: "deepseek", providerId: "deepseek", presetId: "deepseek", active: true, credentialConfigured: true, endpoints: [] }] }));
  expect(el('[data-ui-provider-form]')).toBe(form);
  expect(document.querySelector('[data-ui-provider-load-error]')).toBeNull();
  expect(el<HTMLInputElement>('input[name="credential"]').value).toBe("updated-draft-key");
  expect(el<HTMLInputElement>('input[name="imageGenerationModelId"]').value).toBe("draft-image");
  expect(el<HTMLInputElement>('input[name="makeConversationActive"]').checked).toBe(false);
  expect(el<HTMLButtonElement>('button[type="submit"]').disabled).toBe(false);
  await submit();
  expect(owner.saveProvider).toHaveBeenCalledExactlyOnceWith({ presetId: "openai", conversationModelId: "model-a", credential: "updated-draft-key", imageGenerationModelId: "draft-image", makeConversationActive: false });
  expect(owner.discoverProviderModels).not.toHaveBeenCalled();
  expect(listProviders).toHaveBeenCalledTimes(2);
});

it.each(["success", "failure"] as const)("ignores stale Client retry %s without releasing the current retry lock", async outcome => {
  const stale = deferred<ProviderList>();
  const first = client({ listProviders: vi.fn<NonNullable<Client["listProviders"]>>()
    .mockRejectedValueOnce(new Error("first failure")).mockImplementationOnce(() => stale.promise) });
  const mounted = await mount(first); await click('[data-ui-action="retry-load-providers"]');
  const current = deferred<ProviderList>();
  const second = client({ listProviders: vi.fn<NonNullable<Client["listProviders"]>>()
    .mockRejectedValueOnce(new Error("second failure")).mockImplementationOnce(() => current.promise) });
  await mounted.render(second); await click('[data-ui-action="retry-load-providers"]');
  await act(async () => {
    if (outcome === "success") stale.resolve(empty);
    else stale.reject(new Error("stale private diagnostic"));
  });
  expect(el<HTMLButtonElement>('[data-ui-action="retry-load-providers"]').disabled).toBe(true);
  expect(el<HTMLButtonElement>('button[type="submit"]').disabled).toBe(true);
  expect(document.body.textContent).not.toContain("stale private diagnostic");
  await click('[data-ui-action="retry-load-providers"]');
  expect(second.listProviders).toHaveBeenCalledTimes(2);
  await act(async () => current.resolve(empty));
  expect(document.querySelector('[data-ui-provider-load-error]')).toBeNull();
  expect(el('[data-ui-provider-settings]').getAttribute('data-ui-provider-count')).toBe("0");
});

it("ignores an old provider retry after returning to the same Client", async () => {
  const stale = deferred<ProviderList>();
  const owner = client({ listProviders: vi.fn<NonNullable<Client["listProviders"]>>()
    .mockRejectedValueOnce(new Error("initial failure")).mockImplementationOnce(() => stale.promise).mockResolvedValue(empty) });
  const mounted = await mount(owner); await click('[data-ui-action="retry-load-providers"]');
  await mounted.render(client()); await mounted.render(owner);
  await act(async () => stale.resolve({ ...empty, providers: [{ connectionId: "old-default", providerId: "deepseek", presetId: "deepseek", active: true, credentialConfigured: true, endpoints: [] }] }));
  expect(el('[data-ui-provider-settings]').getAttribute('data-ui-provider-count')).toBe("0");
  expect(document.querySelector('[data-ui-provider="old-default"]')).toBeNull();
  expect(owner.listProviders).toHaveBeenCalledTimes(3);
});

it("preserves a saved image sibling even with collapsed options and allows explicit removal", async () => {
  const image: Provider["endpoints"][number] = { id: "openai.image", active: false, protocol: { id: "openai-images" }, model: { id: "private-image", operations: ["image.generate"], inputModalities: ["text", "image"], outputModalities: ["image"], features: [] } };
  const chat: Provider["endpoints"][number] = { ...image, id: "openai", active: true, model: { ...image.model, id: "model-a", operations: ["conversation"] } };
  const existing: Provider = { connectionId: "openai", providerId: "openai", presetId: "openai", credentialConfigured: true, active: true, endpoints: [chat, image] };
  const owner = client({ listProviders: vi.fn(async () => ({ ...empty, providers: [existing] })),
    readModelCatalog: async () => ({ ...catalog(), imageGenerationSuggestions: { openai: ["known-image"] } }) });
  const mounted = await mount(owner); await click('[data-ui-provider-edit="openai"]');
  expect(disclosureOpen(el<HTMLElement>('[data-ui-provider-advanced]'))).toBe(false);
  expect(el('[data-ui-select="imageGenerationModelId"]').textContent).toContain("private-image");
  await submit();
  expect(owner.saveProvider).toHaveBeenLastCalledWith({ connectionId: "openai", presetId: "openai", conversationModelId: "model-a", imageGenerationModelId: "private-image", makeConversationActive: true });
  await mounted.render({ ...owner }, false); await click('[data-ui-provider-edit="openai"]');
  await click('[data-ui-action="clear-image-model"]'); await submit();
  expect(owner.saveProvider).toHaveBeenLastCalledWith({ connectionId: "openai", presetId: "openai", conversationModelId: "model-a", makeConversationActive: true });
});

it("keeps image suggestions separate from untyped provider models and preset capabilities", async () => {
  const owner = client({ readModelCatalog: async () => ({ ...catalog(), imageGenerationSuggestions: { openai: ["known-image"] } }) });
  await mount(owner); await input("credential", "key"); await click('[data-ui-action="discover-models"]');
  await chooseOption(el<HTMLButtonElement>('[data-ui-select="imageGenerationModelId"]'), "known-image");
  await select("listed-a"); await submit();
  expect(owner.saveProvider).toHaveBeenLastCalledWith({ presetId: "openai", conversationModelId: "listed-a", imageGenerationModelId: "known-image", credential: "key", makeConversationActive: true });
  await preset("deepseek"); expect(document.querySelector('[data-ui-provider-advanced]')).toBeNull();
  await preset("openai-compatible");
  expect(el<HTMLInputElement>('input[name="imageGenerationModelId"]').value).toBe("");
  expect(document.querySelector('[data-ui-select-option="known-image"]')).toBeNull();
});
