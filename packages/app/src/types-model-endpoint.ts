import type {
  ModelReasoning,
  ModelDescriptor,
  ModelEndpoint,
  ProviderConnection,
  ProviderProtocolDescriptor,
} from "@wanex/protocol";

import type { WanexAppReasoningTemplate, WanexAppReasoningNotice } from "./model-reasoning-state.js";

export type WanexAppModelEndpointOptions = ModelEndpoint;

export interface WanexAppProviderConnectionReadModel extends Omit<ProviderConnection, "secretRef"> {
  readonly credentialConfigured: boolean;
}

export interface WanexAppModelEndpointCommands {
  readModelPurposes(): Promise<WanexAppModelPurposes>;
  setModelPurpose(request: { readonly purpose: WanexAppModelPurpose; readonly endpointId: string | null; readonly expectedEndpointId: string | null }): Promise<WanexAppModelPurposes>;
  readProviderModels(request: { readonly connectionId: string }): Promise<{ readonly models: readonly WanexAppProviderModelConfiguration[]; readonly digest: string | null }>;
  listProviderConnections(): Promise<readonly WanexAppProviderConnectionReadModel[]>;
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
  readonly expectedModelConfigurationDigest?: string | null;
  readonly expectedConnectionDigest?: string | null;
  readonly expectedPreviousEndpoints?: readonly { readonly id: string; readonly digest: string }[];
  readonly reasoningTemplates?: readonly { readonly endpointId: string; readonly template: WanexAppReasoningTemplate | null }[];
  readonly connection: ProviderConnection;
  readonly modelConfigurations?: readonly WanexAppProviderModelConfiguration[];
  readonly endpoints: readonly Omit<ModelEndpoint, "connection">[];
  readonly makeActiveEndpointId?: string;
  readonly activateByDefault?: boolean;
}

export interface WanexAppRemoveModelEndpointConnectionRequest {
  readonly connectionId: string;
  readonly expectedModelConfigurationDigest?: string | null;
  readonly expectedConnectionDigest?: string | null;
  readonly expectedPreviousEndpoints?: readonly { readonly id: string; readonly digest: string }[];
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

export interface WanexAppModelOverrides {
  readonly displayName?: string
  readonly contextWindowTokens?: number
  readonly maxOutputTokens?: number
  readonly vision?: boolean
  readonly toolCalling?: boolean
  readonly reasoning?: ModelReasoning | null
}

/** Catalog evidence stays separate from deliberate user changes. No credentials. */
export interface WanexAppProviderModelConfiguration {
  readonly endpointId: string
  readonly protocol: ProviderProtocolDescriptor
  readonly catalogModel: ModelDescriptor
  readonly enabled: boolean
  readonly overrides?: WanexAppModelOverrides
  readonly providerReasoning?: ModelReasoning | null
}

export type WanexAppModelPurpose = "default" | "vision" | "image-generation" | "lightweight"
export interface WanexAppModelPurposes {
  readonly default?: string
  readonly vision?: string
  readonly "image-generation"?: string
  readonly lightweight?: string
}
