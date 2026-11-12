import type { SessionTurnExecutionBinding } from "@wanex/protocol";
import { modelEndpointExecutionBinding } from "@wanex/runtime/provider";
import { appTestModelEndpoint } from "./model-endpoint-fixture.js";

export function statisticsBinding(protocolId = "fake"): SessionTurnExecutionBinding {
  return { digest: `binding-${protocolId}`, createdAt: 0,
    modelEndpoint: modelEndpointExecutionBinding(appTestModelEndpoint({ protocolId })),
    completion: { maxOutputTokens: 4096 }, capabilityRoutes: [], resources: [],
    recovery: { providerMaxAttempts: 2, idempotentToolMaxAttempts: 2 } };
}
