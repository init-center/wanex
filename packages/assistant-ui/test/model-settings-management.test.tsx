// @vitest-environment happy-dom
import { createHash } from "node:crypto";
import { act, useRef, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import type { Client, ModelCatalogRefreshResult, Provider, ProviderList } from "../src/client/contracts.js";
import type { Snapshot } from "../src/application/model.js";
import { createAppI18n } from "../src/i18n/instance.js";
import { ModelsSection } from "../src/ui/settings/models.js";
import { useFocusBoundary } from "../src/ui/shared/focus-boundary.js";
import { chooseOption } from "./support/select.js";

let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById("root")!);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals(); vi.restoreAllMocks(); document.body.replaceChildren();
});

function provider(id: "openai" | "deepseek", active: boolean, modelId = `${id}-saved-model`): Provider {
  return { connectionId: id, providerId: id, presetId: id, active, credentialConfigured: true,
    endpoints: [{ id, active, protocol: { id: "openai-chat-completions" }, model: {
      id: modelId, operations: ["conversation"], inputModalities: ["text"], outputModalities: ["text"], features: [],
    } }] };
}
function list(providers: readonly Provider[]): ProviderList {
  return { kind: "assistant-host.configured-provider-list", providers };
}
function client(providers: readonly Provider[], overrides: Partial<Client> = {}): Client {
  return {
    readSnapshot: vi.fn(), dispatchAction: vi.fn(), listProviders: vi.fn(async () => list(providers)),
    saveProvider: vi.fn(), removeProvider: vi.fn(), discoverProviderModels: vi.fn(),
    readModelCatalog: vi.fn(async () => ({ kind: "web.model-catalog" as const,
      suggestions: { openai: ["openai-saved-model", "openai-next-model"], deepseek: ["deepseek-saved-model"] },
      imageGenerationSuggestions: { openai: ["known-image"] } })),
    ...overrides,
  };
}
function FocusBoundary({ children }: { readonly children: ReactNode }) {
  const container = useRef<HTMLElement>(null), returnFocus = useRef<HTMLElement>(null);
  const boundary = useFocusBoundary({ active: true, containerRef: container, returnFocusRef: returnFocus,
    initialFocusSelector: '[data-ui-test-focus-start]' });
  return <section ref={container} data-ui-settings-panel onKeyDown={boundary.handleKeyDown}>
    <button data-ui-test-focus-start>Back to Settings</button>{children}
  </section>;
}
async function mount(owner: Client, locale: "en" | "zh-CN", focusBoundary = false) {
  const i18n = createAppI18n(locale), onSnapshot = vi.fn();
  const models = <ModelsSection client={owner} onSnapshot={onSnapshot} onError={vi.fn()} />;
  await act(async () => root.render(<I18nextProvider i18n={i18n}>
    {focusBoundary ? <FocusBoundary>{models}</FocusBoundary> : models}
  </I18nextProvider>));
  return { onSnapshot, i18n, language: async (next: "en" | "zh-CN") => {
    await act(async () => { await i18n.changeLanguage(next); });
  } };
}
function el<T extends Element = HTMLElement>(selector: string): T {
  const element = document.querySelector(selector);
  if (!element) throw new Error(`Missing ${selector}`);
  return element as T;
}
async function click(selector: string) {
  await act(async () => el<HTMLButtonElement>(selector).click());
}
async function input(name: string, value: string) {
  const element = el<HTMLInputElement>(`input[name="${name}"]`);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function cancel(label: string) {
  const button = [...el('[data-ui-provider-form]').querySelectorAll("button")]
    .find(element => element.textContent?.trim() === label);
  if (!button) throw new Error(`Missing form command ${label}`);
  await act(async () => button.click());
}
async function submit() {
  await act(async () => el('[data-ui-provider-form]').dispatchEvent(new SubmitEvent("submit", { bubbles: true, cancelable: true })));
}
function expectNoMutations(owner: Client) {
  expect(owner.saveProvider).not.toHaveBeenCalled();
  expect(owner.removeProvider).not.toHaveBeenCalled();
  expect(owner.dispatchAction).not.toHaveBeenCalled();
  expect(owner.discoverProviderModels).not.toHaveBeenCalled();
}

function responsive(initial: boolean) {
  let matches = initial;
  const media = new EventTarget() as MediaQueryList;
  Object.defineProperty(media, "matches", { get: () => matches });
  Object.defineProperty(media, "media", { value: "(max-width: 760px)" });
  const added = vi.spyOn(media, "addEventListener"), removed = vi.spyOn(media, "removeEventListener");
  const matchMedia = window.matchMedia.bind(window);
  vi.spyOn(window, "matchMedia").mockImplementation(query => query.includes("max-width") ? media : matchMedia(query));
  return { added, removed, change: async (next: boolean) => {
    await act(async () => { matches = next; media.dispatchEvent(new Event("change")); });
  } };
}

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

it.each(["en", "zh-CN"] as const)("keeps icon-only catalog refresh named, guarded, and independent of the editable draft in %s", async locale => {
  let resolveRefresh!: (value: ModelCatalogRefreshResult) => void;
  let rejectRefresh!: (reason: Error) => void;
  const refreshModelCatalog = vi.fn(() => new Promise<ModelCatalogRefreshResult>((resolve, reject) => {
    resolveRefresh = resolve; rejectRefresh = reject;
  }));
  const owner = client([provider("openai", true)], { refreshModelCatalog });
  const mounted = await mount(owner, locale);
  await click('[data-ui-provider-edit="openai"]');
  const refresh = el<HTMLButtonElement>('[data-ui-action="refresh-model-catalog"]');
  const feedback = el('[data-ui-catalog-feedback]');
  const assertRefresh = (pending: boolean) => {
    expect(refresh.getAttribute("aria-label")).toBe(mounted.i18n.t(pending ? "updatingModels" : "updateModels", { ns: "settings" }));
    expect(refresh.title).toBe(mounted.i18n.t("updateModelsHint", { ns: "settings" }));
    expect(refresh.textContent).toBe("");
    expect(refresh.getAttribute("aria-busy")).toBe(String(pending));
    expect(refresh.disabled).toBe(pending);
    expect(refresh.querySelectorAll("svg")).toHaveLength(1);
    expect(refresh.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
    expect(refresh.querySelector(pending ? "[data-ui-icon=LoaderCircle]" : "[data-ui-icon=RefreshCw]")).not.toBeNull();
  };
  assertRefresh(false);
  for (const success of [true, false]) {
    await click('[data-ui-action="refresh-model-catalog"]'); assertRefresh(true);
    expect(feedback.getAttribute("role")).toBe("status");
    expect(feedback.getAttribute("aria-live")).toBe("polite");
    expect(feedback.textContent).toBe(mounted.i18n.t("updatingModels", { ns: "settings" }));
    await click('[data-ui-action="refresh-model-catalog"]');
    expect(refreshModelCatalog).toHaveBeenCalledTimes(success ? 1 : 2);
    await input("credential", "refresh-preserved-draft");
    const credential = el<HTMLInputElement>('input[name="credential"]');
    credential.focus();
    await mounted.language(mounted.i18n.language === "en" ? "zh-CN" : "en");
    expect(el('[data-ui-action="refresh-model-catalog"]')).toBe(refresh); assertRefresh(true);
    expect(document.activeElement).toBe(credential);
    expect(credential.closest("fieldset")?.disabled).toBe(false);
    await act(async () => {
      if (success) resolveRefresh({ kind: "web.model-catalog-refreshed", revision: "test-refresh", providerCount: 1,
        modelCount: 1, suggestions: { openai: ["openai-next-model"] } });
      else rejectRefresh(new Error("private-upstream-refresh-error"));
    });
    assertRefresh(false);
    expect(feedback.getAttribute("data-failed")).toBe(success ? null : "true");
    expect(feedback.textContent).toBe(mounted.i18n.t(success ? "modelsUpdated" : "modelCatalogRefreshFailed", { ns: "settings", count: 1 }));
    expect(document.body.textContent).not.toContain("private-upstream-refresh-error");
    expect(credential.value).toBe("refresh-preserved-draft");
    expect(el('[data-ui-provider-form]').getAttribute("data-ui-provider-saving")).toBe("false");
    expect(el('[data-ui-select="conversationModelId"]').textContent).toContain("openai-saved-model");
    expectNoMutations(owner);
  }
});

it.each(["en", "zh-CN"] as const)("keeps the modal draft confirmation named and focused across locale changes in %s", async locale => {
  const owner = client([provider("openai", true)]), mounted = await mount(owner, locale);
  await click('[data-ui-provider-edit="openai"]'); await input("credential", "inline-confirmation-secret");
  await click('[data-ui-action="cancel-provider-edit"]');
  const notice = el('[role="alertdialog"]'), keep = el('[data-ui-action="keep-provider-draft"]');
  for (const language of [locale, locale === "en" ? "zh-CN" : "en"] as const) {
    await mounted.language(language);
    expect(el('[role="alertdialog"]')).toBe(notice);
    expect(notice.getAttribute("aria-modal")).toBe("true");
    expect(document.getElementById(notice.getAttribute("aria-labelledby")!)?.textContent).toBe(mounted.i18n.t("unsavedProviderChanges", { ns: "settings" }));
    expect(notice.querySelectorAll("button")).toHaveLength(2);
    expect(notice.querySelector("h2")?.textContent).toBe(mounted.i18n.t("unsavedProviderChanges", { ns: "settings" }));
    expect(notice.querySelector("p")?.textContent).toBe(mounted.i18n.t("discardProviderChangesHint", { ns: "settings" }));
    expect(keep.textContent).toBe(mounted.i18n.t("keepEditing", { ns: "settings" }));
    expect(el('[data-ui-action="discard-provider-draft"]').textContent).toBe(mounted.i18n.t("discardChanges", { ns: "settings" }));
    expect(document.activeElement).toBe(keep);
    expect(notice.closest('[data-ui-editor-dialog]')).not.toBeNull();
    expect(notice.querySelector("svg, [role=dialog], [role=alertdialog]")).toBeNull();
    expect(notice.textContent).not.toContain("inline-confirmation-secret");
  }
  expectNoMutations(owner);
});

it("excludes collapsed provider details from the Settings focus boundary and preserves the accordion across widths", async () => {
  const media = responsive(true), owner = client([provider("openai", false), provider("deepseek", true)]);
  const mounted = await mount(owner, "en", true);
  await act(async () => new Promise<void>(resolve => requestAnimationFrame(() => resolve())));
  const detail = el<HTMLElement>('[data-ui-provider-detail-pane]');
  const navigation = el('[data-ui-provider-select="deepseek"]').closest("nav")!;
  expect(detail.hidden).toBe(true); expect(navigation.hidden).toBe(false);
  const start = el<HTMLButtonElement>('[data-ui-test-focus-start]');
  await act(async () => { start.focus(); start.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", shiftKey: true, bubbles: true, cancelable: true })); });
  expect(document.activeElement).toBe(el('[data-ui-provider-select="deepseek"]'));
  await click('[data-ui-provider-select="deepseek"]');
  expect(detail.hidden).toBe(false); expect(navigation.hidden).toBe(false);
  expect(el('[data-ui-provider-select="deepseek"]').getAttribute("aria-expanded")).toBe("true");
  expect(detail.closest("[hidden]")).toBeNull();
  await act(async () => { start.focus(); start.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", shiftKey: true, bubbles: true, cancelable: true })); });
  expect(document.activeElement).toBe(el('[data-ui-provider-remove="deepseek"]'));
  await media.change(false);
  expect(detail.hidden).toBe(false); expect(navigation.hidden).toBe(false);
  await mounted.language("zh-CN");
  expect(media.added).toHaveBeenCalledTimes(1);
  const listener = media.added.mock.calls[0]![1];
  await act(async () => root.unmount());
  expect(media.removed).toHaveBeenCalledExactlyOnceWith("change", listener);
  expectNoMutations(owner);
});

it("returns narrow-layout focus to the selected provider rather than the first row", async () => {
  responsive(true);
  const owner = client([provider("openai", false), provider("deepseek", true)]);
  await mount(owner, "en");
  await click('[data-ui-provider-select="deepseek"]'); await click('[data-ui-provider-select="deepseek"]');
  expect(document.activeElement).toBe(el('[data-ui-provider-select="deepseek"]'));
  expect(document.activeElement?.closest('[hidden]')).toBeNull();
  expectNoMutations(owner);
});

it("keeps focused draft fields visible when crossing the mobile breakpoint", async () => {
  const media = responsive(false), owner = client([provider("openai", true)]);
  await mount(owner, "en"); await click('[data-ui-provider-edit="openai"]');
  await input("credential", "responsive-draft");
  const credential = el<HTMLInputElement>('input[name="credential"]'); credential.focus();
  await media.change(true);
  expect(el<HTMLElement>('[data-ui-provider-detail-pane]').hidden).toBe(false);
  expect(document.activeElement).toBe(credential);
  expect(credential.closest('[hidden]')).toBeNull();
  expect(credential.value).toBe("responsive-draft");
  expectNoMutations(owner);
});

it("keeps provider-navigation focus visible when narrowing an already selected detail", async () => {
  const media = responsive(false), owner = client([provider("openai", true), provider("deepseek", false)]);
  await mount(owner, "en"); await click('[data-ui-provider-select="deepseek"]');
  const navigation = el<HTMLButtonElement>('[data-ui-provider-select="deepseek"]'); navigation.focus();
  await media.change(true);
  expect(document.activeElement?.closest('[hidden]')).toBeNull();
  expect(el('[data-ui-provider-select="deepseek"]').getAttribute('aria-current')).toBe("true");
  expectNoMutations(owner);
});

it("disables the dirty editor during confirmation and restores focus on keep and Escape", async () => {
  const owner = client([provider("openai", true)]);
  await mount(owner, "en"); await click('[data-ui-provider-edit="openai"]');
  await input("credential", "confirmation-draft");
  const credential = el<HTMLInputElement>('input[name="credential"]');
  await click('[data-ui-action="cancel-provider-edit"]');
  expect(credential.closest("fieldset")?.disabled).toBe(true);
  expect(el<HTMLButtonElement>('button[type="submit"]').disabled).toBe(true);
  expect(document.activeElement).toBe(el('[data-ui-action="keep-provider-draft"]'));
  await click('[data-ui-action="keep-provider-draft"]');
  expect(credential.closest("fieldset")?.disabled).toBe(false);
  expect(document.activeElement).toBe(credential);
  expect(credential.value).toBe("confirmation-draft");
  await click('[data-ui-action="cancel-provider-edit"]');
  await act(async () => el('[data-ui-action="keep-provider-draft"]').dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
  expect(document.querySelector('[data-ui-action="discard-provider-draft"]')).toBeNull();
  expect(document.activeElement).toBe(credential);
  expectNoMutations(owner);
});

it("wraps Settings focus to the discard command while the editor fieldsets are disabled", async () => {
  const owner = client([provider("openai", true)]);
  await mount(owner, "en", true);
  await act(async () => new Promise<void>(resolve => requestAnimationFrame(() => resolve())));
  await click('[data-ui-provider-edit="openai"]'); await input("credential", "disabled-editor-draft");
  const credential = el<HTMLInputElement>('input[name="credential"]'), matches = credential.matches.bind(credential);
  // happy-dom omits inherited fieldset disabling from :disabled matching.
  vi.spyOn(credential, "matches").mockImplementation(selector => selector === ":disabled" && credential.closest("fieldset")?.disabled
    ? true : matches(selector));
  await click('[data-ui-action="cancel-provider-edit"]');
  expect(credential.closest("fieldset")?.disabled).toBe(true);
  expect(el('[data-ui-editor-dialog]').contains(el('[data-ui-action="discard-provider-draft"]'))).toBe(true);
  await click('[data-ui-action="keep-provider-draft"]');
  expect(document.activeElement).toBe(credential);
  expectNoMutations(owner);
});

it.each(["en", "zh-CN"] as const)("opens the active provider overview and navigates without mutations in %s", async locale => {
  const owner = client([provider("openai", false), provider("deepseek", true)]);
  const mounted = await mount(owner, locale);
  expect(document.querySelector('[data-ui-provider-form]')).toBeNull();
  expect(document.querySelector('[data-ui-provider-edit="deepseek"]')).not.toBeNull();
  expect(document.querySelector('[data-ui-provider-edit="openai"]')).toBeNull();
  expect(document.body.textContent).toContain("deepseek-saved-model");
  const navigation = el('[data-ui-provider-select="deepseek"]');
  await mounted.language(locale === "en" ? "zh-CN" : "en");
  expect(el('[data-ui-provider-select="deepseek"]')).toBe(navigation);
  expect(document.querySelector('[data-ui-provider-edit="deepseek"]')).not.toBeNull();
  await click('[data-ui-provider-select="openai"]');
  expect(document.querySelector('[data-ui-provider-edit="openai"]')).not.toBeNull();
  expect(document.querySelector('[data-ui-provider-form]')).toBeNull();
  expect(owner.listProviders).toHaveBeenCalledTimes(1);
  expect(owner.readModelCatalog).toHaveBeenCalledTimes(1);
  expectNoMutations(owner);
});

it.each(["en", "zh-CN"] as const)("falls back to first-provider details and requires explicit add or edit in %s", async locale => {
  const owner = client([provider("openai", false), provider("deepseek", false)]);
  const mounted = await mount(owner, locale);
  expect(document.querySelector('[data-ui-provider-edit="openai"]')).not.toBeNull();
  expect(document.querySelector('[data-ui-provider-form]')).toBeNull();
  await click('[data-ui-provider-edit="openai"]');
  expect(el('[data-ui-select="conversationModelId"]').textContent).toContain("openai-saved-model");
  expect(el<HTMLInputElement>('input[name="credential"]').value).toBe("");
  await cancel(mounted.i18n.t("cancel", { ns: "settings" }));
  expect(document.querySelector('[data-ui-action="discard-provider-draft"]')).toBeNull();
  expect(document.querySelector('[data-ui-provider-form]')).toBeNull();
  await click('[data-ui-action="add-provider"]');
  expect(el<HTMLInputElement>('input[name="credential"]').value).toBe("");
  expect(el<HTMLButtonElement>('button[type="submit"]').disabled).toBe(true);
  expectNoMutations(owner);
});

it.each(["en", "zh-CN"] as const)("keeps or discards a dirty edit on cancel with locale continuity in %s", async locale => {
  const owner = client([provider("openai", true)]);
  const mounted = await mount(owner, locale);
  await click('[data-ui-provider-edit="openai"]'); await input("credential", "private-draft-key");
  const form = el('[data-ui-provider-form]'), credential = el<HTMLInputElement>('input[name="credential"]');
  credential.focus();
  await mounted.language(locale === "en" ? "zh-CN" : "en");
  expect(el('[data-ui-provider-form]')).toBe(form);
  expect(document.activeElement).toBe(credential);
  expect(credential.value).toBe("private-draft-key");
  await cancel(mounted.i18n.t("cancel", { ns: "settings" }));
  expect(document.querySelector('[data-ui-action="discard-provider-draft"]')).not.toBeNull();
  expect(form.getAttribute("data-ui-provider-saving")).toBe("false");
  expect(el<HTMLButtonElement>('button[type="submit"]').textContent?.trim()).toBe(mounted.i18n.t("saveChanges", { ns: "settings" }));
  expect(el<HTMLButtonElement>('button[type="submit"]').textContent).not.toContain(mounted.i18n.t("saving", { ns: "settings" }));
  await click('[data-ui-action="keep-provider-draft"]');
  expect(el('[data-ui-provider-form]')).toBe(form);
  expect(credential.value).toBe("private-draft-key");
  await cancel(mounted.i18n.t("cancel", { ns: "settings" }));
  await click('[data-ui-action="discard-provider-draft"]');
  expect(document.querySelector('[data-ui-provider-form]')).toBeNull();
  expect(document.querySelector('[data-ui-provider-edit="openai"]')).not.toBeNull();
  await click('[data-ui-provider-edit="openai"]');
  expect(el<HTMLInputElement>('input[name="credential"]').value).toBe("");
  expect(document.body.textContent).not.toContain("private-draft-key");
  expectNoMutations(owner);
});

it.each(["en", "zh-CN"] as const)("confirms leaving a dirty new provider before navigating in %s", async locale => {
  const owner = client([provider("openai", true), provider("deepseek", false)]);
  await mount(owner, locale); await click('[data-ui-action="add-provider"]');
  await input("credential", "new-connection-secret");
  const form = el('[data-ui-provider-form]');
  await click('[data-ui-provider-select="deepseek"]');
  await click('[data-ui-action="keep-provider-draft"]');
  expect(el('[data-ui-provider-form]')).toBe(form);
  expect(el<HTMLInputElement>('input[name="credential"]').value).toBe("new-connection-secret");
  await click('[data-ui-provider-select="deepseek"]');
  await click('[data-ui-action="discard-provider-draft"]');
  expect(document.querySelector('[data-ui-provider-form]')).toBeNull();
  expect(document.querySelector('[data-ui-provider-edit="deepseek"]')).not.toBeNull();
  await click('[data-ui-provider-edit="deepseek"]');
  expect(el<HTMLInputElement>('input[name="credential"]').value).toBe("");
  expectNoMutations(owner);
});

it.each(["en", "zh-CN"] as const)("shows saved details and resets only an explicit new form in %s", async locale => {
  const saved = provider("openai", true, "openai-next-model"), snapshot = {} as Snapshot;
  const owner = client([provider("openai", true)], {
    saveProvider: vi.fn(async () => ({ kind: "web.provider-mutated" as const, providers: list([saved]), snapshot })),
  });
  const mounted = await mount(owner, locale); await click('[data-ui-provider-edit="openai"]');
  await chooseOption(el<HTMLButtonElement>('[data-ui-select="conversationModelId"]'), "openai-next-model");
  await input("credential", "replacement-key"); await submit();
  expect(owner.saveProvider).toHaveBeenCalledExactlyOnceWith({ connectionId: "openai", presetId: "openai", conversationModelId: "openai-next-model", credential: "replacement-key", makeConversationActive: true });
  expect(mounted.onSnapshot).toHaveBeenCalledExactlyOnceWith(snapshot);
  expect(document.querySelector('[data-ui-provider-form]')).toBeNull();
  expect(document.querySelector('[data-ui-provider-edit="openai"]')).not.toBeNull();
  expect(document.body.textContent).toContain("openai-next-model");
  expect(document.body.textContent).not.toContain("replacement-key");
  await click('[data-ui-action="add-provider"]');
  expect(el<HTMLInputElement>('input[name="credential"]').value).toBe("");
  expect(el('[data-ui-select="conversationModelId"]').getAttribute("data-placeholder")).toBe("");
  expect(el<HTMLButtonElement>('button[type="submit"]').disabled).toBe(true);
  expect(owner.removeProvider).not.toHaveBeenCalled();
  expect(owner.dispatchAction).not.toHaveBeenCalled();
});

it.each(["en", "zh-CN"] as const)("selects the newly added provider details while retaining the other default in %s", async locale => {
  const existing = provider("deepseek", true), added = provider("openai", false, "openai-next-model");
  const owner = client([existing], {
    saveProvider: vi.fn(async () => ({ kind: "web.provider-mutated" as const, providers: list([existing, added]), snapshot: {} as Snapshot })),
  });
  await mount(owner, locale); await click('[data-ui-action="add-provider"]');
  await chooseOption(el<HTMLButtonElement>('[data-ui-select="conversationModelId"]'), "openai-next-model");
  await input("credential", "new-provider-key");
  expect(el<HTMLInputElement>('input[name="makeConversationActive"]').checked).toBe(false);
  await submit();
  expect(owner.saveProvider).toHaveBeenCalledExactlyOnceWith({ presetId: "openai", conversationModelId: "openai-next-model", credential: "new-provider-key", makeConversationActive: false });
  expect(document.querySelector('[data-ui-provider-form]')).toBeNull();
  expect(el('[data-ui-provider-details]').getAttribute('data-ui-provider-details')).toBe("openai");
  expect(el('[data-ui-provider-select="openai"]').getAttribute('aria-current')).toBe("true");
  expect(el('[data-ui-provider-select="deepseek"]').getAttribute('aria-current')).toBeNull();
  expect(document.body.textContent).not.toContain("new-provider-key");
  expect(owner.removeProvider).not.toHaveBeenCalled();
  expect(owner.dispatchAction).not.toHaveBeenCalled();
});

it.each(["en", "zh-CN"] as const)("preserves the expanded provider after confirming a dirty editor close in %s", async locale => {
  const owner = client([provider("openai", true), provider("deepseek", false)]);
  await mount(owner, locale);
  const section = el('[data-ui-provider-settings]');
  expect(section.getAttribute('data-ui-provider-mobile-detail')).toBe("false");
  await click('[data-ui-provider-select="deepseek"]');
  expect(section.getAttribute('data-ui-provider-mobile-detail')).toBe("true");
  await click('[data-ui-provider-select="deepseek"]');
  expect(section.getAttribute('data-ui-provider-mobile-detail')).toBe("false");
  await click('[data-ui-provider-select="deepseek"]'); await click('[data-ui-provider-edit="deepseek"]');
  await input("credential", "back-navigation-draft");
  await click('[data-ui-action="cancel-provider-edit"]'); await click('[data-ui-action="keep-provider-draft"]');
  expect(document.querySelector("[data-ui-editor-dialog]")).not.toBeNull();
  expect(section.getAttribute('data-ui-provider-mobile-detail')).toBe("false");
  expect(el<HTMLInputElement>('input[name="credential"]').value).toBe("back-navigation-draft");
  await click('[data-ui-action="cancel-provider-edit"]'); await click('[data-ui-action="discard-provider-draft"]');
  expect(section.getAttribute('data-ui-provider-mobile-detail')).toBe("true");
  expect(el('[data-ui-provider-select="deepseek"]').getAttribute('aria-expanded')).toBe("true");
  expect(document.querySelector('[data-ui-provider-form]')).toBeNull();
  expect(el('[data-ui-provider-select="deepseek"]').getAttribute('aria-current')).toBe("true");
  expectNoMutations(owner);
});

it.each(["en", "zh-CN"] as const)("confirms header deletion and falls back to remaining details then the empty list in %s", async locale => {
  const remaining = provider("openai", true), snapshot = {} as Snapshot;
  const removeProvider = vi.fn<NonNullable<Client["removeProvider"]>>()
    .mockResolvedValueOnce({ kind: "web.provider-mutated", providers: list([remaining]), snapshot })
    .mockResolvedValueOnce({ kind: "web.provider-mutated", providers: list([]), snapshot });
  const owner = client([provider("openai", false), provider("deepseek", true)], { removeProvider });
  const mounted = await mount(owner, locale);
  await click('[data-ui-provider-remove="deepseek"]');
  expect(removeProvider).not.toHaveBeenCalled();
  const keep = [...document.querySelectorAll("button")].find(button => button.textContent?.trim() === mounted.i18n.t("keep", { ns: "settings" }));
  if (!keep) throw new Error("Missing deletion keep command");
  await act(async () => keep.click());
  expect(document.querySelector('[data-ui-provider-remove-confirm]')).toBeNull();
  await click('[data-ui-provider-remove="deepseek"]'); await click('[data-ui-provider-remove-confirm="deepseek"]');
  expect(removeProvider).toHaveBeenNthCalledWith(1, { connectionId: "deepseek" });
  expect(document.querySelector('[data-ui-provider-edit="openai"]')).not.toBeNull();
  expect(document.querySelector('[data-ui-provider-form]')).toBeNull();
  await click('[data-ui-provider-remove="openai"]'); await click('[data-ui-provider-remove-confirm="openai"]');
  expect(removeProvider).toHaveBeenNthCalledWith(2, { connectionId: "openai" });
  expect(removeProvider).toHaveBeenCalledTimes(2);
  expect(document.querySelector('[data-ui-provider-form]')).toBeNull();
  await click('[data-ui-action="add-provider"]');
  expect(el<HTMLButtonElement>('button[type="submit"]').disabled).toBe(true);
  expect(owner.saveProvider).not.toHaveBeenCalled();
  expect(owner.dispatchAction).not.toHaveBeenCalled();
});

it("keeps failed removal in its modal, locks duplicate requests and retries the same connection explicitly", async () => {
  let reject!: (error: Error) => void;
  const snapshot = {} as Snapshot;
  const removeProvider = vi.fn<NonNullable<Client["removeProvider"]>>()
    .mockImplementationOnce(() => new Promise((_resolve, fail) => { reject = fail; }))
    .mockResolvedValueOnce({ kind: "web.provider-mutated", providers: list([]), snapshot });
  const owner = client([provider("openai", true)], { removeProvider });
  await mount(owner, "en");
  await click('[data-ui-provider-remove="openai"]');
  const dialog = el('[data-ui-settings-confirmation="provider-remove"]');
  expect(document.activeElement).toBe(el('[data-ui-settings-cancel-action="provider-remove"]'));
  await act(async () => {
    const confirm = el<HTMLButtonElement>('[data-ui-provider-remove-confirm="openai"]');
    confirm.click(); confirm.click();
  });
  expect(removeProvider).toHaveBeenCalledTimes(1);
  expect(el<HTMLButtonElement>('[data-ui-settings-cancel-action="provider-remove"]').disabled).toBe(true);
  await act(async () => dialog.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
  expect(el('[data-ui-settings-confirmation="provider-remove"]')).toBe(dialog);
  await act(async () => reject(new Error("PRIVATE_REMOVAL_CREDENTIAL")));
  expect(dialog.querySelector('[role="alert"]')?.textContent).toContain("Could not confirm removal");
  expect(document.body.textContent).not.toContain("PRIVATE_REMOVAL_CREDENTIAL");
  expect(document.activeElement).toBe(el('[data-ui-provider-remove-confirm="openai"]'));
  await click('[data-ui-provider-remove-confirm="openai"]');
  expect(removeProvider.mock.calls).toEqual([[{ connectionId: "openai" }], [{ connectionId: "openai" }]]);
  expect(document.querySelector('[data-ui-settings-confirmation="provider-remove"]')).toBeNull();
  expect(owner.saveProvider).not.toHaveBeenCalled();
});

it("keeps failed provider saves beside the form actions without discarding credentials", async () => {
  const owner = client([provider("openai", true)], { saveProvider: vi.fn(async () => { throw new Error("PRIVATE_SAVE_FAILURE"); }) });
  await mount(owner, "en");
  await click('[data-ui-provider-edit="openai"]'); await input("credential", "preserved-secret");
  await submit();
  expect(el('[data-ui-provider-form] [data-ui-form-actions] [role="alert"]').textContent).toBeTruthy();
  expect(el<HTMLInputElement>('input[name="credential"]').value).toBe("preserved-secret");
  expect(document.body.textContent).not.toContain("PRIVATE_SAVE_FAILURE");
  expect(owner.saveProvider).toHaveBeenCalledTimes(1);
  expect(owner.removeProvider).not.toHaveBeenCalled();
});

it("ignores a late removal from a replaced Client without changing its new providers or snapshot", async () => {
  let resolve!: (result: Awaited<ReturnType<NonNullable<Client["removeProvider"]>>>) => void;
  const first = client([provider("openai", true)], { removeProvider: vi.fn<NonNullable<Client["removeProvider"]>>(() => new Promise(done => { resolve = done; })) });
  const previous = await mount(first, "en");
  await click('[data-ui-provider-remove="openai"]'); await click('[data-ui-provider-remove-confirm="openai"]');
  const next = client([provider("deepseek", true)]), current = await mount(next, "en");
  await act(async () => resolve({ kind: "web.provider-mutated", providers: list([]), snapshot: {} as Snapshot }));
  expect(el('[data-ui-provider="deepseek"]')).toBeTruthy();
  expect(document.querySelector('[data-ui-provider="openai"]')).toBeNull();
  expect(document.querySelector('[data-ui-settings-confirmation]')).toBeNull();
  expect(previous.onSnapshot).not.toHaveBeenCalled(); expect(current.onSnapshot).not.toHaveBeenCalled();
  expect(next.removeProvider).not.toHaveBeenCalled(); expect(next.saveProvider).not.toHaveBeenCalled();
});
