import "../../src/assets/styles.css";
import { useLayoutEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import type { Snapshot } from "../../src/application/model.js";
import type {
  Client, DiscoverProviderModelsRequest, Provider, ProviderList,
  ProviderModelList, SaveProviderRequest, ModelCatalogRefreshResult,
} from "../../src/client/contracts.js";
import { AppLanguageProvider } from "../../src/i18n/provider.js";
import type { AppLocale } from "../../src/i18n/locale.js";
import { classes } from "../../src/ui/classes.js";
import { PortalContainerProvider } from "../../src/ui/primitives/portal.js";
import { ModelsSection } from "../../src/ui/settings/models.js";

type Entry = { method: string; source: number; input?: unknown; id?: number };
type Pending = {
  id: number;
  source: number;
  request: DiscoverProviderModelsRequest;
  resolve: (result: ProviderModelList) => void;
  reject: (error: Error) => void;
};
const parameters = new URLSearchParams(location.search);
const theme = parameters.get("theme") === "dark" ? "dark" : "light";
const ledger: Entry[] = [];
const pending = new Map<number, Pending>();
const pendingRefreshes = new Map<number, { source: number;
  resolve: (result: ModelCatalogRefreshResult) => void; reject: (error: Error) => void }>();
const references = new Map<string, Element | null>();
let providers: Provider[] = [];
let source = 0;
let nextDiscovery = 0;
let nextRefresh = 0;
let nextConnection = 0;
let snapshotNotifications = 0;
let failure: string | undefined;
let switchLocale: ((locale: AppLocale) => void) | undefined;
let switchClient: (() => void) | undefined;
let switchOnboarding: ((onboarding: boolean) => void) | undefined;
let refreshed = false;

function record(method: string, generation: number, input?: unknown, id?: number): void {
  ledger.push({ method, source: generation,
    ...(input === undefined ? {} : { input: structuredClone(input) }),
    ...(id === undefined ? {} : { id }),
  });
}

function unexpected(method: string, generation: number, input?: unknown): never {
  record(method, generation, input);
  failure = `Forbidden fixture operation: ${method}`;
  throw new Error(failure);
}

function providerList(): ProviderList {
  return { kind: "assistant-host.configured-provider-list", providers: structuredClone(providers) };
}

function suggestions(generation: number): Readonly<Record<string, readonly string[]>> {
  return { openai: generation > 0 ? ["gpt-new-source"] : refreshed
    ? ["gpt-test-refreshed", "gpt-test-alternative"]
    : ["gpt-test", "gpt-test-alternative", "gpt-unrelated", ...Array.from({ length: 9 }, (_, index) => `gpt-extra-${index}`)] };
}

function imageSuggestions(): Readonly<Record<string, readonly string[]>> {
  return { openai: refreshed ? ["gpt-image-refreshed", "gpt-image-alternative"] : ["gpt-image-fixture"] };
}

function refreshedCatalog(generation: number): ModelCatalogRefreshResult {
  const candidates = suggestions(generation);
  return { kind: "web.model-catalog-refreshed", revision: "browser-catalog-refreshed",
    providerCount: Object.keys(candidates).length,
    modelCount: Object.values(candidates).reduce((count, models) => count + models.length, 0),
    suggestions: candidates, imageGenerationSuggestions: imageSuggestions() };
}

function configured(request: SaveProviderRequest): Provider {
  const connectionId = request.connectionId ?? `browser-connection-${++nextConnection}`;
  const active = request.makeConversationActive === true;
  return { connectionId, providerId: request.presetId, presetId: request.presetId,
    ...(request.baseUrl === undefined ? {} : { baseUrl: request.baseUrl }),
    credentialConfigured: request.credential !== undefined ||
      providers.some(provider => provider.connectionId === connectionId && provider.credentialConfigured),
    active,
    endpoints: [{ id: `endpoint-${connectionId}`, protocol: { id: "openai-chat-completions" },
      model: { id: request.conversationModelId, operations: ["conversation"],
        inputModalities: request.conversationInputModalities ?? ["text"], outputModalities: ["text"],
        features: request.conversationFeatures ?? [] }, active },
      ...(request.imageGenerationModelId === undefined ? [] : [{ id: `image-${connectionId}`,
        protocol: { id: "openai-images" }, model: { id: request.imageGenerationModelId,
          operations: ["image.generate"], inputModalities: request.imageGenerationAcceptsImages ? ["text", "image"] : ["text"],
          outputModalities: ["image"], features: [] }, active: false }])],
  };
}

function createClient(generation: number): Client {
  return {
    readSnapshot: async () => unexpected("readSnapshot", generation),
    readInitialSnapshot: async () => unexpected("readInitialSnapshot", generation),
    dispatchAction: async action => unexpected("dispatchAction", generation, action),
    uploadAttachment: async request => unexpected("uploadAttachment", generation, request),
    prepareResourceDelivery: async request => unexpected("prepareResourceDelivery", generation, request),
    releaseResourceDelivery: async request => unexpected("releaseResourceDelivery", generation, request),
    setupImageGenerationAndContinue: async request => unexpected("setupImageGenerationAndContinue", generation, request),
    async listProviders() { record("listProviders", generation); return providerList(); },
    async readModelCatalog() {
      record("readModelCatalog", generation);
      return { kind: "web.model-catalog", suggestions: suggestions(generation), imageGenerationSuggestions: imageSuggestions() };
    },
    refreshModelCatalog() {
      const id = ++nextRefresh;
      record("refreshModelCatalog", generation, undefined, id);
      return new Promise((resolve, reject) => pendingRefreshes.set(id, { source: generation, resolve, reject }));
    },
    discoverProviderModels(request) {
      const id = ++nextDiscovery;
      record("discoverProviderModels", generation, request, id);
      return new Promise((resolve, reject) => pending.set(id, {
        id, source: generation, request: structuredClone(request), resolve, reject,
      }));
    },
    async saveProvider(request) {
      record("saveProvider", generation, request);
      const provider = configured(request);
      providers = providers.filter(candidate => candidate.connectionId !== provider.connectionId)
        .map(candidate => request.makeConversationActive
          ? { ...candidate, active: false, endpoints: candidate.endpoints.map(endpoint => ({ ...endpoint, active: false })) }
          : candidate);
      providers.push(provider);
      return { kind: "web.provider-mutated", providers: providerList(), snapshot: {} as Snapshot };
    },
    async removeProvider(request) {
      record("removeProvider", generation, request);
      providers = providers.filter(provider => provider.connectionId !== request.connectionId);
      return { kind: "web.provider-mutated", providers: providerList(), snapshot: {} as Snapshot };
    },
  };
}

function Fixture() {
  const [locale, setLocale] = useState<AppLocale>("en");
  const [onboarding, setOnboarding] = useState(false);
  const [client, setClient] = useState(() => createClient(source));
  const [container, setContainer] = useState<HTMLElement | null>(null);
  switchLocale = setLocale;
  switchOnboarding = setOnboarding;
  switchClient = () => { source += 1; setClient(createClient(source)); };
  useLayoutEffect(() => { document.documentElement.lang = locale; }, [locale]);
  return <AppLanguageProvider locale={locale}>
    <div ref={setContainer} className={classes("shell")} data-ui-assistant-shell data-theme={theme} lang={locale}>
      <PortalContainerProvider value={container}>
        <section className={classes(`settings-page ${onboarding ? "is-onboarding" : ""}`)}
          data-ui-settings-panel data-ui-settings-section="models">
        <div aria-hidden="true" hidden={onboarding} data-ui-proof-settings-nav-space />
        <main className={classes("settings-content")}>
          <div className={classes("settings-content-inner")}>
            <ModelsSection client={client} onboarding={onboarding}
              onSnapshot={() => { snapshotNotifications += 1; }} onError={() => {}} />
          </div>
        </main>
        </section>
      </PortalContainerProvider>
    </div>
  </AppLanguageProvider>;
}

const root = createRoot(document.getElementById("root")!);
root.render(<Fixture />);
Object.assign(window, { modelSelectionProof: {
  inspect: () => ({ ledger: structuredClone(ledger), providers: structuredClone(providers),
    pending: [...pending.values()].map(({ id, source, request }) => ({ id, source, request })),
    pendingRefreshes: [...pendingRefreshes].map(([id, request]) => ({ id, source: request.source })),
    source, snapshotNotifications, failure, locale: document.documentElement.lang }),
  locale: (locale: AppLocale) => {
    if (!switchLocale || !["en", "zh-CN"].includes(locale)) throw new Error("Fixture locale is unavailable");
    switchLocale(locale);
  },
  replaceClient: () => {
    if (!switchClient) throw new Error("Fixture client is unavailable");
    switchClient();
  },
  onboarding: (onboarding: boolean) => {
    if (!switchOnboarding) throw new Error("Fixture onboarding composition is unavailable");
    switchOnboarding(onboarding);
  },
  settleRefresh: (id: number, success: boolean) => {
    const request = pendingRefreshes.get(id);
    if (!request) throw new Error(`Missing deferred refresh: ${id}`);
    pendingRefreshes.delete(id);
    if (success) {
      refreshed = true;
      request.resolve(refreshedCatalog(request.source));
    } else request.reject(new Error("Isolated read-only catalog refresh failed"));
  },
  resolve: (id: number, ids: readonly string[]) => {
    const request = pending.get(id);
    if (!request) throw new Error(`Missing deferred discovery: ${id}`);
    pending.delete(id);
    request.resolve({ kind: "assistant-host.provider-model-list", source: "provider",
      models: ids.map(id => ({ id, ...(id === "custom-browser-model" ? { name: "Browser conversation" } : {}) })) });
  },
  reject: (id: number) => {
    const request = pending.get(id);
    if (!request) throw new Error(`Missing deferred discovery: ${id}`);
    pending.delete(id);
    request.reject(new Error("Isolated read-only discovery failed"));
  },
  remember: (name: string, selector: string) => { references.set(name, document.querySelector(selector)); },
  same: (name: string, selector: string) => references.get(name) === document.querySelector(selector),
  unmount: () => {
    root.unmount();
    for (const request of pending.values()) request.resolve({
      kind: "assistant-host.provider-model-list", source: "provider", models: [],
    });
    pending.clear();
    for (const request of pendingRefreshes.values()) request.resolve(refreshedCatalog(request.source));
    pendingRefreshes.clear();
    references.clear();
    switchLocale = undefined;
    switchClient = undefined;
    switchOnboarding = undefined;
  },
} });
