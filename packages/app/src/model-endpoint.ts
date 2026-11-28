import {
  PROVIDER_MODEL_LIMIT,
  prepareProviderModelsMutation,
  providerModelsKey,
  readProviderModelConfigurations,
  type WanexAppProviderModelConfiguration,
} from "./provider-models.js";
import {
  APP_PROVIDER_CONNECTIONS_KEY,
  readProviderConnectionCatalog,
  providerConnectionCatalogJson,
} from "./provider-connections.js";
import {
  modelReasoningStateKey,
  readModelReasoningState,
  modelReasoningState,
  modelReasoningStateJson,
  reconcileModelReasoning,
  type WanexAppModelReasoningState,
} from "./model-reasoning-state.js";
import {
  assertConversationModelSupported,
  modelEndpointFromJson,
  modelEndpointDigest,
  modelEndpointConfigKey,
  modelEndpointToJson,
  normalizeModelEndpoint,
  normalizeProviderConnection,
  providerConnectionDigest,
  readModelEndpoint,
} from "@wanex/runtime/provider";
import type { JsonValue, ModelEndpoint, ProviderConnection } from "@wanex/protocol";
import type { CoreStore } from "@wanex/storage";
import type {
  WanexAppModelEndpointListReadModel,
  WanexAppModelEndpointReadModel,
  WanexAppRemoveModelEndpointConnectionResult,
} from "./types-model-endpoint.js";
import {
  APP_MODEL_CAPABILITY_ROUTES_KEY,
  readWanexAppModelCapabilityRouteMap,
  wanexAppModelCapabilityRouteMapToJson,
} from "./model-capability-config.js";

export const APP_ACTIVE_MODEL_ENDPOINT_KEY = "wanex-app.modelEndpoint.activeEndpointId";
export const APP_MODEL_ENDPOINT_INDEX_KEY = "wanex-app.modelEndpoint.endpointIndex";

export async function upsertWanexAppModelEndpoint(options: {
  readonly storage: CoreStore;
  readonly modelEndpoint: ModelEndpoint;
  readonly makeActive?: boolean;
}): Promise<WanexAppModelEndpointReadModel> {
  const [endpoint] = await upsertWanexAppModelEndpointSet({
    storage: options.storage,
    modelEndpoints: [options.modelEndpoint],
    ...(options.makeActive === true ? { makeActiveEndpointId: options.modelEndpoint.id } : {}),
    activateByDefault: options.makeActive !== false,
  });
  if (endpoint === undefined) throw new Error("model endpoint write disappeared");
  return endpoint;
}

export async function replaceWanexAppConnectedModelEndpoints(options: {
  readonly storage: CoreStore;
  readonly expectedModelConfigurationDigest?: string | null;
  readonly expectedConnectionDigest?: string | null;
  readonly expectedPreviousEndpoints?: readonly { readonly id: string; readonly digest: string }[];
  readonly reasoningTemplates?: import("./types-model-endpoint.js").WanexAppReplaceConnectedModelEndpointsRequest["reasoningTemplates"];
  readonly connection: ProviderConnection;
  readonly modelConfigurations?: readonly WanexAppProviderModelConfiguration[];
  readonly endpoints: readonly Omit<ModelEndpoint, "connection">[];
  readonly makeActiveEndpointId?: string;
  readonly activateByDefault?: boolean;
}): Promise<readonly WanexAppModelEndpointReadModel[]> {
  const outcome = await applyWanexAppModelEndpointConnectionMutation({
    storage: options.storage,
    connectionId: options.connection.id,
    connection: normalizeProviderConnection(options.connection),
    ...(options.modelConfigurations === undefined
      ? {}
      : { modelConfigurations: options.modelConfigurations }),
    ...(options.expectedConnectionDigest === undefined
      ? {}
      : { expectedConnectionDigest: options.expectedConnectionDigest }),
    ...(options.expectedModelConfigurationDigest === undefined
      ? {}
      : { expectedModelConfigurationDigest: options.expectedModelConfigurationDigest }),
    ...(options.expectedPreviousEndpoints === undefined
      ? {}
      : { expectedPreviousEndpoints: options.expectedPreviousEndpoints }),
    ...(options.reasoningTemplates === undefined
      ? {}
      : { reasoningTemplates: options.reasoningTemplates }),
    replacements: options.endpoints.map((endpoint) => ({
      ...endpoint,
      connection: options.connection,
    })),
    ...(options.makeActiveEndpointId === undefined
      ? {}
      : { makeActiveEndpointId: options.makeActiveEndpointId }),
    ...(options.activateByDefault === undefined
      ? {}
      : { activateByDefault: options.activateByDefault }),
  });
  return outcome.replacements;
}

export async function removeWanexAppModelEndpointConnection(options: {
  readonly storage: CoreStore;
  readonly connectionId: string;
  readonly expectedModelConfigurationDigest?: string | null;
  readonly expectedConnectionDigest?: string | null;
  readonly expectedPreviousEndpoints?: readonly { readonly id: string; readonly digest: string }[];
}): Promise<WanexAppRemoveModelEndpointConnectionResult> {
  const outcome = await applyWanexAppModelEndpointConnectionMutation({
    storage: options.storage,
    connectionId: options.connectionId,
    ...(options.expectedConnectionDigest === undefined
      ? {}
      : { expectedConnectionDigest: options.expectedConnectionDigest }),
    ...(options.expectedModelConfigurationDigest === undefined
      ? {}
      : { expectedModelConfigurationDigest: options.expectedModelConfigurationDigest }),
    ...(options.expectedPreviousEndpoints === undefined
      ? {}
      : { expectedPreviousEndpoints: options.expectedPreviousEndpoints }),
    replacements: [],
  });
  return {
    connectionId: options.connectionId,
    removedEndpointIds: outcome.removedEndpointIds,
    ...(outcome.activeEndpointId === null ? {} : { activeEndpointId: outcome.activeEndpointId }),
  };
}

export async function upsertWanexAppSiblingModelEndpoint(options: {
  readonly storage: CoreStore;
  readonly sourceEndpointId: string;
  readonly endpoint: Omit<ModelEndpoint, "connection">;
  readonly makeActive?: boolean;
}): Promise<WanexAppModelEndpointReadModel> {
  const source = await readModelEndpoint(options.storage, options.sourceEndpointId);
  if (source === null) {
    throw new Error(`source model endpoint not found: ${options.sourceEndpointId}`);
  }
  if (source.connection.secretRef === undefined) {
    throw new Error(
      `source model endpoint has no configured credential: ${options.sourceEndpointId}`,
    );
  }
  return await upsertWanexAppModelEndpoint({
    storage: options.storage,
    modelEndpoint: {
      ...options.endpoint,
      connection: source.connection,
    },
    ...(options.makeActive === undefined ? {} : { makeActive: options.makeActive }),
  });
}

export async function setWanexAppActiveModelEndpoint(options: {
  readonly reasoning?: { readonly optionId: string | null; readonly expectedDigest: string };
  readonly storage: CoreStore;
  readonly endpointId: string;
}): Promise<WanexAppModelEndpointReadModel> {
  const endpoint = await readModelEndpoint(options.storage, options.endpointId);
  if (endpoint === null) {
    throw new Error(`model endpoint not found: ${options.endpointId}`);
  }
  assertConversationEndpoint(endpoint);
  if (options.reasoning !== undefined) {
    const key = modelEndpointConfigKey(options.endpointId);
    const entry = await options.storage.getConfigEntry(key);
    const active = await options.storage.getConfigEntry(APP_ACTIVE_MODEL_ENDPOINT_KEY);
    if (entry === null || active?.value !== options.endpointId)
      throw new Error("active model changed; refresh before selecting reasoning");
    const current = modelEndpointFromJson(entry.value);
    if (modelEndpointDigest(current) !== options.reasoning.expectedDigest)
      throw new Error("model configuration changed; refresh before selecting reasoning");
    const { reasoningOptionId: _old, ...base } = current;
    const next = normalizeModelEndpoint({
      ...base,
      ...(options.reasoning.optionId === null
        ? {}
        : { reasoningOptionId: options.reasoning.optionId }),
    });
    const stateKey = modelReasoningStateKey(current.id);
    const stateEntry = await options.storage.getConfigEntry(stateKey);
    const { notice: _notice, ...reasoningState } = modelReasoningState(
      stateEntry?.value ?? null,
      current,
    );
    const applied = await options.storage.compareAndApplyConfigMutations({
      conditions: [
        { key, expectedRevision: entry.revision },
        { key: APP_ACTIVE_MODEL_ENDPOINT_KEY, expectedRevision: active.revision },
        { key: stateKey, expectedRevision: stateEntry?.revision ?? null },
      ],
      puts: [
        { key, value: modelEndpointToJson(next) },
        { key: stateKey, value: modelReasoningStateJson(reasoningState) },
      ],
      deletes: [],
    });
    if (applied.kind !== "applied")
      throw new Error("model configuration changed; refresh before selecting reasoning");
    return await projectStoredModelEndpoint(options.storage, next, options.endpointId);
  }
  await options.storage.applyConfigMutations({
    puts: [
      { key: APP_ACTIVE_MODEL_ENDPOINT_KEY, value: options.endpointId },
      {
        key: APP_MODEL_ENDPOINT_INDEX_KEY,
        value: addEndpointId(
          await readModelEndpointIndex(options.storage),
          options.endpointId,
        ) as JsonValue,
      },
    ],
    deletes: [],
  });
  return await projectStoredModelEndpoint(options.storage, endpoint, options.endpointId);
}

async function upsertWanexAppModelEndpointSet(options: {
  readonly storage: CoreStore;
  readonly modelEndpoints: readonly ModelEndpoint[];
  readonly makeActiveEndpointId?: string;
  readonly activateByDefault?: boolean;
}): Promise<readonly WanexAppModelEndpointReadModel[]> {
  if (options.modelEndpoints.length === 0 || options.modelEndpoints.length > PROVIDER_MODEL_LIMIT) {
    throw new Error("model endpoint set must contain 1 to 512 endpoints");
  }
  let endpoints = options.modelEndpoints.map(normalizeModelEndpoint);
  const endpointIds = endpoints.map((endpoint) => endpoint.id);
  if (new Set(endpointIds).size !== endpointIds.length) {
    throw new Error("model endpoint set IDs must be unique");
  }

  const catalog = await readProviderConnectionCatalog(options.storage);
  const connections = new Map(catalog.connections.map((connection) => [connection.id, connection]));
  for (const endpoint of endpoints) {
    const previous = connections.get(endpoint.connection.id);
    if (
      previous !== undefined &&
      providerConnectionDigest(previous) !== providerConnectionDigest(endpoint.connection)
    ) {
      throw new Error("provider connection changes require replacing its model endpoint set");
    }
    connections.set(endpoint.connection.id, endpoint.connection);
  }
  const inventories = await Promise.all(
    [...new Set(endpoints.map((endpoint) => endpoint.connection.id))].map((connectionId) =>
      prepareProviderModelsMutation({
        storage: options.storage,
        connectionId,
        endpoints: endpoints.filter((endpoint) => endpoint.connection.id === connectionId),
        replace: false,
      }),
    ),
  );
  const [indexEntry, activeEntry] = await Promise.all([
    options.storage.getConfigEntry(APP_MODEL_ENDPOINT_INDEX_KEY),
    options.storage.getConfigEntry(APP_ACTIVE_MODEL_ENDPOINT_KEY),
  ]);
  const currentIndex = await readModelEndpointIndex(options.storage);
  const endpointEntries = await Promise.all(
    endpoints.map((endpoint) =>
      options.storage.getConfigEntry(modelEndpointConfigKey(endpoint.id)),
    ),
  );
  const stateEntries = await Promise.all(
    endpoints.map((endpoint) =>
      options.storage.getConfigEntry(modelReasoningStateKey(endpoint.id)),
    ),
  );
  const reasoningStates = new Map<string, WanexAppModelReasoningState>();
  endpoints = endpoints.map((requested, i) => {
    const previous =
      endpointEntries[i] === null || endpointEntries[i] === undefined
        ? undefined
        : modelEndpointFromJson(endpointEntries[i]!.value);
    const state = modelReasoningState(stateEntries[i]?.value ?? null, previous ?? requested);
    const next = reconcileModelReasoning(previous, requested, state);
    reasoningStates.set(requested.id, next.state);
    return next.endpoint;
  });
  const currentActiveEndpointId = await readActiveModelEndpointId(options.storage);
  const explicitActiveEndpointId = options.makeActiveEndpointId;
  if (explicitActiveEndpointId !== undefined && !endpointIds.includes(explicitActiveEndpointId)) {
    throw new Error("active model endpoint must belong to the endpoint set");
  }
  const replacementForCurrentActive = endpoints.find(
    (endpoint) => endpoint.id === currentActiveEndpointId,
  );
  if (replacementForCurrentActive !== undefined) {
    assertConversationEndpoint(replacementForCurrentActive);
  }
  const explicitActive = endpoints.find((endpoint) => endpoint.id === explicitActiveEndpointId);
  if (explicitActive !== undefined) assertConversationEndpoint(explicitActive);

  const defaultActive =
    explicitActiveEndpointId === undefined &&
    options.activateByDefault !== false &&
    activeEntry === null &&
    currentActiveEndpointId === null
      ? endpoints.find(supportsConversation)?.id
      : undefined;
  const activeEndpointId = explicitActiveEndpointId ?? defaultActive ?? currentActiveEndpointId;
  const index = addEndpointIds(currentIndex, endpointIds);
  const applied = await options.storage.compareAndApplyConfigMutations({
    conditions: [
      ...inventories.map((inventory) => ({
        key: inventory.key,
        expectedRevision: inventory.revision,
      })),
      { key: APP_PROVIDER_CONNECTIONS_KEY, expectedRevision: catalog.revision },
      { key: APP_MODEL_ENDPOINT_INDEX_KEY, expectedRevision: indexEntry?.revision ?? null },
      { key: APP_ACTIVE_MODEL_ENDPOINT_KEY, expectedRevision: activeEntry?.revision ?? null },
      ...endpoints.flatMap((endpoint, i) => [
        {
          key: modelEndpointConfigKey(endpoint.id),
          expectedRevision: endpointEntries[i]?.revision ?? null,
        },
        {
          key: modelReasoningStateKey(endpoint.id),
          expectedRevision: stateEntries[i]?.revision ?? null,
        },
      ]),
    ],
    puts: [
      ...inventories.map(({ key, value }) => ({ key, value })),
      {
        key: APP_PROVIDER_CONNECTIONS_KEY,
        value: providerConnectionCatalogJson([...connections.values()]),
      },
      ...[...reasoningStates].map(([id, state]) => ({
        key: modelReasoningStateKey(id),
        value: modelReasoningStateJson(state),
      })),
      ...endpoints.map((endpoint) => ({
        key: modelEndpointConfigKey(endpoint.id),
        value: modelEndpointToJson(endpoint),
      })),
      { key: APP_MODEL_ENDPOINT_INDEX_KEY, value: index as JsonValue },
      ...(activeEndpointId === null
        ? []
        : [{ key: APP_ACTIVE_MODEL_ENDPOINT_KEY, value: activeEndpointId }]),
    ],
    deletes: [],
  });
  if (applied.kind !== "applied") throw new Error("model configuration changed during update");
  return await Promise.all(
    endpoints.map((endpoint) =>
      projectStoredModelEndpoint(options.storage, endpoint, activeEndpointId),
    ),
  );
}

async function applyWanexAppModelEndpointConnectionMutation(options: {
  readonly storage: CoreStore;
  readonly expectedModelConfigurationDigest?: string | null;
  readonly expectedConnectionDigest?: string | null;
  readonly expectedPreviousEndpoints?: readonly { readonly id: string; readonly digest: string }[];
  readonly reasoningTemplates?: import("./types-model-endpoint.js").WanexAppReplaceConnectedModelEndpointsRequest["reasoningTemplates"];
  readonly connectionId: string;
  readonly connection?: ProviderConnection;
  readonly modelConfigurations?: readonly WanexAppProviderModelConfiguration[];
  readonly replacements: readonly ModelEndpoint[];
  readonly makeActiveEndpointId?: string;
  readonly activateByDefault?: boolean;
}): Promise<{
  readonly replacements: readonly WanexAppModelEndpointReadModel[];
  readonly removedEndpointIds: readonly string[];
  readonly activeEndpointId: string | null;
}> {
  if (options.connectionId.trim().length === 0) {
    throw new Error("model endpoint connection id must not be empty");
  }
  if (options.replacements.length > PROVIDER_MODEL_LIMIT) {
    throw new Error("model endpoint connection must contain at most 512 endpoints");
  }
  let replacements = options.replacements.map(normalizeModelEndpoint);
  if (replacements.some((endpoint) => endpoint.connection.id !== options.connectionId)) {
    throw new Error("replacement endpoints must share the target connection");
  }
  const replacementIds = replacements.map((endpoint) => endpoint.id);
  if (new Set(replacementIds).size !== replacementIds.length) {
    throw new Error("model endpoint set IDs must be unique");
  }
  if (
    options.makeActiveEndpointId !== undefined &&
    !replacementIds.includes(options.makeActiveEndpointId)
  ) {
    throw new Error("active model endpoint must belong to the endpoint set");
  }
  const explicitActive = replacements.find(
    (endpoint) => endpoint.id === options.makeActiveEndpointId,
  );
  if (explicitActive !== undefined) assertConversationEndpoint(explicitActive);

  const catalog = await readProviderConnectionCatalog(options.storage);
  const currentConnection = catalog.connections.find(
    (connection) => connection.id === options.connectionId,
  );
  const currentConnectionDigest =
    currentConnection === undefined ? null : providerConnectionDigest(currentConnection);
  if (
    options.expectedConnectionDigest !== undefined &&
    options.expectedConnectionDigest !== currentConnectionDigest
  ) {
    throw new Error("provider configuration changed before credential commit");
  }
  const nextConnection =
    options.connection === undefined ? undefined : normalizeProviderConnection(options.connection);
  if (nextConnection !== undefined && nextConnection.id !== options.connectionId)
    throw new Error("provider connection identity mismatch");
  if (
    replacements.some(
      (endpoint) =>
        nextConnection === undefined ||
        providerConnectionDigest(endpoint.connection) !== providerConnectionDigest(nextConnection),
    )
  ) {
    throw new Error("replacement endpoints must use the exact provider connection");
  }
  const nextConnections = catalog.connections.filter(
    (connection) => connection.id !== options.connectionId,
  );
  if (nextConnection !== undefined) nextConnections.push(nextConnection);
  const inventory =
    nextConnection === undefined
      ? await readProviderModelConfigurations(options.storage, options.connectionId)
      : await prepareProviderModelsMutation({
          storage: options.storage,
          connectionId: options.connectionId,
          endpoints: replacements,
          replace: true,
          ...(options.modelConfigurations === undefined
            ? {}
            : { models: options.modelConfigurations }),
          ...(options.expectedModelConfigurationDigest === undefined
            ? {}
            : { expectedDigest: options.expectedModelConfigurationDigest }),
        });
  if (
    nextConnection === undefined &&
    options.expectedModelConfigurationDigest !== undefined &&
    options.expectedModelConfigurationDigest !== ("digest" in inventory ? inventory.digest : null)
  ) {
    throw new Error("provider models changed before configuration commit");
  }
  const rootEntries = await Promise.all(
    [
      APP_MODEL_ENDPOINT_INDEX_KEY,
      APP_ACTIVE_MODEL_ENDPOINT_KEY,
      APP_MODEL_CAPABILITY_ROUTES_KEY,
    ].map((key) => options.storage.getConfigEntry(key)),
  );
  const [currentIndex, currentActiveEndpointId, currentRoutes] = await Promise.all([
    readModelEndpointIndex(options.storage),
    readActiveModelEndpointId(options.storage),
    readWanexAppModelCapabilityRouteMap(options.storage),
  ]);
  const identities = [...new Set([...currentIndex, ...replacementIds])];
  const endpointEntries = await Promise.all(
    identities.map((id) => options.storage.getConfigEntry(modelEndpointConfigKey(id))),
  );
  const stateEntries = await Promise.all(
    identities.map((id) => options.storage.getConfigEntry(modelReasoningStateKey(id))),
  );
  const currentEndpoints = endpointEntries.flatMap((entry) =>
    entry === null ? [] : [modelEndpointFromJson(entry.value)],
  );
  if (options.expectedPreviousEndpoints !== undefined) {
    const current = currentEndpoints.filter(
      (endpoint) => endpoint.connection.id === options.connectionId,
    );
    const expected = options.expectedPreviousEndpoints;
    if (
      new Set(expected.map((endpoint) => endpoint.id)).size !== expected.length ||
      expected.length !== current.length ||
      current.some(
        (endpoint) =>
          !expected.some(
            (value) => value.id === endpoint.id && value.digest === modelEndpointDigest(endpoint),
          ),
      )
    )
      throw new Error("provider configuration changed before credential commit");
  }
  if (
    options.reasoningTemplates?.some(
      (value, index, values) =>
        !replacementIds.includes(value.endpointId) ||
        values.findIndex((candidate) => candidate.endpointId === value.endpointId) !== index,
    )
  )
    throw new Error("invalid reasoning template endpoint set");
  const reasoningStates = new Map<string, WanexAppModelReasoningState>();
  replacements = replacements.map((requested) => {
    const previous = currentEndpoints.find((endpoint) => endpoint.id === requested.id);
    const state = modelReasoningState(
      stateEntries[identities.indexOf(requested.id)]?.value ?? null,
      previous ?? requested,
    );
    const result = reconcileModelReasoning(
      previous,
      requested,
      state,
      options.reasoningTemplates?.find((value) => value.endpointId === requested.id)?.template,
    );
    reasoningStates.set(requested.id, result.state);
    return normalizeModelEndpoint(result.endpoint);
  });
  for (const replacement of replacements) {
    const collision = currentEndpoints.find(
      (endpoint) =>
        endpoint.id === replacement.id && endpoint.connection.id !== options.connectionId,
    );
    if (collision !== undefined) {
      throw new Error(`model endpoint belongs to another connection: ${replacement.id}`);
    }
  }

  const removed = currentEndpoints.filter(
    (endpoint) =>
      endpoint.connection.id === options.connectionId && !replacementIds.includes(endpoint.id),
  );
  const retained = currentEndpoints.filter(
    (endpoint) => endpoint.connection.id !== options.connectionId,
  );
  const finalEndpoints = [...retained, ...replacements].sort((left, right) =>
    left.id < right.id ? -1 : left.id > right.id ? 1 : 0,
  );
  const currentActiveStillValid = finalEndpoints.find(
    (endpoint) => endpoint.id === currentActiveEndpointId && supportsConversation(endpoint),
  );
  const shouldSelectDefault =
    options.makeActiveEndpointId !== undefined ||
    (rootEntries[1] === null &&
      nextConnection !== undefined &&
      !currentEndpoints.some(supportsConversation) &&
      options.activateByDefault !== false);
  const activeEndpointId =
    options.makeActiveEndpointId ??
    currentActiveStillValid?.id ??
    (shouldSelectDefault ? (finalEndpoints.find(supportsConversation)?.id ?? null) : null);
  const validRoutes = Object.fromEntries(
    Object.entries(currentRoutes).filter(([operation, endpointId]) => {
      const endpoint = finalEndpoints.find((candidate) => candidate.id === endpointId);
      return endpoint?.model.operations.some((candidate) => candidate === operation) === true;
    }),
  );
  const removedEndpointIds = removed.map((endpoint) => endpoint.id).sort();
  const applied = await options.storage.compareAndApplyConfigMutations({
    conditions: [
      { key: providerModelsKey(options.connectionId), expectedRevision: inventory.revision },
      { key: APP_PROVIDER_CONNECTIONS_KEY, expectedRevision: catalog.revision },
      ...[
        APP_MODEL_ENDPOINT_INDEX_KEY,
        APP_ACTIVE_MODEL_ENDPOINT_KEY,
        APP_MODEL_CAPABILITY_ROUTES_KEY,
      ].map((key, i) => ({ key, expectedRevision: rootEntries[i]?.revision ?? null })),
      ...identities.flatMap((id, i) => [
        ...(replacementIds.includes(id) ||
        currentEndpoints.some(
          (endpoint) => endpoint.id === id && endpoint.connection.id === options.connectionId,
        )
          ? [
              {
                key: modelEndpointConfigKey(id),
                expectedRevision: endpointEntries[i]?.revision ?? null,
              },
            ]
          : []),
        ...(replacementIds.includes(id)
          ? [
              {
                key: modelReasoningStateKey(id),
                expectedRevision: stateEntries[i]?.revision ?? null,
              },
            ]
          : []),
      ]),
    ],
    puts: [
      ...("value" in inventory
        ? [{ key: providerModelsKey(options.connectionId), value: inventory.value }]
        : []),
      { key: APP_PROVIDER_CONNECTIONS_KEY, value: providerConnectionCatalogJson(nextConnections) },
      ...[...reasoningStates].map(([id, state]) => ({
        key: modelReasoningStateKey(id),
        value: modelReasoningStateJson(state),
      })),
      ...replacements.map((endpoint) => ({
        key: modelEndpointConfigKey(endpoint.id),
        value: modelEndpointToJson(endpoint),
      })),
      {
        key: APP_MODEL_ENDPOINT_INDEX_KEY,
        value: finalEndpoints.map((endpoint) => endpoint.id) as JsonValue,
      },
      {
        key: APP_MODEL_CAPABILITY_ROUTES_KEY,
        value: wanexAppModelCapabilityRouteMapToJson(validRoutes),
      },
      ...(activeEndpointId === null
        ? []
        : [{ key: APP_ACTIVE_MODEL_ENDPOINT_KEY, value: activeEndpointId }]),
    ],
    deletes: [
      ...(nextConnection === undefined && inventory.revision !== null
        ? [providerModelsKey(options.connectionId)]
        : []),
      ...removedEndpointIds.map(modelEndpointConfigKey),
      ...(activeEndpointId === null && rootEntries[1] !== null
        ? [APP_ACTIVE_MODEL_ENDPOINT_KEY]
        : []),
    ],
  });
  if (applied.kind !== "applied")
    throw new Error("provider configuration changed during replacement");
  // Retired UI metadata is unreachable once its endpoint is removed. Clean it
  // separately; removed endpoints cannot retain UI metadata authority.
  await Promise.all(
    removedEndpointIds.map(async (id) => {
      const old = stateEntries[identities.indexOf(id)];
      if (old === null || old === undefined) return;
      try {
        await options.storage.compareAndApplyConfigMutations({
          conditions: [
            { key: modelEndpointConfigKey(id), expectedRevision: null },
            { key: modelReasoningStateKey(id), expectedRevision: old.revision },
          ],
          puts: [],
          deletes: [modelReasoningStateKey(id)],
        });
      } catch {
        /* Safe to leave unreachable display metadata; never undo the committed provider graph. */
      }
    }),
  );
  return {
    replacements: await Promise.all(
      replacements.map((endpoint) =>
        projectStoredModelEndpoint(options.storage, endpoint, activeEndpointId),
      ),
    ),
    removedEndpointIds,
    activeEndpointId,
  };
}

function assertConversationEndpoint(endpoint: ModelEndpoint): void {
  assertConversationModelSupported(endpoint.protocol.id, endpoint.model);
}

function supportsConversation(endpoint: ModelEndpoint): boolean {
  try {
    assertConversationEndpoint(endpoint);
    return true;
  } catch {
    return false;
  }
}

export async function readWanexAppActiveModelEndpoint(
  storage: CoreStore,
): Promise<WanexAppModelEndpointReadModel | null> {
  const activeEndpointId = await readActiveModelEndpointId(storage);
  if (activeEndpointId === null) {
    return null;
  }
  const endpoint = await readModelEndpoint(storage, activeEndpointId);
  if (endpoint === null) {
    throw new Error(`model endpoint not found: ${activeEndpointId}`);
  }
  return await projectStoredModelEndpoint(storage, endpoint, activeEndpointId);
}

export async function readWanexAppModelEndpoint(options: {
  readonly storage: CoreStore;
  readonly endpointId: string;
}): Promise<WanexAppModelEndpointReadModel | null> {
  const endpoint = await readModelEndpoint(options.storage, options.endpointId);
  if (endpoint === null) {
    return null;
  }
  return await projectStoredModelEndpoint(
    options.storage,
    endpoint,
    await readActiveModelEndpointId(options.storage),
  );
}

export async function listWanexAppModelEndpoints(
  storage: CoreStore,
): Promise<WanexAppModelEndpointListReadModel> {
  const activeEndpointId = await readActiveModelEndpointId(storage);
  const endpoints = (
    await Promise.all(
      (await readModelEndpointIndex(storage)).map(async (endpointId) => {
        const endpoint = await readModelEndpoint(storage, endpointId);
        return endpoint === null
          ? null
          : await projectStoredModelEndpoint(storage, endpoint, activeEndpointId);
      }),
    )
  ).filter((endpoint): endpoint is WanexAppModelEndpointReadModel => endpoint !== null);
  return {
    ...(activeEndpointId === null ? {} : { activeEndpointId }),
    endpoints,
  };
}

export async function listWanexAppModelEndpointValues(
  storage: CoreStore,
): Promise<readonly ModelEndpoint[]> {
  return (
    await Promise.all(
      (await readModelEndpointIndex(storage)).map((endpointId) =>
        readModelEndpoint(storage, endpointId),
      ),
    )
  ).filter((endpoint): endpoint is ModelEndpoint => endpoint !== null);
}

export async function readWanexAppActiveModelEndpointId(
  storage: CoreStore,
): Promise<string | undefined> {
  return (await readActiveModelEndpointId(storage)) ?? undefined;
}

export async function requireWanexAppActiveModelEndpointId(storage: CoreStore): Promise<string> {
  const endpointId = await readActiveModelEndpointId(storage);
  if (endpointId === null) {
    throw new Error("app active model endpoint is not configured");
  }
  return endpointId;
}

export function projectModelEndpointReadModel(
  endpoint: ModelEndpoint,
  activeEndpointId: string | null,
  reasoningState?: WanexAppModelReasoningState,
): WanexAppModelEndpointReadModel {
  const normalized = modelEndpointFromJson(modelEndpointToJson(endpoint));
  return {
    id: normalized.id,
    ...(reasoningState?.template === undefined
      ? {}
      : { reasoningTemplate: reasoningState.template }),
    ...(reasoningState?.notice === undefined ? {} : { reasoningNotice: reasoningState.notice }),
    ...(normalized.model.reasoning === undefined && reasoningState?.notice === undefined
      ? {}
      : { endpointDigest: modelEndpointDigest(normalized) }),
    ...(normalized.reasoningOptionId === undefined
      ? {}
      : { reasoningOptionId: normalized.reasoningOptionId }),
    connection: {
      id: normalized.connection.id,
      providerId: normalized.connection.providerId,
      ...(normalized.connection.baseUrl === undefined
        ? {}
        : { baseUrl: normalized.connection.baseUrl }),
    },
    protocol: normalized.protocol,
    model: normalized.model,
    credentialConfigured: normalized.connection.secretRef !== undefined,
    active: normalized.id === activeEndpointId,
  };
}

async function readActiveModelEndpointId(storage: CoreStore): Promise<string | null> {
  const value = await storage.getConfig(APP_ACTIVE_MODEL_ENDPOINT_KEY);
  if (value === null) {
    return null;
  }
  if (!isNonEmptyString(value)) {
    throw new Error("app active model endpoint id must be a string");
  }
  return value;
}

async function readModelEndpointIndex(storage: CoreStore): Promise<readonly string[]> {
  const value = await storage.getConfig(APP_MODEL_ENDPOINT_INDEX_KEY);
  if (value === null) {
    return [];
  }
  if (!Array.isArray(value) || !value.every(isNonEmptyString)) {
    throw new Error("app model endpoint index must be a string array");
  }
  return [...value].sort();
}

function addEndpointId(endpointIds: readonly string[], endpointId: string): readonly string[] {
  if (endpointId.length === 0) {
    throw new Error("model endpoint id must not be empty");
  }
  return [...new Set([...endpointIds, endpointId])].sort();
}

function addEndpointIds(
  endpointIds: readonly string[],
  additions: readonly string[],
): readonly string[] {
  return additions.reduce(addEndpointId, endpointIds);
}

function isNonEmptyString(value: JsonValue): value is string {
  return typeof value === "string" && value.length > 0;
}

async function projectStoredModelEndpoint(
  storage: CoreStore,
  endpoint: ModelEndpoint,
  activeId: string | null,
): Promise<WanexAppModelEndpointReadModel> {
  return projectModelEndpointReadModel(
    endpoint,
    activeId,
    await readModelReasoningState(storage, endpoint),
  );
}
