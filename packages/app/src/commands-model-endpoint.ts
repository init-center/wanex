import { readWanexAppModelPurposes, setWanexAppModelPurpose } from "./model-purposes.js";
import { readProviderModelConfigurations } from "./provider-models.js";
import { readProviderConnectionCatalog } from "./provider-connections.js";
import {
  readWanexAppActiveModelEndpoint,
  readWanexAppModelEndpoint,
  setWanexAppActiveModelEndpoint,
  upsertWanexAppSiblingModelEndpoint,
  replaceWanexAppConnectedModelEndpoints,
  removeWanexAppModelEndpointConnection,
  upsertWanexAppModelEndpoint,
} from "./model-endpoint.js";
import {
  listWanexAppModelEndpointsWithImageUnderstanding,
  setWanexAppImageUnderstandingEndpoint,
} from "./image-understanding.js";
import type { WanexAppCommandContext } from "./command-context.js";
import type { WanexAppModelEndpointCommands } from "./types-model-endpoint.js";

export function createWanexAppModelEndpointCommands(
  context: WanexAppCommandContext,
): WanexAppModelEndpointCommands {
  return {
    async readModelPurposes() { context.assertActive(); return readWanexAppModelPurposes(context.runtime.storage); },
    async setModelPurpose(request) {
      context.assertActive();
      const result = await setWanexAppModelPurpose({ storage: context.runtime.storage, ...request, isModelEndpointExecutable: context.isModelEndpointExecutable });
      if (request.purpose === "default") { context.setActiveModelEndpointId(result.default); context.goalCoordinator.signalActiveGoals(); }
      return result;
    },
    async readProviderModels(request) {
      context.assertActive();
      const inventory = await readProviderModelConfigurations(context.runtime.storage, request.connectionId);
      return { models: inventory.models ?? [], digest: inventory.digest };
    },
    async listProviderConnections() {
      context.assertActive();
      return (await readProviderConnectionCatalog(context.runtime.storage)).connections.map(({ secretRef, ...connection }) => ({
        ...connection, credentialConfigured: secretRef !== undefined
      }));
    },
    async readActiveModelEndpoint() {
      context.assertActive();
      const endpoint = await readWanexAppActiveModelEndpoint(
        context.runtime.storage,
      );
      context.setActiveModelEndpointId(endpoint?.id);
      return endpoint;
    },
    async setActiveModelEndpoint(request) {
      context.assertActive();
      const endpoint = await setWanexAppActiveModelEndpoint({
        storage: context.runtime.storage,
        endpointId: request.endpointId,
        ...(request.reasoning === undefined ? {} : { reasoning: request.reasoning }),
      });
      context.setActiveModelEndpointId(endpoint.id);
      context.goalCoordinator.signalActiveGoals();
      return endpoint;
    },
    async upsertModelEndpoint(request) {
      context.assertActive();
      const endpoint = await upsertWanexAppModelEndpoint({
        storage: context.runtime.storage,
        modelEndpoint: request.modelEndpoint,
        ...(request.makeActive === undefined
          ? {}
          : { makeActive: request.makeActive }),
      });
      if (endpoint.active) {
        context.setActiveModelEndpointId(endpoint.id);
        context.goalCoordinator.signalActiveGoals();
      }
      return endpoint;
    },
    async replaceConnectedModelEndpoints(request) {
      context.assertActive();
      const endpoints = await replaceWanexAppConnectedModelEndpoints({
        storage: context.runtime.storage,
        connection: request.connection,
        ...(request.modelConfigurations === undefined ? {} : { modelConfigurations: request.modelConfigurations }),
        ...(request.expectedConnectionDigest === undefined ? {} : { expectedConnectionDigest: request.expectedConnectionDigest }),
        ...(request.expectedModelConfigurationDigest === undefined ? {} : { expectedModelConfigurationDigest: request.expectedModelConfigurationDigest }),
        ...(request.expectedPreviousEndpoints === undefined ? {} : { expectedPreviousEndpoints: request.expectedPreviousEndpoints }),
        ...(request.reasoningTemplates === undefined ? {} : { reasoningTemplates: request.reasoningTemplates }),
        endpoints: request.endpoints,
        ...(request.makeActiveEndpointId === undefined
          ? {}
          : { makeActiveEndpointId: request.makeActiveEndpointId }),
        ...(request.activateByDefault === undefined
          ? {}
          : { activateByDefault: request.activateByDefault }),
      });
      const active = await readWanexAppActiveModelEndpoint(
        context.runtime.storage,
      );
      context.setActiveModelEndpointId(active?.id);
      context.goalCoordinator.signalActiveGoals();
      return endpoints;
    },
    async removeModelEndpointConnection(request) {
      context.assertActive();
      const result = await removeWanexAppModelEndpointConnection({
        storage: context.runtime.storage,
        connectionId: request.connectionId,
        ...(request.expectedConnectionDigest === undefined ? {} : { expectedConnectionDigest: request.expectedConnectionDigest }),
        ...(request.expectedModelConfigurationDigest === undefined ? {} : { expectedModelConfigurationDigest: request.expectedModelConfigurationDigest }),
        ...(request.expectedPreviousEndpoints === undefined ? {} : { expectedPreviousEndpoints: request.expectedPreviousEndpoints }),
      });
      context.setActiveModelEndpointId(result.activeEndpointId);
      context.goalCoordinator.signalActiveGoals();
      return result;
    },
    async upsertSiblingModelEndpoint(request) {
      context.assertActive();
      const endpoint = await upsertWanexAppSiblingModelEndpoint({
        storage: context.runtime.storage,
        sourceEndpointId: request.sourceEndpointId,
        endpoint: request.endpoint,
        ...(request.makeActive === undefined
          ? {}
          : { makeActive: request.makeActive }),
      });
      if (endpoint.active) {
        context.setActiveModelEndpointId(endpoint.id);
        context.goalCoordinator.signalActiveGoals();
      }
      return endpoint;
    },
    async readModelEndpoint(request) {
      context.assertActive();
      return await readWanexAppModelEndpoint({
        storage: context.runtime.storage,
        endpointId: request.endpointId,
      });
    },
    async listModelEndpoints() {
      context.assertActive();
      const endpoints = await listWanexAppModelEndpointsWithImageUnderstanding(
        context.runtime.storage,
      );
      context.setActiveModelEndpointId(endpoints.activeEndpointId);
      return endpoints;
    },
    async setImageUnderstandingEndpoint(request) {
      context.assertActive();
      await setWanexAppImageUnderstandingEndpoint({
        storage: context.runtime.storage,
        modelEndpointId: request.endpointId,
      });
      return await listWanexAppModelEndpointsWithImageUnderstanding(
        context.runtime.storage,
      );
    },
  };
}
