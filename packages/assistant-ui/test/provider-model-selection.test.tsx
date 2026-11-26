// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import type { ProviderModelConfiguration } from "@wanex/assistant/provider-configuration";
import type { Client, Provider, ProviderList, ProviderConnectionMutationResult } from "../src/client/contracts.js";
import type { Snapshot } from "../src/application/model.js";
import { createAppI18n } from "../src/i18n/instance.js";
import { ModelsSection } from "../src/ui/settings/models.js";
import { chooseOption } from "./support/select.js";
let root: Root;
beforeEach(() => { vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); document.body.innerHTML = '<div id="root"></div>'; root = createRoot(document.getElementById("root")!); });
afterEach(async () => { await act(async () => root.unmount()); vi.unstubAllGlobals(); vi.restoreAllMocks(); document.body.replaceChildren(); });
const empty: ProviderList = { kind: "assistant-host.configured-provider-list", providers: [], purposes: {} };
const model: ProviderModelConfiguration = { endpointId: "model-a", protocol: { id: "openai-chat-completions" }, enabled: true,
  catalogModel: { id: "wire-a", operations: ["conversation"], inputModalities: ["text"], outputModalities: ["text"], features: ["tool_calling"], catalog: { source: "provider", catalogId: "test", revision: "1" } } };
const provider: Provider = { connectionId: "configured", providerId: "openai", presetId: "openai", credentialConfigured: true, active: true, endpoints: [], inventory: { connectionId: "configured", connectionRevision: 4, modelsDigest: "digest-a", models: [model] } };
const saved: ProviderList = { ...empty, providers: [provider], purposes: { default: "model-a" } };
function result(providers: ProviderList = saved): ProviderConnectionMutationResult { return { kind: "web.provider-mutated" as const, providers, snapshot: {} as Snapshot }; }
function client(overrides: Partial<Client> = {}): Client { return { readSnapshot: vi.fn(), dispatchAction: vi.fn(), listProviders: vi.fn(async () => saved), configureProviderConnection: vi.fn(async () => result()), removeProvider: vi.fn(async () => result(empty)), ...overrides }; }
async function mount(owner: Client, locale: "en" | "zh-CN" = "en") {
  const i18n = createAppI18n(locale), onSnapshot = vi.fn(), onError = vi.fn();
  const render = async (next: Client) => act(async () => root.render(<I18nextProvider i18n={i18n}><ModelsSection client={next} onSnapshot={onSnapshot} onError={onError}/></I18nextProvider>));
  await render(owner); return { render, onSnapshot, onError };
}
function el<T extends Element = HTMLElement>(selector: string): T { const node = document.querySelector(selector); if (!node) throw new Error(`Missing ${selector}`); return node as T; }
async function click(selector: string) { await act(async () => el<HTMLButtonElement>(selector).click()); }
async function input(name: string, value: string) { const node = el<HTMLInputElement>(`input[name="${name}"]`); await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(node, value); node.dispatchEvent(new Event("input", { bubbles: true })); }); }
async function submit() { await act(async () => el<HTMLFormElement>("[data-ui-provider-form]").dispatchEvent(new SubmitEvent("submit", { bubbles: true, cancelable: true }))); }
async function menu(title: string) { await act(async () => el('[data-ui-provider-menu]').dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }))); await act(async () => { const item = [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(node => node.textContent === title); if (!item) throw new Error(`Missing menu ${title}`); item.click(); }); }
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; }

it.each(["en", "zh-CN"] as const)("connects without requiring a model and clears credentials only after acknowledgment (%s)", async locale => {
  const pending = deferred<ProviderConnectionMutationResult>(); const owner = client({ listProviders: async () => empty, configureProviderConnection: vi.fn(() => pending.promise) });
  await mount(owner, locale); await click('[data-ui-action="add-provider"]');
  expect(document.querySelector('input[name="conversationModelId"]')).toBeNull(); expect(document.querySelector('input[name="baseUrl"]')).toBeNull();
  await input("credential", "private-key"); await submit(); await submit();
  expect(owner.configureProviderConnection).toHaveBeenCalledTimes(1);
  expect(owner.configureProviderConnection).toHaveBeenCalledWith({ action: "connect", connectionId: expect.stringMatching(/^connection_/), presetId: "openai", credential: "private-key" });
  expect(el<HTMLInputElement>('[name="credential"]').value).toBe("private-key");
  await act(async () => pending.resolve(result({ ...empty, providers: [{ ...provider, inventory: { ...provider.inventory!, models: [] } }] })));
  expect(document.querySelector('[data-ui-provider-form]')).toBeNull(); expect(document.body.textContent).not.toContain("private-key"); expect(el('[data-ui-provider-select]').textContent).toContain("0 / 0");
});
it("retains credentials on an unconfirmed failure, reads back and never replays the write", async () => {
  const owner = client({ listProviders: vi.fn(async () => empty), configureProviderConnection: vi.fn(async () => { throw new Error("PRIVATE_SERVER"); }) });
  const mounted = await mount(owner); await click('[data-ui-action="add-provider"]'); await input("credential", "kept-secret"); await submit();
  expect(el<HTMLInputElement>('[name="credential"]').value).toBe("kept-secret"); expect(document.body.textContent).not.toContain("PRIVATE_SERVER");
  expect(el('[data-ui-provider-form] [role="alert"]').textContent).toContain("could not be confirmed");
  expect(owner.configureProviderConnection).toHaveBeenCalledTimes(1); expect(owner.listProviders).toHaveBeenCalledTimes(2); expect(mounted.onSnapshot).not.toHaveBeenCalled(); expect(mounted.onError).not.toHaveBeenCalled();
});
it("sends a custom address only for a custom connection", async () => {
  const owner = client(); await mount(owner); await click('[data-ui-action="add-provider"]'); await click('[data-ui-provider-preset="openai-compatible"]');
  await input("baseUrl", "https://custom.invalid/v1"); await input("credential", "secret"); await submit();
  expect(owner.configureProviderConnection).toHaveBeenCalledWith(expect.objectContaining({ action: "connect", presetId: "openai-compatible", baseUrl: "https://custom.invalid/v1", credential: "secret" }));
});
it("protects drafts on close and preserves underlying rows and expansion", async () => {
  await mount(client()); await click('[data-ui-provider-select]'); const row = el('[data-ui-provider-select]'), panel = el('[data-ui-provider-details]');
  await click('[data-ui-action="add-provider"]'); await input("credential", "draft"); await click('[data-ui-editor-dialog] header button');
  await click('[data-ui-settings-cancel-action="provider-draft"]'); expect(el<HTMLInputElement>('[name="credential"]').value).toBe("draft");
  await click('[data-ui-editor-dialog] header button'); await click('[data-ui-settings-confirm-action="provider-draft"]');
  expect(document.querySelector('[data-ui-provider-form]')).toBeNull(); expect(el('[data-ui-provider-select]')).toBe(row); expect(el('[data-ui-provider-details]')).toBe(panel); expect(row.getAttribute("aria-expanded")).toBe("true");
});
it("uses exact inventory versions for toggle, refresh, rekey and disconnect", async () => {
  const owner = client(); await mount(owner); await click('[data-ui-provider-select]'); await click('[data-ui-provider-model] input');
  expect(owner.configureProviderConnection).toHaveBeenLastCalledWith({ action: "configure-model", connectionId: "configured", expectedModelsDigest: "digest-a", endpointId: "model-a", enabled: false });
  await menu("Refresh model list"); expect(owner.configureProviderConnection).toHaveBeenLastCalledWith({ action: "refresh-models", connectionId: "configured", expectedModelsDigest: "digest-a" });
  await menu("Change API key"); await input("credential", "replacement"); await submit();
  expect(owner.configureProviderConnection).toHaveBeenLastCalledWith({ action: "change-credential", connectionId: "configured", expectedModelsDigest: "digest-a", expectedConnectionRevision: 4, credential: "replacement" });
  await menu("Disconnect"); await click('[data-ui-settings-confirm-action="provider-remove"]'); expect(owner.removeProvider).toHaveBeenCalledExactlyOnceWith({ connectionId: "configured" }); expect(document.querySelector('[data-ui-provider="configured"]')).toBeNull();
});
it("presents effective saved abilities and lets disabled custom models be configured", async () => {
  const custom: ProviderModelConfiguration = { ...model, enabled: false, overrides: { vision: true, toolCalling: false, reasoning: null, displayName: "Friendly" }, catalogModel: { ...model.catalogModel, features: ["tool_calling", "reasoning"], catalog: { ...model.catalogModel.catalog, source: "custom" } } };
  await mount(client({ listProviders: async () => ({ ...saved, providers: [{ ...provider, inventory: { ...provider.inventory!, models: [custom] } }] }) }));
  await click('[data-ui-provider-select]'); const row = el('[data-ui-provider-model]');
  expect(row.textContent).toContain("Friendly"); expect(row.textContent).toContain("Vision"); expect(row.textContent).not.toContain("Tools"); expect(row.textContent).not.toContain("Reasoning"); expect(row.textContent).not.toContain("Chat default");
  expect(el<HTMLInputElement>('[data-ui-provider-model] input').checked).toBe(false); await click('[data-ui-provider-model] button'); expect(el<HTMLInputElement>('[name="displayName"]').value).toBe("Friendly");
});
it("edits independent overrides without changing the catalog", async () => {
  const owner = client(); await mount(owner); await click('[data-ui-provider-select]'); await click('[data-ui-provider-model] button');
  await input("displayName", "Reviewer"); await input("contextWindowTokens", "200000"); await click('[name="vision"]'); await submit();
  expect(owner.configureProviderConnection).toHaveBeenCalledExactlyOnceWith({ action: "configure-model", connectionId: "configured", endpointId: "model-a", expectedModelsDigest: "digest-a", overrides: { displayName: "Reviewer", contextWindowTokens: 200000, vision: true } }); expect(model.catalogModel.limits).toBeUndefined();
});
it("filters purposes by capability and sends compare-and-set selections", async () => {
  const vision = { ...model, endpointId: "vision", catalogModel: { ...model.catalogModel, id: "vision-wire" }, overrides: { vision: true } };
  const owner = client({ listProviders: async () => ({ ...saved, providers: [{ ...provider, inventory: { ...provider.inventory!, models: [model, vision] } }] }) });
  await mount(owner); await chooseOption(el<HTMLButtonElement>('[data-ui-select="model-purpose-vision"]'), "vision");
  expect(owner.configureProviderConnection).toHaveBeenCalledExactlyOnceWith({ action: "select-purpose", purpose: "vision", endpointId: "vision", expectedEndpointId: null });
});
it("revokes old drafts and ignores late writes after Client replacement", async () => {
  const pending = deferred<ProviderConnectionMutationResult>(); const owner = client({ configureProviderConnection: vi.fn(() => pending.promise) });
  const mounted = await mount(owner); await click('[data-ui-action="add-provider"]'); await input("credential", "old-secret"); await submit();
  const next = client({ listProviders: async () => empty }); await mounted.render(next); expect(document.querySelector('[data-ui-provider-form]')).toBeNull();
  await act(async () => pending.resolve(result())); expect(document.querySelector('[data-ui-provider="configured"]')).toBeNull(); expect(mounted.onSnapshot).not.toHaveBeenCalled(); expect(next.configureProviderConnection).not.toHaveBeenCalled();
});
it("retries list reads without remounting an open draft", async () => {
  const owner = client({ listProviders: vi.fn().mockRejectedValueOnce(new Error("PRIVATE")).mockResolvedValue(saved) });
  await mount(owner); await click('[data-ui-action="add-provider"]'); await input("credential", "draft-secret"); const form = el('[data-ui-provider-form]');
  await click('[data-ui-action="retry-load-providers"]'); expect(el('[data-ui-provider-form]')).toBe(form); expect(el<HTMLInputElement>('[name="credential"]').value).toBe("draft-secret");
  expect(document.querySelector('[data-ui-provider-load-error]')).toBeNull(); expect(owner.configureProviderConnection).not.toHaveBeenCalled();
});

it("accepts a confirmed write with failed readback and retries reads only", async () => {
  const owner = client({ listProviders: vi.fn(async () => empty), configureProviderConnection: vi.fn(async () => ({ kind: "web.provider-mutated" as const, readbackFailed: true })), readSnapshot: vi.fn(async () => ({} as Snapshot)) });
  const mounted = await mount(owner); await click('[data-ui-action="add-provider"]'); await input("credential", "acknowledged-secret"); await submit();
  expect(document.querySelector('[data-ui-provider-form]')).toBeNull(); expect(owner.configureProviderConnection).toHaveBeenCalledTimes(1); expect(owner.listProviders).toHaveBeenCalledTimes(2); expect(owner.readSnapshot).toHaveBeenCalledTimes(1); expect(mounted.onSnapshot).toHaveBeenCalledTimes(1);
});

it("keeps untouched catalog reasoning and limits live when only the name changes", async () => {
  const known = { ...model, catalogModel: { ...model.catalogModel, features: ["tool_calling", "reasoning"] as const, limits: { contextWindowTokens: 128000, maxOutputTokens: 32000 } } };
  const owner = client({ listProviders: async () => ({ ...saved, providers: [{ ...provider, inventory: { ...provider.inventory!, models: [known] } }] }) });
  await mount(owner); await click('[data-ui-provider-select]'); await click('[data-ui-provider-model] button'); await input("displayName", "Writer"); await submit();
  expect(owner.configureProviderConnection).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ overrides: { displayName: "Writer" } }));
});
it("supports roving keyboard selection and clears a credential when its destination changes", async () => {
  await mount(client()); await click('[data-ui-action="add-provider"]'); await input("credential", "destination-secret");
  const openai = el<HTMLButtonElement>('[data-ui-provider-preset="openai"]');
  await act(async () => { openai.focus(); openai.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })); });
  expect(el('[data-ui-provider-preset="anthropic"]').getAttribute("aria-checked")).toBe("true");
  expect(document.activeElement).toBe(el('[data-ui-provider-preset="anthropic"]'));
  expect(el<HTMLInputElement>('[name="credential"]').value).toBe("");
  expect(document.querySelectorAll('[role="radio"][tabindex="0"]')).toHaveLength(1);
});
it("fences old acknowledged readback across A to B to A client changes", async () => {
  const pending = deferred<ProviderList>();
  const owner = client({ listProviders: vi.fn().mockResolvedValueOnce(empty).mockImplementationOnce(() => pending.promise).mockResolvedValue(empty),
    configureProviderConnection: vi.fn(async () => ({ kind: "web.provider-mutated" as const, readbackFailed: true, discoveryFailure: "provider_model_discovery_unsupported" })) });
  const mounted = await mount(owner); await click('[data-ui-action="add-provider"]'); await input("credential", "old"); await submit();
  await mounted.render(client({ listProviders: async () => empty })); await mounted.render(owner);
  await act(async () => pending.resolve(saved));
  expect(owner.readSnapshot).not.toHaveBeenCalled(); expect(mounted.onSnapshot).not.toHaveBeenCalled();
  expect(document.querySelector('[data-ui-provider="configured"]')).toBeNull();
});
