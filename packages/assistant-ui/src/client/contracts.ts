import type { SkillLibraryPort } from "@wanex/assistant/skills";
import type { ModelEndpointReadModel } from "@wanex/assistant";
type ModelReasoning = NonNullable<ModelEndpointReadModel["model"]["reasoning"]>;
import type {
  Action,
  ActionResult,
  Snapshot,
} from "../application/model.js";
import type {
  AttachmentDraft,
  ConversationAttachmentsReadModel,
} from "@wanex/assistant";

export { MAX_CONVERSATION_ATTACHMENT_BYTES } from "@wanex/assistant/attachments";

export interface AttachmentUploadRequest {
  readonly content: Uint8Array;
  readonly mediaType: string;
  readonly label?: string;
  readonly sessionId?: string;
  readonly kind?: "file" | "image" | "video" | "audio" | "document";
}
export interface AttachmentUploadResult {
  readonly kind: "web.attachment-uploaded";
  readonly attachment: AttachmentDraft;
  readonly attachments: ConversationAttachmentsReadModel;
  readonly snapshot: Snapshot;
}

export type ProviderPresetId =
  | "openai"
  | "anthropic"
  | "deepseek"
  | "openai-compatible";

export interface ReasoningTemplate { readonly providerId: "openai" | "deepseek"; readonly modelId: string }

export interface ProviderEndpoint {
  readonly reasoningTemplate?: ReasoningTemplate;
  readonly id: string;
  readonly protocol: { readonly id: string };
  readonly model: {
    readonly reasoning?: ModelReasoning;
    readonly id: string;
    readonly operations: readonly string[];
    readonly inputModalities: readonly string[];
    readonly outputModalities: readonly string[];
    readonly features: readonly string[];
  };
  readonly active: boolean;
}

export interface Provider {
  readonly connectionId: string;
  readonly providerId: string;
  readonly presetId?: ProviderPresetId;
  readonly baseUrl?: string;
  readonly credentialConfigured: boolean;
  readonly active: boolean;
  readonly endpoints: readonly ProviderEndpoint[];
}

export interface ProviderList {
  readonly kind: "assistant-host.configured-provider-list";
  readonly providers: readonly Provider[];
}

export interface SaveProviderRequest {
  readonly conversationReasoningTemplate?: ReasoningTemplate | null;
  readonly connectionId?: string;
  readonly presetId: ProviderPresetId;
  readonly conversationModelId: string;
  readonly conversationInputModalities?: readonly ("text" | "image")[];
  readonly conversationFeatures?: readonly "tool_calling"[];
  readonly conversationReasoning?: ModelReasoning | null | "automatic";
  readonly imageGenerationModelId?: string;
  readonly imageGenerationAcceptsImages?: boolean;
  readonly baseUrl?: string;
  readonly credential?: string;
  readonly makeConversationActive?: boolean;
}

export interface ProviderMutationResult {
  readonly kind: "web.provider-mutated";
  readonly providers: ProviderList;
  readonly snapshot: Snapshot;
}

export interface ModelCatalogRefreshResult {
  readonly snapshot?: Snapshot;
  readonly reasoningTemplates?: readonly ReasoningTemplate[];
  readonly kind: "web.model-catalog-refreshed";
  readonly revision: string;
  readonly providerCount: number;
  readonly modelCount: number;
  readonly suggestions: Readonly<Record<string, readonly string[]>>;
  readonly imageGenerationSuggestions?: Readonly<Record<string, readonly string[]>>;
}

export interface ModelCatalogReadResult {
  readonly reasoningTemplates?: readonly ReasoningTemplate[];
  readonly kind: "web.model-catalog";
  readonly suggestions: Readonly<Record<string, readonly string[]>>;
  readonly imageGenerationSuggestions?: Readonly<Record<string, readonly string[]>>;
}

export interface DiscoverProviderModelsRequest {
  readonly presetId: ProviderPresetId;
  readonly connectionId?: string;
  readonly baseUrl?: string;
  readonly credential?: string;
}

export interface ProviderModelList {
  readonly kind: "assistant-host.provider-model-list";
  readonly source: "provider";
  readonly models: readonly { readonly id: string; readonly name?: string }[];
}

export interface CapabilitySetupResult {
  readonly kind: "web.capability-setup";
  readonly snapshot: Snapshot;
}

export type McpProtocolPreference = "auto" | "legacy" | "2026-07-28";
export type McpRemoteTransportPreference = "auto" | "streamable_http" | "sse";
export interface McpConnectionInfo { readonly transport: "stdio" | "streamable_http" | "sse"; readonly protocolVersion: string }

export type McpTransportKind = "stdio" | "streamable_http";

export interface McpServer {
  readonly serverId?: string;
  readonly label?: string;
  readonly enabled?: boolean;
  readonly transport?: McpTransportKind;
  readonly configurationState: "valid" | "invalid" | "rejected" | "absent";
  readonly configurationFailure?: string;
  readonly runtimeState:
    | "ready"
    | "degraded"
    | "failed"
    | "stopped"
    | "absent";
  readonly toolCount: number;
  readonly revision?: number;
  readonly credentialState?: "not_required" | "configured" | "unavailable";
  readonly runtimeFailure?: string;
  readonly connection?: McpConnectionInfo;
}

export interface McpServerList {
  readonly kind: "assistant-host.mcp-servers";
  readonly servers: readonly McpServer[];
}

export type McpValueInput = { readonly kind: "credential"; readonly setupId: string } | { readonly kind: "keep" } | { readonly kind: "empty" };

export interface McpNamedValueInput {
  readonly name: string;
  readonly source: McpValueInput;
}

export type McpTransportInput =
  | {
      readonly kind: "stdio";
      readonly command: string;
      readonly args: readonly string[];
      readonly cwd: string;
      readonly environment: readonly McpNamedValueInput[];
      readonly maxBufferBytes?: number;
    }
  | {
      readonly kind: "streamable_http";
      readonly mode?: McpRemoteTransportPreference;
      readonly url: string;
      readonly oauth?: boolean;
      readonly headers: readonly McpNamedValueInput[];
    };

export interface McpSaveServerRequest {
  readonly serverId: string;
  readonly expectedRevision: number | null;
  readonly label: string;
  readonly enabled: boolean;
  readonly connectTimeoutMs: number;
  readonly requestTimeoutMs: number;
  readonly protocolVersion?: McpProtocolPreference;
  readonly transport: McpTransportInput;
}

export interface McpCredentialSetupResult {
  readonly kind: "assistant-host.mcp-credential-setup";
  readonly setupId: string;
  readonly expiresAt: number;
}

export interface McpSettingsResultBase {
  readonly reloadOutcome: "unchanged" | "published" | "rejected" | "failed";
  readonly servers: McpServerList;
}

export type McpServerMutationResult =
  | (McpSettingsResultBase & {
      readonly kind: "applied";
      readonly serverId: string;
      readonly enabled?: boolean;
      readonly credentialCleanupPending?: boolean;
    })
  | (McpSettingsResultBase & {
      readonly kind: "conflict";
      readonly serverId: string;
      readonly expectedRevision: number | null;
      readonly currentRevision: number | null;
      readonly credentialCleanupPending?: boolean;
    });

export interface McpServerDetail {
  readonly serverId: string; readonly revision: number; readonly label: string; readonly enabled: boolean;
  readonly protocolVersion?: McpProtocolPreference;
  readonly connectTimeoutMs: number; readonly requestTimeoutMs: number; readonly transport: McpTransportInput;
}
export interface McpCatalog {
  readonly capabilities: { readonly tools: boolean; readonly resources: boolean; readonly prompts: boolean };
  readonly tools: readonly { readonly name: string; readonly title?: string; readonly description?: string; readonly inputSchema: unknown }[];
  readonly resources: readonly { readonly name: string; readonly uri: string; readonly description?: string; readonly mimeType?: string }[];
  readonly prompts: readonly { readonly name: string; readonly description?: string; readonly arguments: readonly { readonly name: string; readonly description?: string; readonly required: boolean }[] }[];
}
export interface McpContentPreview { readonly text: string; readonly truncated: boolean }
export interface McpSettingsClient {
  beginAuth?(request: { readonly serverId: string; readonly expectedRevision: number }): Promise<{ readonly state: string; readonly authorizationUrl: string }>;
  authStatus?(request: { readonly state: string }): Promise<{ readonly status: "pending" | "complete" | "failed" | "cancelled" }>;
  cancelAuth?(request: { readonly state: string }): Promise<unknown>;
  readDetail?(request: { readonly serverId: string }): Promise<McpServerDetail>;
  catalog?(request: { readonly serverId: string }): Promise<McpCatalog>;
  previewResource?(request: { readonly serverId: string; readonly uri: string }): Promise<McpContentPreview>;
  previewPrompt?(request: { readonly serverId: string; readonly name: string; readonly arguments: Readonly<Record<string, string>> }): Promise<McpContentPreview>;
  listServers(): Promise<McpServerList>;
  stageCredential(request: {
    readonly serverId: string;
    readonly transport: McpTransportKind;
    readonly name: string;
    readonly value: string;
  }): Promise<McpCredentialSetupResult>;
  saveServer(request: McpSaveServerRequest): Promise<McpServerMutationResult>;
  updateServer(request: {
    readonly serverId: string;
    readonly expectedRevision: number;
    readonly label: string;
  }): Promise<McpServerMutationResult>;
  setServerEnabled(request: {
    readonly serverId: string;
    readonly enabled: boolean;
    readonly expectedRevision: number;
  }): Promise<McpServerMutationResult>;
  removeServer(request: {
    readonly serverId: string;
    readonly expectedRevision: number;
  }): Promise<McpServerMutationResult>;
  reloadServers(request?: { readonly force?: boolean } & (
    | { readonly serverId?: never; readonly expectedRevision?: never }
    | { readonly serverId: string; readonly expectedRevision: number }
  )): Promise<McpSettingsResultBase>;
}

export interface PreparedResourceDelivery {
  readonly kind: "web.resource-delivery";
  readonly url: string;
  readonly resourceId: string;
  readonly sha256: string;
  readonly resourceKind: "image" | "video" | "audio" | "document" | "artifact" | "file" | "log" | "patch";
  readonly mediaType: string;
  readonly sizeBytes: number;
  readonly purpose: "preview" | "media";
  readonly sessionId?: string;
  readonly expiresAt: number;
}

export type ClientEvent =
  | { readonly kind: "snapshot-updated"; readonly snapshot: Snapshot }
  | {
      readonly kind: "snapshot-invalidated";
      readonly position?: { readonly streamId: string; readonly sequence: number };
      readonly operationId?: string;
      readonly sessionId?: string;
      readonly cause?: "execution_settled" | "execution_suspended" | "execution_progress" | "queue_changed";
      readonly completedInvocationId?: string;
      readonly reconnect?: { readonly attemptId: string; readonly retryCount: number; readonly maxRetries: number; readonly sequence: number; readonly at: number };
      readonly attention?: { readonly at: number; readonly id: string; readonly state: "completed" | "approval" | "failed" | "review" };
      readonly conversationId?: string;
    }
  | {
      readonly kind: "assistant-part-delta";
      readonly position?: { readonly streamId: string; readonly sequence: number };
      readonly operationId: string;
      readonly sessionId: string;
      readonly attemptId: string;
      readonly invocationId: string;
      readonly partId: string;
      readonly partType: "text" | "reasoning";
      readonly outputPhase?: "commentary" | "partial_answer" | "final_answer";
      readonly text: string;
      readonly at: number;
      readonly sequence: number;
    }
  | {
      readonly kind: "stream-state";
      readonly state: "connecting" | "open" | "reconnecting" | "unavailable";
    };

export interface Client {
  readConversation?(request: import("../application/model.js").ConversationReadRequest, options?: { readonly signal?: AbortSignal }): Promise<import("../application/model.js").ConversationReadResult>;
  readonly supportsNativeNotifications?: boolean;
  readonly composerPredictions?: import("@wanex/assistant/surface").ComposerPredictionClient;
  readInitialSnapshot?(): Promise<Snapshot>;
  readSnapshot(): Promise<Snapshot>;
  dispatchAction(
    action: Action,
    options?: { readonly requestId?: string },
  ): Promise<ActionResult>;
  uploadAttachment?(
    request: AttachmentUploadRequest,
  ): Promise<AttachmentUploadResult>;
  prepareResourceDelivery?(request: {
    readonly resourceId: string;
    readonly sha256: string;
    readonly purpose: "preview" | "media";
    readonly sessionId?: string;
  }): Promise<PreparedResourceDelivery>;
  releaseResourceDelivery?(
    delivery: Pick<PreparedResourceDelivery, "kind" | "url">,
  ): Promise<void>;
  openExternalUrl?(url: string): Promise<void>;
  listProviders?(): Promise<ProviderList>;
  saveProvider?(
    request: SaveProviderRequest,
  ): Promise<ProviderMutationResult>;
  removeProvider?(request: {
    readonly connectionId: string;
  }): Promise<ProviderMutationResult>;
  refreshProviderReasoning?(request: { readonly connectionId: string }): Promise<ProviderMutationResult>;
  refreshModelCatalog?(): Promise<ModelCatalogRefreshResult>;
  readModelCatalog?(): Promise<ModelCatalogReadResult>;
  discoverProviderModels?(request: DiscoverProviderModelsRequest): Promise<ProviderModelList>;
  setupImageGenerationAndContinue?(request: {
    readonly operationId: string;
    readonly sessionId: string;
    readonly operation: "image.generate";
    readonly imageGenerationModelId: string;
  }): Promise<CapabilitySetupResult>;
  readonly skillLibrary?: SkillLibraryPort;
  readonly mcpSettings?: McpSettingsClient;
  subscribe?(listener: (event: ClientEvent) => void): () => void;
}

/** Presentation-only navigation across independently owned Clients. */
export type NavigationSession = import("../application/model.js").RecentSessionRow & {
  readonly attention?: "completed" | "approval" | "failed" | "review";
  readonly navigation?: {
    readonly key: string;
    /** Client lifetime; reconnecting the same location must retire in-flight row feedback. */
    readonly generation?: number;
    readonly locationLabel?: string;
    readonly unavailable: boolean;
    readonly select: () => void;
    readonly dispatch: (action: Action) => Promise<boolean>;
    readonly setPinned?: (pinned: boolean) => Promise<boolean>;
  };
};

export type NavigationTeam = Snapshot["team"]["conversations"][number] & {
  readonly attention?: "completed" | "approval" | "failed" | "review";
  readonly navigation?: { readonly key: string; readonly locationLabel?: string; readonly selected: boolean; readonly select: () => void };
};
export interface SessionNavigation {
  readonly groups?: readonly NavigationTeam[];
  readonly sessions: readonly NavigationSession[];
  readonly archived: readonly NavigationSession[];
  readonly status?: import("react").ReactNode;
  readonly startNew: () => void;
}

export interface AppProps {
  /** Borrowed product-owned tools. The model never receives this user interaction port. */
  readonly workspaceTools?: {
    readonly render: (input: {
      readonly id: string;
      readonly kind: "browser" | "terminal";
      readonly visible: boolean;
      readonly onAdopt: (text: string) => void;
      readonly onTitle: (title: string) => void;
    }) => import("react").ReactNode;
  };
  /** Explicit, owner-scoped navigation result; subsequent updates use the Client event stream. */
  readonly navigationSnapshot?: Snapshot;
  readonly navigationPending?: boolean;
  readonly connectionUnavailable?: boolean;
  readonly sessionNavigation?: SessionNavigation;
  readonly conversationLocation?: import("react").ReactNode;
  readonly connectionSettings?: {
    readonly label: string;
    readonly content: import("react").ReactNode;
    readonly busy: boolean;
    readonly canLeave: () => boolean;
  };
  readonly openSettingsSection?: "connections";
  readonly onSettingsRequestHandled?: () => void;
  /** Borrowed per-Client draft store; never shared across execution locations. */
  readonly drafts?: Map<string, { readonly text: string; readonly target?: string; readonly admissionKey?: string }>;
  readonly workflowDrafts?: Map<string, Readonly<Record<string, string>>>;
  readonly headerActions?: import("react").ReactNode;
  readonly navigationFooter?: import("react").ReactNode;
  /** Host-owned controls shown inside the composer before its first message. */
  readonly composerContext?: import("react").ReactNode;
  readonly client: Client;
  readonly initialSnapshot?: Snapshot;
  readonly openSettingsRequest?: number;
  /** Reports canonical appearance to an enclosing product shell; does not persist preferences. */
  readonly onThemeChange?: (theme: Snapshot["view"]["theme"]) => void;
  /** Device language candidates, independent of the connected Host's locale. */
  readonly clientLanguages?: readonly string[];
  /** Reports display language without persisting preferences or changing connections. */
  readonly onLanguageChange?: (locale: import("../i18n/locale.js").AppLocale) => void;
}
