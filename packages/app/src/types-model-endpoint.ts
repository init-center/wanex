import type {
  ModelDescriptor,
  ModelEndpoint,
  ProviderConnection,
  ProviderProtocolDescriptor,
} from "@wanex/protocol";

import type { WanexAppReasoningTemplate, WanexAppReasoningNotice } from "./model-reasoning-state.js";

export type WanexAppModelEndpointOptions = ModelEndpoint;

export interface WanexAppModelEndpointCommands {
  readActiveModelEndpoint(): Promise<WanexAppModelEndpointReadModel | null>;
  setActiveModelEndpoint(
    request: WanexAppSetActiveModelEndpointRequest,
  ): Promise<WanexAppModelEndpointReadModel>;
  upsertModelEndpoint(
    request: WanexAppUpsertModelEndpointRequest,
  ): Promise<WanexAppModelEndpointReadModel>;
  replaceConnectedModelEndpoints(
    request: WanexAppReplaceConnectedModelEndpointsRequest,
  ): Promise<readonly WanexAppModelEndpointReadModel[]>;
  removeModelEndpointConnection(
    request: WanexAppRemoveModelEndpointConnectionRequest,
  ): Promise<WanexAppRemoveModelEndpointConnectionResult>;
  upsertSiblingModelEndpoint(
    request: WanexAppUpsertSiblingModelEndpointRequest,
  ): Promise<WanexAppModelEndpointReadModel>;
  readModelEndpoint(
    request: WanexAppReadModelEndpointRequest,
  ): Promise<WanexAppModelEndpointReadModel | null>;
  listModelEndpoints(): Promise<WanexAppModelEndpointListReadModel>;
  /**
   * Chooses, or with `null` clears, the endpoint that reads images for
   * conversation models that cannot see them.
   */
  setImageUnderstandingEndpoint(
    request: WanexAppSetImageUnderstandingEndpointRequest,
  ): Promise<WanexAppModelEndpointListReadModel>;
}

export interface WanexAppSetImageUnderstandingEndpointRequest {
  readonly endpointId: string | null;
}

export interface WanexAppSetActiveModelEndpointRequest {
  readonly reasoning?: { readonly optionId: string | null; readonly expectedDigest: string };
  readonly endpointId: string;
}

export interface WanexAppUpsertModelEndpointRequest {
  readonly modelEndpoint: ModelEndpoint;
  readonly makeActive?: boolean;
}

export interface WanexAppReplaceConnectedModelEndpointsRequest {
  readonly expectedPreviousEndpoints?: readonly { readonly id: string; readonly digest: string }[];
  readonly reasoningTemplates?: readonly { readonly endpointId: string; readonly template: WanexAppReasoningTemplate | null }[];
  readonly connection: ProviderConnection;
  readonly endpoints: readonly Omit<ModelEndpoint, "connection">[];
  readonly makeActiveEndpointId?: string;
  readonly activateByDefault?: boolean;
}

export interface WanexAppRemoveModelEndpointConnectionRequest {
  readonly connectionId: string;
}

export interface WanexAppRemoveModelEndpointConnectionResult {
  readonly connectionId: string;
  readonly removedEndpointIds: readonly string[];
  readonly activeEndpointId?: string;
}

export interface WanexAppUpsertSiblingModelEndpointRequest {
  readonly sourceEndpointId: string;
  readonly endpoint: Omit<ModelEndpoint, "connection">;
  readonly makeActive?: boolean;
}

export interface WanexAppReadModelEndpointRequest {
  readonly endpointId: string;
}

export interface WanexAppModelEndpointReadModel {
  readonly reasoningTemplate?: WanexAppReasoningTemplate;
  readonly reasoningNotice?: WanexAppReasoningNotice;
  readonly endpointDigest?: string;
  readonly reasoningOptionId?: string;
  readonly id: string;
  readonly connection: Omit<ProviderConnection, "secretRef">;
  readonly protocol: ProviderProtocolDescriptor;
  readonly model: ModelDescriptor;
  readonly credentialConfigured: boolean;
  readonly active: boolean;
}

export interface WanexAppModelEndpointListReadModel {
  readonly activeEndpointId?: string;
  /** Present only while the chosen endpoint exists and accepts images. */
  readonly imageUnderstandingEndpointId?: string;
  readonly endpoints: readonly WanexAppModelEndpointReadModel[];
}
