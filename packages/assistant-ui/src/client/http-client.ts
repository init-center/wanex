import { validSkillResult, validMcpDetail, validMcpServerList, validMcpCatalog, validMcpPreview, validAuthStart } from "./capability-validation.js";
import type { SkillLibraryPort } from "@wanex/assistant/skills";
import type {
  Action,
  Snapshot,
  Request,
  ApplicationResponse,
} from "../application/model.js";
import type {
  AttachmentUploadResult,
  CapabilitySetupResult,
  ChannelAccountView,
  ChannelQrStartResult,
  ChannelQrStatusResult,
  ChannelSettingsClient,
  ChannelTestResult,
  Client,
  ClientEvent,
  ModelCatalogRefreshResult,
  McpCredentialSetupResult,
  McpSaveServerRequest,
  McpServerList,
  McpServerMutationResult,
  McpSettingsClient,
  McpServerDetail, McpCatalog, McpContentPreview,
  McpSettingsResultBase,
  PreparedResourceDelivery,
  ProviderList,
} from "./contracts.js";
import { isComposerPredictionResult, isSurfaceEvent, type SurfaceEvent } from "@wanex/assistant/surface";
import { projectSurfaceEvent } from "./surface-events.js";
import {
  discoveredLocalProviderServers,
  reasoningTemplates,
  modelSuggestions,
  providerModelList,
  ProviderModelDiscoveryError,
} from "./model-discovery.js";

export interface HttpClientOptions {
  readonly requestPath: string;
  readonly eventStreamPath?: string;
  readonly attachmentPath?: string;
  readonly resourceDeliveryPreparePath?: string;
  readonly providerManagementPath?: string;
  readonly modelCatalogRefreshPath?: string;
  readonly capabilitySetupPath?: string;
  readonly skillSettingsPath?: string;
  readonly mcpSettingsPath?: string;
  readonly audioTranscriptionPath?: string;
  readonly audioSpeechPath?: string;
  readonly channelSettingsPath?: string;
  readonly hostSessionToken: string;
  readonly fetch?: typeof globalThis.fetch;
}

export function createHttpClient(
  options: HttpClientOptions,
): Client {
  const fetchImpl = options.fetch ?? globalThis.fetch;
  if (fetchImpl === undefined) {
    throw new Error("Web client requires fetch");
  }
  const listeners = new Set<(event: ClientEvent) => void>();
  const activeResourceDeliveryUrls = new Set<string>();
  let streamStarted = false;
  let streamNeedsReset = false;
  let streamAbort: AbortController | undefined;
  let streamId: string | undefined;
  let reconnect: ReturnType<typeof setTimeout> | undefined;
  let retryDelay = 250;
  let lastSequence: number | undefined;

  const mcpSettings = options.mcpSettingsPath === undefined
    ? undefined
    : createMcpSettingsClient(options.mcpSettingsPath);
  const channelSettings = options.channelSettingsPath === undefined
    ? undefined
    : createChannelSettingsClient(options.channelSettingsPath);

  const client: Client = {
    async readConversationMemories(input) {
      const response = await sendRequest({ kind: "web.request", operation: "dispatchAction",
        action: { type: "read-memories", input } });
      const output = response.ok && response.operation === "dispatchAction" && response.actionResult.ok
        ? response.actionResult.output : undefined;
      return output?.kind === "web.memory" && output.result.kind === "assistant.memory-page" ? output.result : null;
    },
    async readConversation(input, readOptions) {
      const response = await sendRequest({ kind: "web.request", operation: "readConversation", input }, readOptions?.signal);
      if (!response.ok || response.operation !== "readConversation" || response.result.sessionId !== input.sessionId || response.result.conversation.sessionId !== input.sessionId) throw new Error("Conversation read is invalid");
      return response.result;
    },
    async searchConversations(input, readOptions) {
      const response = await sendRequest({ kind: "web.request", operation: "searchConversations", input }, readOptions?.signal);
      if (!response.ok || response.operation !== "searchConversations" || response.result.kind !== "web.conversation-search") throw new Error("Conversation search is invalid");
      return response.result;
    },
    async readUsageSummary(input, readOptions) {
      const response = await sendRequest({ kind: "web.request", operation: "readUsageSummary", ...(input === undefined ? {} : { input }) }, readOptions?.signal);
      if (!response.ok || response.operation !== "readUsageSummary" || response.result.kind !== "web.usage-summary") throw new Error("Usage summary is invalid");
      return response.result;
    },
    async searchWorkspaceFiles(input, readOptions) {
      const response = await sendRequest({ kind: "web.request", operation: "searchWorkspaceFiles", input }, readOptions?.signal);
      if (!response.ok || response.operation !== "searchWorkspaceFiles" || response.result.kind !== "web.workspace-file-search") throw new Error("Workspace file search is invalid");
      return response.result;
    },
    composerPredictions: {
      async request(input) {
        const response = await sendRequest({ kind: "web.request", operation: "requestComposerPrediction", input });
        if (!response.ok || response.operation !== "requestComposerPrediction" || !isComposerPredictionResult(response.prediction) || response.prediction.operationId !== input.operationId) throw new Error("Prediction unavailable");
        return response.prediction;
      },
      async cancel(input) {
        await sendRequest({ kind: "web.request", operation: "cancelComposerPrediction", input });
      },
    },
    async readInitialSnapshot() {
      return await readCanonicalSnapshot("snapshot");
    },
    async readSnapshot() {
      return await readCanonicalSnapshot("refresh");
    },
    async dispatchAction(action, dispatchOptions) {
      const response = await sendRequest({
        kind: "web.request",
        operation: "dispatchAction",
        ...(dispatchOptions?.requestId === undefined
          ? {}
          : { requestId: dispatchOptions.requestId }),
        action,
      });
      if (!response.ok) {
        adoptSnapshotCursor(response.snapshot);
        return {
          ok: false,
          action: action.type,
          message: response.error.message,
          snapshot: response.snapshot,
        };
      }
      if (response.operation !== "dispatchAction") {
        throw new Error("The host returned a non-action response");
      }
      adoptSnapshotCursor(response.actionResult.snapshot);
      return response.actionResult;
    },
    async uploadAttachment(request): Promise<AttachmentUploadResult> {
      const path = requiredHostPath(options.attachmentPath, "attachment upload");
      const response = await fetchImpl(path, {
        method: "POST",
        headers: {
          accept: "application/json",
          "content-type": "application/octet-stream",
          "x-wanex-host-session": options.hostSessionToken,
          "x-wanex-media-type": encodeURIComponent(request.mediaType),
          ...(request.kind === undefined
            ? {}
            : { "x-wanex-resource-kind": encodeURIComponent(request.kind) }),
          ...(request.label === undefined
            ? {}
            : { "x-wanex-attachment-label": encodeURIComponent(request.label) }),
          ...(request.sessionId === undefined
            ? {}
            : { "x-wanex-session-id": encodeURIComponent(request.sessionId) }),
        },
        body: request.content as BodyInit,
      });
      const payload = await readHostJson<AttachmentUploadPayload>(response);
      if (
        !response.ok ||
        payload.ok !== true ||
        payload.upload === undefined ||
        payload.snapshot === undefined
      ) {
        throw hostResponseError(payload, response, "Attachment upload failed");
      }
      adoptSnapshotCursor(payload.snapshot);
      return {
        kind: "web.attachment-uploaded",
        attachment: payload.upload.attachment,
        attachments: payload.upload.attachments,
        snapshot: payload.snapshot,
      };
    },
    ...(options.audioTranscriptionPath === undefined
      ? {}
      : {
          async readAudioTranscriptionConfig() {
            const path = requiredHostPath(
              options.audioTranscriptionPath,
              "audio transcription configuration",
            );
            const response = await fetchImpl(path, {
              method: "GET",
              headers: {
                accept: "application/json",
                "x-wanex-host-session": options.hostSessionToken,
              },
            });
            const payload = await readHostJson<{
              readonly ok?: boolean;
              readonly kind?: string;
              readonly config?: import("./contracts.js").AudioTranscriptionConfigView;
              readonly readiness?: import("./contracts.js").AudioTranscriptionReadiness;
              readonly message?: string;
            }>(response);
            if (
              !response.ok ||
              payload.ok !== true ||
              payload.config === undefined ||
              payload.readiness === undefined
            ) {
              throw hostResponseError(
                payload,
                response,
                "Could not load voice input settings",
              );
            }
            return {
              kind: "web.audio-transcription-config",
              config: payload.config,
              readiness: payload.readiness,
            };
          },
          async saveAudioTranscriptionConfig(request) {
            const path = requiredHostPath(
              options.audioTranscriptionPath,
              "audio transcription configuration",
            );
            const response = await fetchImpl(path, {
              method: "PUT",
              headers: {
                accept: "application/json",
                "content-type": "application/json",
                "x-wanex-host-session": options.hostSessionToken,
              },
              body: JSON.stringify(request),
            });
            const payload = await readHostJson<{
              readonly ok?: boolean;
              readonly kind?: string;
              readonly config?: import("./contracts.js").AudioTranscriptionConfigView;
              readonly readiness?: import("./contracts.js").AudioTranscriptionReadiness;
              readonly code?: string;
              readonly message?: string;
            }>(response);
            if (
              !response.ok ||
              payload.ok !== true ||
              payload.config === undefined ||
              payload.readiness === undefined
            ) {
              const error = hostResponseError(
                payload,
                response,
                "Could not save voice input settings",
              ) as Error & { code?: string };
              if (typeof payload.code === "string") error.code = payload.code;
              throw error;
            }
            return {
              kind: "web.audio-transcription-config",
              config: payload.config,
              readiness: payload.readiness,
            };
          },
          async transcribeAudio(request) {
            const path = requiredHostPath(
              options.audioTranscriptionPath,
              "audio transcription",
            );
            const response = await fetchImpl(path, {
              method: "POST",
              headers: {
                accept: "application/json",
                "content-type": request.mediaType || "audio/webm",
                "x-wanex-host-session": options.hostSessionToken,
                ...(request.language === undefined
                  ? {}
                  : { "x-wanex-audio-language": request.language }),
                ...(request.filename === undefined
                  ? {}
                  : { "x-wanex-audio-filename": request.filename }),
              },
              body: request.content as BodyInit,
            });
            const payload = await readHostJson<{
              readonly ok?: boolean;
              readonly kind?: string;
              readonly text?: string;
              readonly modelId?: string;
              readonly providerId?: string;
              readonly code?: string;
              readonly message?: string;
            }>(response);
            if (
              !response.ok ||
              payload.ok !== true ||
              typeof payload.text !== "string" ||
              typeof payload.modelId !== "string" ||
              typeof payload.providerId !== "string"
            ) {
              const error = hostResponseError(
                payload,
                response,
                "Audio transcription failed",
              ) as Error & { code?: string };
              if (typeof payload.code === "string") error.code = payload.code;
              throw error;
            }
            return {
              kind: "web.audio-transcribed",
              text: payload.text,
              modelId: payload.modelId,
              providerId: payload.providerId,
            };
          },
        }),
    ...(options.audioSpeechPath === undefined
      ? {}
      : {
          async readAudioSpeechConfig() {
            const path = requiredHostPath(
              options.audioSpeechPath,
              "audio speech configuration",
            );
            const response = await fetchImpl(path, {
              method: "GET",
              headers: {
                accept: "application/json",
                "x-wanex-host-session": options.hostSessionToken,
              },
            });
            const payload = await readHostJson<{
              readonly ok?: boolean;
              readonly kind?: string;
              readonly config?: import("./contracts.js").AudioSpeechConfigView;
              readonly readiness?: import("./contracts.js").AudioSpeechReadiness;
              readonly code?: string;
              readonly message?: string;
            }>(response);
            if (
              !response.ok ||
              payload.ok !== true ||
              payload.config === undefined ||
              payload.readiness === undefined
            ) {
              throw hostResponseError(
                payload,
                response,
                "Could not load voice output settings",
              );
            }
            return {
              kind: "web.audio-speech-config",
              config: payload.config,
              readiness: payload.readiness,
            };
          },
          async saveAudioSpeechConfig(request) {
            const path = requiredHostPath(
              options.audioSpeechPath,
              "audio speech configuration",
            );
            const response = await fetchImpl(path, {
              method: "PUT",
              headers: {
                accept: "application/json",
                "content-type": "application/json",
                "x-wanex-host-session": options.hostSessionToken,
              },
              body: JSON.stringify(request),
            });
            const payload = await readHostJson<{
              readonly ok?: boolean;
              readonly kind?: string;
              readonly config?: import("./contracts.js").AudioSpeechConfigView;
              readonly readiness?: import("./contracts.js").AudioSpeechReadiness;
              readonly code?: string;
              readonly message?: string;
            }>(response);
            if (
              !response.ok ||
              payload.ok !== true ||
              payload.config === undefined ||
              payload.readiness === undefined
            ) {
              const error = hostResponseError(
                payload,
                response,
                "Could not save voice output settings",
              ) as Error & { code?: string };
              if (typeof payload.code === "string") error.code = payload.code;
              throw error;
            }
            return {
              kind: "web.audio-speech-config",
              config: payload.config,
              readiness: payload.readiness,
            };
          },
          async synthesizeSpeech(request, callOptions) {
            const path = requiredHostPath(
              options.audioSpeechPath,
              "audio speech synthesis",
            );
            const response = await fetchImpl(path, {
              method: "POST",
              headers: {
                "content-type": "application/json",
                "x-wanex-host-session": options.hostSessionToken,
              },
              body: JSON.stringify(request),
              ...(callOptions?.signal === undefined ? {} : { signal: callOptions.signal }),
            });
            if (!response.ok) {
              const payload = await readHostJson<{
                readonly ok?: boolean;
                readonly code?: string;
                readonly message?: string;
              }>(response);
              const error = hostResponseError(
                payload,
                response,
                "Speech synthesis failed",
              ) as Error & { code?: string };
              if (typeof payload.code === "string") error.code = payload.code;
              throw error;
            }
            const content = new Uint8Array(await response.arrayBuffer());
            return {
              kind: "web.audio-synthesized",
              content,
              mediaType: response.headers.get("content-type") || "audio/mpeg",
              modelId: response.headers.get("x-wanex-speech-model") || "",
              providerId: response.headers.get("x-wanex-speech-provider") || "",
            };
          },
        }),
    async prepareResourceDelivery(request): Promise<PreparedResourceDelivery> {
      const path = requiredHostPath(
        options.resourceDeliveryPreparePath,
        "resource delivery",
      );
      const response = await fetchImpl(path, {
        method: "POST",
        headers: {
          accept: "application/json",
          "content-type": "application/json",
          "x-wanex-host-session": options.hostSessionToken,
        },
        body: JSON.stringify(request),
      });
      const payload = await readHostJson<ResourceDeliveryPreparePayload>(response);
      if (!response.ok || payload.ok !== true || payload.delivery === undefined) {
        throw hostResponseError(payload, response, "Resource delivery prepare failed");
      }
      const delivery = validatePreparedResourceDelivery(payload.delivery, request);
      activeResourceDeliveryUrls.add(delivery.url);
      return delivery;
    },
    async releaseResourceDelivery(delivery): Promise<void> {
      if (delivery.kind !== "web.resource-delivery") {
      throw new Error("Resource delivery release is invalid");
      }
      if (!activeResourceDeliveryUrls.delete(delivery.url)) return;
      const response = await fetchImpl(delivery.url, {
        method: "DELETE",
        headers: {
          "x-wanex-host-session": options.hostSessionToken,
        },
      });
      if (!response.ok) {
        const payload = await readHostJson<HostPayload>(response);
        throw hostResponseError(payload, response, "Resource delivery release failed");
      }
    },
    async listProviders(): Promise<ProviderList> {
      const path = requiredHostPath(options.providerManagementPath, "Provider management");
      const response = await sendHostJson(path, "GET");
      const payload = await readHostJson<ProviderListPayload>(response);
      if (!response.ok || payload.ok !== true || payload.providers === undefined) {
        throw hostResponseError(payload, response, "Provider list failed");
      }
      return payload.providers;
    },
    async configureProviderConnection(request) {
      return await mutateConnection("POST", request);
    },
    async removeProvider(request) {
      return await mutateConnection("DELETE", request);
    },
    async refreshModelCatalog(): Promise<ModelCatalogRefreshResult> {
      const path = requiredHostPath(options.modelCatalogRefreshPath, "model catalog refresh");
      const response = await sendHostJson(path, "POST", {});
      const payload = await readHostJson<ModelCatalogRefreshPayload>(response);
      if (
        !response.ok ||
        payload.ok !== true ||
        payload.refresh?.kind !== "assistant-host.model-catalog.refreshed" ||
        payload.suggestions === undefined
      ) {
        throw hostResponseError(payload, response, "Model catalog refresh failed");
      }
      if (payload.snapshot !== undefined) adoptSnapshotCursor(payload.snapshot);
      return {
        kind: "web.model-catalog-refreshed",
        ...(payload.snapshot === undefined ? {} : { snapshot: payload.snapshot }),
        revision: payload.refresh.revision,
        providerCount: payload.refresh.providerCount,
        modelCount: payload.refresh.modelCount,
        ...(payload.reasoningTemplates === undefined ? {} : { reasoningTemplates: reasoningTemplates(payload.reasoningTemplates) }),
        suggestions: modelSuggestions(payload.suggestions.providers),
        imageGenerationSuggestions: modelSuggestions(payload.imageGenerationSuggestions === undefined ? {} : payload.imageGenerationSuggestions),
      };
    },
    ...(options.modelCatalogRefreshPath === undefined ? {} : {
      async readModelCatalog() {
        const response = await sendHostJson(options.modelCatalogRefreshPath!, "GET");
        const payload = await readHostJson<ModelCatalogRefreshPayload>(response);
        if (!response.ok || payload.ok !== true || payload.suggestions === undefined) {
          throw new Error("Model catalog could not be loaded");
        }
        return {
          kind: "web.model-catalog" as const,
          ...(payload.reasoningTemplates === undefined ? {} : { reasoningTemplates: reasoningTemplates(payload.reasoningTemplates) }),
        suggestions: modelSuggestions(payload.suggestions.providers),
          imageGenerationSuggestions: modelSuggestions(payload.imageGenerationSuggestions === undefined ? {} : payload.imageGenerationSuggestions),
        };
      },
    }),
    ...(options.providerManagementPath === undefined ? {} : {
      async discoverProviderModels(request: import("./contracts.js").DiscoverProviderModelsRequest) {
        const response = await sendHostJson(`${options.providerManagementPath}/models`, "POST", request);
        const payload = await readHostJson<HostPayload & { readonly models?: unknown }>(response);
        if (!response.ok || payload.ok !== true) {
          const code = payload.error?.code;
          throw new ProviderModelDiscoveryError(typeof code === "string" && code.length <= 128 ? code : "transport_failed");
        }
        return providerModelList(payload.models);
      },
      async discoverLocalProviders(callOptions?: { readonly signal?: AbortSignal }) {
        const response = await sendHostJson(`${options.providerManagementPath}/local`, "GET", undefined, callOptions?.signal);
        const payload = await readHostJson<HostPayload & { readonly servers?: unknown }>(response);
        if (!response.ok || payload.ok !== true) {
          throw hostResponseError(payload, response, "Local model servers could not be checked");
        }
        return discoveredLocalProviderServers(payload.servers);
      },
    }),
    async setupImageGenerationAndContinue(request): Promise<CapabilitySetupResult> {
      const path = requiredHostPath(options.capabilitySetupPath, "capability setup");
      const response = await sendHostJson(path, "POST", request);
      const payload = await readHostJson<CapabilitySetupPayload>(response);
      if (!response.ok || payload.ok !== true || payload.snapshot === undefined) {
        throw hostResponseError(payload, response, "Capability setup failed");
      }
      adoptSnapshotCursor(payload.snapshot);
      return {
        kind: "web.capability-setup",
        snapshot: payload.snapshot,
      };
    },
    ...(options.skillSettingsPath === undefined ? {} : { skillLibrary: Object.fromEntries(
      ["composer", "list", "detail", "preview", "import", "setEnabled", "remove"].map(operation => [operation, async (request: unknown = {}) => {
        const response = await sendHostJson(options.skillSettingsPath!, "POST", { operation, request });
        const payload = await readHostJson<{ ok?: boolean; result?: unknown }>(response);
        if (!response.ok || payload.ok !== true || !validSkillResult(operation, payload.result)) throw hostResponseError(payload, response, "Skill settings failed");
        return payload.result;
      }])
    ) as unknown as SkillLibraryPort }),
    ...(mcpSettings === undefined ? {} : { mcpSettings }),
    ...(channelSettings === undefined ? {} : { channelSettings }),
    subscribe(listener) {
      listeners.add(listener);
      startStream();
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) {
          clearTimeout(reconnect);
          reconnect = undefined;
          streamAbort?.abort();
          streamAbort = undefined;
          streamStarted = false;
        }
      };
    },
  };

  async function readCanonicalSnapshot(operation: "snapshot" | "refresh") {
    const response = await sendRequest({
      kind: "web.request",
      operation,
    });
    if (!response.ok) throw new Error(response.error.message);
    if (response.operation !== "snapshot" && response.operation !== "refresh" && response.operation !== "reconcileEvents") {
      throw new Error("The host returned an action response for a snapshot read");
    }
    adoptSnapshotCursor(response.snapshot);
    return response.snapshot;
  }

  async function mutateConnection(method: "POST" | "DELETE", request: import("@wanex/assistant/provider-configuration").ProviderConnectionCommand | { readonly connectionId: string }): Promise<import("./contracts.js").ProviderConnectionMutationResult> {
    const path = requiredHostPath(options.providerManagementPath, "Provider management");
    const response = await sendHostJson(path, method, request);
    const payload = await readHostJson<ProviderMutationPayload>(response);
    if (!response.ok || payload.ok !== true || payload.result?.kind !== (method === "DELETE" ? "assistant-host.provider.removed" : "assistant-host.provider-connection-updated") ||
        payload.result.connectionId !== ("action" in request && request.action === "select-purpose" ? "" : request.connectionId)) {
      if (payload.error?.code?.startsWith("provider_model_discovery_")) throw new ProviderModelDiscoveryError(payload.error.code);
      throw hostResponseError(payload, response, "Provider mutation failed");
    }
    if (payload.snapshot) adoptSnapshotCursor(payload.snapshot);
    return { kind: "web.provider-mutated", ...(payload.providers ? { providers: payload.providers } : {}),
      ...(payload.snapshot ? { snapshot: payload.snapshot } : {}),
      ...(payload.result.discoveryFailure === undefined ? {} : { discoveryFailure: payload.result.discoveryFailure }),
      ...(payload.readbackFailed ? { readbackFailed: true } : {}) };
  }

  function createChannelSettingsClient(path: string): ChannelSettingsClient {
    async function postChannel<T>(
      operation: string,
      request: Record<string, unknown>,
      extract: (payload: Record<string, unknown>) => T | undefined,
      fallbackError: string,
      signal?: AbortSignal,
    ): Promise<T> {
      const response = await sendHostJson(path, "POST", { operation, request }, signal);
      const payload = await readHostJson<HostPayload & Record<string, unknown>>(response);
      if (!response.ok || payload.ok !== true) {
        throw hostResponseError(payload, response, fallbackError);
      }
      const value = extract(payload);
      if (value === undefined) {
        throw new Error(fallbackError);
      }
      return value;
    }

    return {
      async listChannels() {
        const response = await fetchImpl(path, {
          method: "GET",
          headers: {
            accept: "application/json",
            "x-wanex-host-session": options.hostSessionToken,
          },
        });
        const payload = await readHostJson<HostPayload & { readonly channels?: readonly ChannelAccountView[] }>(response);
        if (!response.ok || payload.ok !== true || !Array.isArray(payload.channels)) {
          throw hostResponseError(payload, response, "Channels could not be loaded");
        }
        return payload.channels;
      },
      startQrOnboarding: (request) =>
        postChannel<ChannelQrStartResult>(
          "start-qr",
          request,
          (payload) => payload.result as ChannelQrStartResult | undefined,
          "Could not start QR login",
        ),
      pollQrOnboarding: (request) =>
        postChannel<ChannelQrStatusResult>(
          "poll-qr",
          request,
          (payload) => payload.result as ChannelQrStatusResult | undefined,
          "Could not check QR login status",
        ),
      cancelQrOnboarding: async (request) => {
        await postChannel<true>(
          "cancel-qr",
          request,
          () => true,
          "Could not cancel QR login",
        );
      },
      connectTelegram: (request) =>
        postChannel<ChannelAccountView>(
          "connect-telegram",
          request,
          (payload) => payload.channel as ChannelAccountView | undefined,
          "Could not connect Telegram bot",
        ),
      connectChannel: (request) =>
        postChannel<ChannelAccountView>(
          "connect-channel",
          request,
          (payload) => payload.channel as ChannelAccountView | undefined,
          "Could not connect channel",
        ),
      refreshOwnerPairing: (request) =>
        postChannel<ChannelAccountView>(
          "refresh-owner-pairing",
          request,
          (payload) => payload.channel as ChannelAccountView | undefined,
          "Could not refresh binding QR code",
        ),
      waitOwnerPairing: (request, callOptions) =>
        postChannel<ChannelAccountView>(
          "wait-owner-pairing",
          request,
          (payload) => payload.channel as ChannelAccountView | undefined,
          "Could not observe channel binding",
          callOptions?.signal,
        ),
      updateChannel: (request) =>
        postChannel<ChannelAccountView>(
          "update-channel",
          request,
          (payload) => payload.channel as ChannelAccountView | undefined,
          "Could not update channel settings",
        ),
      sendTestMessage: (request) =>
        postChannel<ChannelTestResult>(
          "send-test",
          request,
          (payload) => payload.result as ChannelTestResult | undefined,
          "Could not send test message",
        ),
      listSchedulePushes: async () =>
        await postChannel<readonly import("./contracts.js").ScheduleChannelPushBinding[]>(
          "list-schedule-pushes",
          {},
          (p) => (Array.isArray(p.bindings) ? p.bindings : undefined),
          "Could not load schedule push settings",
        ),
      setSchedulePush: async (request) =>
        await postChannel<import("./contracts.js").ScheduleChannelPushBinding | null>(
          "set-schedule-push",
          request,
          (p) =>
            p.binding === null
              ? null
              : isRecord(p.binding)
                ? (p.binding as unknown as import("./contracts.js").ScheduleChannelPushBinding)
                : undefined,
          "Could not save schedule push settings",
        ),
      disconnectChannel: async (request) => {
        await postChannel<true>(
          "disconnect-channel",
          request,
          () => true,
          "Could not disconnect channel",
        );
      },
    };
  }

  function createMcpSettingsClient(path: string): McpSettingsClient {
    return {
      beginAuth: request => sendMcpCommand(path, "begin-auth", request, validAuthStart),
      authStatus: request => sendMcpCommand(path, "auth-status", request, (v): v is { status: "pending" | "complete" | "failed" | "cancelled" } => isRecord(v) && ["pending", "complete", "failed", "cancelled"].includes(v.status as string)),
      waitAuth: (request, callOptions) => sendMcpCommand(path, "wait-auth", request, (v): v is { status: "pending" | "complete" | "failed" | "cancelled" } => isRecord(v) && ["pending", "complete", "failed", "cancelled"].includes(v.status as string), callOptions?.signal),
      cancelAuth: request => sendMcpCommand(path, "cancel-auth", request, isRecord),
      readDetail: request => sendMcpCommand<McpServerDetail>(path, "read-detail", request, validMcpDetail),
      catalog: request => sendMcpCommand<McpCatalog>(path, "catalog", request, validMcpCatalog),
      previewResource: request => sendMcpCommand<McpContentPreview>(path, "preview-resource", request, validMcpPreview),
      previewPrompt: request => sendMcpCommand<McpContentPreview>(path, "preview-prompt", request, validMcpPreview),
      async listServers() {
        const response = await sendHostJson(path, "GET");
        const payload = await readHostJson<McpServerListPayload>(response);
        if (!response.ok || payload.ok !== true ||
          !validMcpServerList(payload.servers)) {
          throw hostResponseError(payload, response, "MCP server list failed");
        }
        return payload.servers;
      },
      async stageCredential(request) {
        return await sendMcpCommand<McpCredentialSetupResult>(
          path,
          "stage-credential",
          request,
          (value): value is McpCredentialSetupResult =>
            isRecord(value) &&
            value.kind === "assistant-host.mcp-credential-setup" &&
            typeof value.setupId === "string" &&
            Number.isSafeInteger(value.expiresAt),
        );
      },
      async saveServer(request: McpSaveServerRequest) {
        return await sendMcpCommand<McpServerMutationResult>(
          path,
          "save-server",
          request,
          validMcpMutationResult,
        );
      },
      async updateServer(request) {
        return await sendMcpCommand<McpServerMutationResult>(
          path,
          "update-server",
          request,
          validMcpMutationResult,
        );
      },
      async setServerEnabled(request) {
        return await sendMcpCommand<McpServerMutationResult>(
          path,
          "set-server-enabled",
          request,
          validMcpMutationResult,
        );
      },
      async removeServer(request) {
        return await sendMcpCommand<McpServerMutationResult>(
          path,
          "remove-server",
          request,
          validMcpMutationResult,
        );
      },
      async reloadServers(request = {}) {
        return await sendMcpCommand<McpSettingsResultBase>(
          path,
          "reload-servers",
          request,
          validMcpSettingsResult,
        );
      },
    };
  }

  async function sendMcpCommand<T>(
    path: string,
    operation: string,
    request: unknown,
    validate: (value: unknown) => value is T,
    signal?: AbortSignal,
  ): Promise<T> {
    const response = await sendHostJson(path, "POST", { operation, request }, signal);
    const payload = await readHostJson<McpCommandPayload>(response);
    if (!response.ok || payload.ok !== true ||
      payload.operation !== operation || !validate(payload.result)) {
      throw hostResponseError(payload, response, "MCP settings operation failed");
    }
    return payload.result;
  }

  async function sendHostJson(
    path: string,
    method: "GET" | "POST" | "DELETE",
    body?: unknown,
    signal?: AbortSignal,
  ): Promise<Response> {
    return await fetchImpl(path, {
      method,
      headers: {
        accept: "application/json",
        "content-type": "application/json",
        "x-wanex-host-session": options.hostSessionToken,
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      ...(signal === undefined ? {} : { signal }),
    });
  }

  async function sendRequest(
    request: Request,
    signal?: AbortSignal,
  ): Promise<ApplicationResponse> {
    const response = await fetchImpl(options.requestPath, {
      ...(signal === undefined ? {} : { signal }),
      method: "POST",
      headers: {
        accept: "application/json",
        "content-type": "application/json",
        "x-wanex-host-session": options.hostSessionToken,
      },
      body: JSON.stringify({
        ...request,
        requestId: request.requestId ?? createRendererRequestId(),
      }),
    });
    const payload = (await response.json()) as ApplicationResponse;
    if (!response.ok && payload.ok) {
      throw new Error(`Request failed with HTTP ${response.status}`);
    }
    return payload;
  }

  function startStream(): void {
    // The directory can subscribe before its first read. Start from that read's
    // cursor instead of replaying an unbounded cold-start backlog into the UI.
    if (streamStarted || reconnect !== undefined || listeners.size === 0 || streamId === undefined || options.eventStreamPath === undefined) return;
    streamStarted = true;
    const abort = new AbortController();
    streamAbort = abort;
    void consumeEventStream(options.eventStreamPath).finally(() => {
      if (streamAbort !== abort) return;
      streamStarted = false;
      streamAbort = undefined;
      if (listeners.size === 0 || abort.signal.aborted) return;
      reconnect = setTimeout(() => { reconnect = undefined; startStream(); }, retryDelay);
      retryDelay = Math.min(retryDelay * 2, 5_000);
    });
  }

  async function consumeEventStream(path: string): Promise<void> {
    try {
      const abort = streamAbort;
      const response = await fetchImpl(path, {
        headers: {
          accept: "text/event-stream",
          "cache-control": "no-store",
          "x-wanex-host-session": options.hostSessionToken,
          ...(streamId === undefined || lastSequence === undefined
            ? {}
            : { "last-event-id": `${streamId}:${lastSequence}` }),
        },
        ...(abort === undefined ? {} : { signal: abort.signal }),
      });
      if (!response.ok || response.body === null) {
      throw new Error(`Live updates failed with HTTP ${response.status}`);
      }
      emit({ kind: "stream-state", state: "open" });
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) break;
        buffer += decoder.decode(chunk.value, { stream: true });
        const frames = splitFrames(buffer);
        buffer = frames.remaining;
        for (const frame of frames.frames) emitFrame(frame);
      }
      buffer += decoder.decode();
      for (const frame of splitFrames(buffer).frames) emitFrame(frame);
      emit({ kind: "stream-state", state: "unavailable" });
    } catch (error) {
      if (isAbortError(error)) return;
      emit({ kind: "stream-state", state: "unavailable" });
    }
  }

  function emitFrame(frame: string): void {
    const data = frame
      .split(/\r?\n/)
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).replace(/^ /, ""))
      .join("\n");
    if (data.length === 0) return;
    try {
      const payload = JSON.parse(data) as SurfaceStreamPayload;
      if (payload.kind === "assistant.surface-stream.reset") {
        if (validCursor(payload.streamId, payload.latestSequence)) {
          streamId = payload.streamId;
          lastSequence = payload.latestSequence;
          streamNeedsReset = false;
        }
        emit({ kind: "snapshot-invalidated" });
        return;
      }
      const event = payload.event;
      if (
        payload.kind !== "assistant.surface-stream.event" ||
        payload.streamId === undefined ||
        !isSurfaceEvent(event) ||
        !validCursor(payload.streamId, event.sequence)
      ) {
        emit({ kind: "snapshot-invalidated" });
        return;
      }
      const admission = admitStreamSequence(payload.streamId, event.sequence);
      if (admission !== "gap") retryDelay = 250;
      if (admission === "covered") return;
      if (admission === "gap") {
        emit({ kind: "snapshot-invalidated" });
        return;
      }
      const projected = projectSurfaceEvent(event as SurfaceEvent, payload.streamId);
      if (projected !== undefined) emit(projected);
    } catch {
      emit({ kind: "snapshot-invalidated" });
    }
  }

  function emit(event: ClientEvent): void {
    for (const listener of listeners) listener(event);
  }

  function adoptSnapshotCursor(snapshot: {
    readonly eventStreamId?: string;
    readonly eventCursor: number;
  }): void {
    if (snapshot.eventStreamId === undefined) return;
    if (streamId === snapshot.eventStreamId && lastSequence !== undefined) {
      // A refresh can finish before an already queued stream frame. Keep that
      // frame: attention is an event, whereas ordinary invalidations are covered
      // by the snapshot. A genuine stream gap still requires a canonical reset.
      if (!streamStarted || streamNeedsReset) {
        lastSequence = Math.max(lastSequence, snapshot.eventCursor);
        streamNeedsReset = false;
      }
      return;
    }
    streamId = snapshot.eventStreamId;
    lastSequence = snapshot.eventCursor;
    streamNeedsReset = false;
    startStream();
  }

  function admitStreamSequence(
    nextStreamId: string,
    sequence: number,
  ): "admit" | "covered" | "gap" {
    if (streamId === undefined || lastSequence === undefined) {
      streamId = nextStreamId;
      lastSequence = sequence;
      return "admit";
    }
    if (nextStreamId !== streamId) { streamNeedsReset = true; return "gap"; }
    if (sequence <= lastSequence) return "covered";
    if (sequence !== lastSequence + 1) { streamNeedsReset = true; return "gap"; }
    lastSequence = sequence;
    return "admit";
  }

  return client;
}

function requiredHostPath(path: string | undefined, capability: string): string {
  if (path === undefined || path.length === 0) {
    throw new Error(`${capability} is unavailable in this host`);
  }
  return path;
}

function validatePreparedResourceDelivery(
  delivery: PreparedResourceDelivery,
  request: {
    readonly resourceId: string;
    readonly sha256: string;
    readonly purpose: "preview" | "media";
    readonly sessionId?: string;
  },
): PreparedResourceDelivery {
  if (
    delivery.kind !== "web.resource-delivery" ||
    delivery.resourceId !== request.resourceId ||
    delivery.sha256 !== request.sha256 ||
    delivery.purpose !== request.purpose ||
    delivery.sessionId !== request.sessionId ||
    !isScopedHostPath(delivery.url) ||
    !Number.isSafeInteger(delivery.expiresAt) ||
    delivery.expiresAt <= 0
  ) {
    throw new Error("Resource delivery response is invalid");
  }
  return delivery;
}

function isScopedHostPath(value: string): boolean {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > 2_048 ||
    !value.startsWith("/") ||
    value.startsWith("//") ||
    value.includes("\\") ||
    /[\u0000-\u001f\u007f]/.test(value)
  ) return false;
  try {
    const parsed = new URL(value, "http://wanex.invalid");
    return parsed.origin === "http://wanex.invalid" && parsed.hash.length === 0;
  } catch {
    return false;
  }
}

async function readHostJson<T>(response: Response): Promise<T> {
  try {
    return await response.json() as T;
  } catch {
    return {
      ok: false,
      error: { message: `Host returned HTTP ${response.status}` },
    } as T;
  }
}

function hostResponseError(
  payload: HostPayload,
  response: Response,
  fallback: string,
): Error {
  return new Error(payload.error?.message ?? `${fallback} with HTTP ${response.status}`);
}

interface HostPayload {
  readonly ok?: boolean;
  readonly error?: { readonly message?: string; readonly code?: string };
}

interface AttachmentUploadPayload extends HostPayload {
  readonly upload?: {
    readonly attachment: AttachmentUploadResult["attachment"];
    readonly attachments: AttachmentUploadResult["attachments"];
  };
  readonly snapshot?: AttachmentUploadResult["snapshot"];
}

interface ProviderListPayload extends HostPayload {
  readonly providers?: ProviderList;
}

interface ProviderMutationPayload extends HostPayload {
  readonly readbackFailed?: boolean;
  readonly result?: { readonly kind: string; readonly connectionId: string; readonly discoveryFailure?: string };
  readonly providers?: ProviderList;
  readonly snapshot?: Snapshot;
}

interface ModelCatalogRefreshPayload extends HostPayload {
  readonly snapshot?: Snapshot;
  readonly reasoningTemplates?: unknown;
  readonly imageGenerationSuggestions?: unknown;
  readonly refresh?: {
    readonly kind?: string;
    readonly revision: string;
    readonly providerCount: number;
    readonly modelCount: number;
  };
  readonly suggestions?: {
    readonly providers: Readonly<Record<string, readonly string[]>>;
  };
}

interface CapabilitySetupPayload extends HostPayload {
  readonly snapshot?: CapabilitySetupResult["snapshot"];
}

interface McpServerListPayload extends HostPayload {
  readonly servers?: unknown;
}

interface McpCommandPayload extends HostPayload {
  readonly operation?: string;
  readonly result?: unknown;
}

interface ResourceDeliveryPreparePayload extends HostPayload {
  readonly delivery?: PreparedResourceDelivery;
}

interface SurfaceStreamPayload {
  readonly kind?: string;
  readonly streamId?: string;
  readonly latestSequence?: number;
  readonly event?: unknown;
}

function validCursor(
  streamId: string | undefined,
  sequence: number | undefined,
): streamId is string {
  return streamId !== undefined &&
    /^[A-Za-z0-9._-]{1,200}$/.test(streamId) &&
    Number.isSafeInteger(sequence) &&
    (sequence ?? -1) >= 0;
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

function createRendererRequestId(): string {
  const randomUuid = globalThis.crypto?.randomUUID;
  if (randomUuid === undefined) {
    throw new Error("The browser client requires crypto.randomUUID");
  }
  return randomUuid.call(globalThis.crypto);
}

function splitFrames(input: string): {
  readonly frames: readonly string[];
  readonly remaining: string;
} {
  const frames: string[] = [];
  let remaining = input;
  for (;;) {
    const match = /\r?\n\r?\n/.exec(remaining);
    if (match === null || match.index === undefined) break;
    frames.push(remaining.slice(0, match.index));
    remaining = remaining.slice(match.index + match[0].length);
  }
  return { frames, remaining };
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validMcpSettingsResult(value: unknown): value is McpSettingsResultBase {
  return isRecord(value) &&
    (value.reloadOutcome === "unchanged" ||
      value.reloadOutcome === "published" ||
      value.reloadOutcome === "rejected" ||
      value.reloadOutcome === "failed") &&
    validMcpServerList(value.servers);
}

function validMcpMutationResult(value: unknown): value is McpServerMutationResult {
  if (!validMcpSettingsResult(value)) return false;
  const record = value as unknown as Readonly<Record<string, unknown>>;
  if ((record.kind !== "applied" && record.kind !== "conflict") ||
    typeof record.serverId !== "string") return false;
  return record.kind === "applied" ||
    (Number.isSafeInteger(record.expectedRevision) ||
      record.expectedRevision === null) &&
    (Number.isSafeInteger(record.currentRevision) || record.currentRevision === null);
}
