import { join } from "node:path"
import { createStorageTestStore } from "@wanex/storage/testing"
import { resolveCredentialEndpoints, type ProviderSetupInput } from "@wanex/assistant"
import type { SecretStorePort } from "@wanex/runtime/secrets"
import { createWanexAppProviderMutationCoordinator } from "@wanex/app/provider-mutation"
import { wanexLocalCredentialPolicy } from "@wanex/local-credential-store"
import type { AssistantWebApp } from "../../src/model.js"
import { LocalModelCatalogResolver } from "../../src/provider/catalog/resolver.js"
import { localSecretNamespace } from "../../src/provider/secrets.js"
import { normalizeLocalModelEndpoint } from "../../src/provider/endpoints.js"

/** Explicit fixture bootstrap for wire/credential/execution tests; never calls an upstream /models API. */
export async function seedProvider(app: AssistantWebApp, credentialStore: SecretStorePort, storeDir: string, request: ProviderSetupInput) {
  const resolved = resolveCredentialEndpoints(request, new LocalModelCatalogResolver())
  const storage = createStorageTestStore({ kind: "local-system-service", mode: "oneshot", storeDir, serviceBin: join(import.meta.dirname, "../../../../target/debug/wanex-system-service") })
  try {
  const coordinator = createWanexAppProviderMutationCoordinator({
    storage, modelEndpoints: app.shell.modelEndpoints, credentialStore,
    credentialPolicy: wanexLocalCredentialPolicy({ scheme: credentialStore.scheme,
      namespace: localSecretNamespace({ kind: "store-dir", storeDir }) })
  })
  const committed = await coordinator.replace({ connectionId: resolved.connectionId,
    modelEndpoints: [resolved.conversationEndpoint, ...(resolved.imageGenerationEndpoint === undefined ? [] : [resolved.imageGenerationEndpoint])].map(normalizeLocalModelEndpoint),
    ...(request.credential === undefined ? {} : { credential: request.credential }),
    ...(request.makeConversationActive === false ? { activateByDefault: false } : request.makeConversationActive === true ? { makeActiveEndpointId: resolved.conversationEndpoint.id } : { activateByDefault: true })
  })
  const provider = (await app.providers.listProviders()).providers.find(row => row.connectionId === resolved.connectionId)!
  return { kind: "fixture.provider-seeded" as const, provider, readiness: (await app.shell.readHome()).providerReadiness, credentialCleanupPending: committed.credentialCleanupPending }
  } finally { await storage.dispose() }
}
