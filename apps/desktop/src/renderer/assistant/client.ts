import type {
  Client,
  ClientEvent,
  PreparedResourceDelivery,
} from "@wanex/assistant-ui/client";
import type {
  DesktopAssistantConnection,
  DesktopAssistantRendererBridge,
} from "../../assistant/bridge.js";

export function createDesktopRemoteAssistantClient(
  bridge: DesktopAssistantRendererBridge,
  activation: DesktopAssistantConnection,
): Client {
  return Object.freeze({
    ...(bridge.readConversation === undefined ? {} : { readConversation: (request: import("@wanex/assistant-ui").ConversationReadRequest) => bridge.readConversation!({ ...request, generation: activation.generation }) }),
    ...(bridge.searchConversations === undefined ? {} : { searchConversations: (request: import("@wanex/assistant-ui").ConversationSearchRequest) => bridge.searchConversations!({ ...request, generation: activation.generation }) }),
    ...(bridge.readUsageSummary === undefined ? {} : { readUsageSummary: (request?: import("@wanex/assistant-ui").UsageSummaryRequest) => bridge.readUsageSummary!({ ...(request ?? {}), generation: activation.generation }) }),
    ...(bridge.searchWorkspaceFiles === undefined ? {} : { searchWorkspaceFiles: (request: import("@wanex/assistant-ui").WorkspaceFileSearchRequest) => bridge.searchWorkspaceFiles!({ ...request, generation: activation.generation }) }),
    async readConversationMemories(input: Parameters<NonNullable<Client["readConversationMemories"]>>[0]) {
      const response = await bridge.dispatchAction({ generation: activation.generation, action: { type: "read-memories", input } });
      const output = response.ok ? response.output : undefined;
      return output?.kind === "web.memory" && output.result.kind === "assistant.memory-page" ? output.result : null;
    },
    async readInitialSnapshot() {
      return activation.snapshot;
    },
    async readSnapshot() {
      return await bridge.readSnapshot(activation.generation);
    },
    async dispatchAction(
      action: Parameters<Client["dispatchAction"]>[0],
      options: Parameters<Client["dispatchAction"]>[1],
    ) {
      return await bridge.dispatchAction({
        generation: activation.generation,
        action,
        ...(options?.requestId === undefined
          ? {}
          : { requestId: options.requestId }),
      });
    },
    async uploadAttachment(
      request: Parameters<NonNullable<Client["uploadAttachment"]>>[0],
    ) {
      return await bridge.uploadAttachment({
        generation: activation.generation,
        ...request,
      });
    },
    async prepareResourceDelivery(
      request: Parameters<NonNullable<Client["prepareResourceDelivery"]>>[0],
    ) {
      return await bridge.prepareResourceDelivery({
        generation: activation.generation,
        ...request,
      });
    },
    async releaseResourceDelivery(
      delivery: Pick<PreparedResourceDelivery, "kind" | "url">,
    ) {
      await bridge.releaseResourceDelivery({
        generation: activation.generation,
        delivery: {
          kind: delivery.kind,
          url: delivery.url,
        },
      });
    },
    async openExternalUrl(url: string) {
      await bridge.openExternalUrl(url);
    },
    subscribe(listener: (event: ClientEvent) => void) {
      return bridge.subscribe(activation.generation, (envelope) => {
        if (envelope.generation === activation.generation) {
          listener(envelope.event);
        }
      });
    },
  });
}
