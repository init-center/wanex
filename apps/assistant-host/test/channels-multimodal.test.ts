import { createCipheriv, createHash, randomBytes } from "node:crypto";
import type {
  ConversationEvent,
  ConversationEventListener,
  ConversationOperationReadModel,
  ConversationResourcePart,
} from "@wanex/assistant";
import type { JsonValue, ResourceRecord } from "@wanex/protocol";
import type { SecretResolverPort, SecretStorePort } from "@wanex/runtime/secrets";
import { describe, expect, it, vi } from "vite-plus/test";
import {
  ChannelMediaLimitError,
  DINGTALK_BOT_CALLBACK_TOPIC,
  FRAME_TYPE_DATA,
  QQ_INTENT_GROUP_AND_C2C_EVENT,
  createLocalChannelManager,
  decryptWechatAesEcb,
  decryptWecomAesCbc,
  downloadBoundedBytes,
  encodePbbp2Frame,
  encryptWechatAesEcb,
  inferMediaType,
  type ChannelWebSocket,
} from "../src/channels/index.js";
import type { ChannelBridgeAudioPort, ChannelBridgeShell } from "../src/channels/bridge.js";
import { LocalAudioTranscriptionError } from "../src/provider/audio-transcription.js";

const PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
]);
const PDF_BYTES = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a]);
const OGG_BYTES = new Uint8Array([0x4f, 0x67, 0x67, 0x53, 0x00, 0x02, 0x00, 0x00]);

function createMockStorage() {
  const entries = new Map<string, { value: JsonValue; revision: number }>();
  return {
    entries,
    storage: {
      getConfigEntry: vi.fn(async (key: string) => {
        const found = entries.get(key);
        return found === undefined
          ? null
          : { key, value: found.value, revision: found.revision, updatedAt: 1 };
      }),
      compareAndApplyConfigMutations: vi.fn(
        async (mutation: {
          conditions: readonly { key: string; expectedRevision: number | null }[];
          puts: readonly { key: string; value: JsonValue }[];
          deletes: readonly string[];
        }) => {
          for (const cond of mutation.conditions) {
            const current = entries.get(cond.key)?.revision ?? null;
            if (current !== cond.expectedRevision) {
              return { kind: "conflict" as const, conflicts: [] };
            }
          }
          for (const put of mutation.puts) {
            const prev = entries.get(put.key)?.revision ?? 0;
            entries.set(put.key, { value: put.value, revision: prev + 1 });
          }
          for (const del of mutation.deletes) {
            entries.delete(del);
          }
          return { kind: "applied" as const, entries: [] };
        },
      ),
    },
  };
}

function createMockSecrets() {
  const secrets = new Map<string, string>();
  const resolve: SecretResolverPort["resolve"] = vi.fn(async (ref: string) => {
    const value = secrets.get(ref);
    if (value === undefined) throw new Error(`Missing secret: ${ref}`);
    return {
      ref,
      provider: "test-keychain",
      disposed: false,
      reveal: () => value,
      dispose: () => {},
      toJSON: () => {
        throw new Error("Secrets cannot be serialized");
      },
    };
  });
  const credentialStore: SecretStorePort = {
    scheme: "test-keychain",
    resolve,
    put: vi.fn(async ({ ref, value }: { readonly ref: string; readonly value: string }) => {
      secrets.set(ref, value);
    }),
    delete: vi.fn(async (ref: string) => {
      secrets.delete(ref);
    }),
  };
  return { credentialStore, secretResolver: { resolve } as SecretResolverPort };
}

function createMultimodalMockShell(options?: {
  readonly rejectDocumentAttachment?: boolean;
  readonly holdTurnOnText?: string;
  readonly produceOutboundParts?: (
    ingest: (content: Uint8Array, mediaType: string, kind: ResourceRecord["kind"], label: string) => ResourceRecord,
  ) => readonly ConversationResourcePart[];
}) {
  const listeners = new Set<ConversationEventListener>();
  const operations = new Map<string, ConversationOperationReadModel>();
  const resources = new Map<string, { readonly record: ResourceRecord; readonly bytes: Uint8Array }>();
  const submitted: Array<{
    readonly text: string;
    readonly sessionId?: string;
    readonly assistantId?: string | null;
    readonly attachmentResourceIds?: readonly string[];
    readonly createNewSession?: boolean;
    readonly preserveSelection?: boolean;
  }> = [];
  const cancelledCalls: Array<{ readonly sessionId?: string; readonly operationId: string }> = [];
  let seq = 0;
  let sessionSeq = 0;
  let resSeq = 0;

  const emit = (event: ConversationEvent) => {
    for (const listener of listeners) listener(event);
  };

  const storeResource = (
    content: Uint8Array,
    mediaType: string,
    kind: ResourceRecord["kind"],
    label: string,
    origin: ResourceRecord["origin"] = "user_upload",
  ): ResourceRecord => {
    const id = `res_${++resSeq}`;
    const sha256 = createHash("sha256").update(content).digest("hex");
    const record: ResourceRecord = {
      id,
      logicalPath: `resources/${kind}/${id}`,
      kind,
      origin,
      state: "available",
      mediaType,
      label,
      sizeBytes: content.byteLength,
      sha256,
      createdAt: 1,
      updatedAt: 1,
    };
    resources.set(id, { record, bytes: new Uint8Array(content) });
    return record;
  };

  const shell: ChannelBridgeShell = {
    events: {
      subscribeConversationEvents(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
    trustedResources: {
      ingestResource: vi.fn(async (req) =>
        storeResource(req.content, req.mediaType, req.kind ?? "file", req.label ?? "upload", req.origin),
      ),
      readResource: vi.fn(async ({ resourceId }) => resources.get(resourceId)?.record ?? null),
      readResourceContent: vi.fn(async ({ resourceId, expectedSha256, offset, limit }) => {
        const entry = resources.get(resourceId);
        if (!entry || entry.record.sha256 !== expectedSha256) return null;
        const start = offset ?? 0;
        const end = Math.min(entry.bytes.byteLength, start + (limit ?? entry.bytes.byteLength));
        return {
          resourceId,
          sha256: entry.record.sha256,
          totalSizeBytes: entry.bytes.byteLength,
          offset: start,
          content: entry.bytes.subarray(start, end),
          eof: end >= entry.bytes.byteLength,
        };
      }),
    } as unknown as NonNullable<ChannelBridgeShell["trustedResources"]>,
    assistants: {
      list: vi.fn(async () => ({
        kind: "assistant.library" as const,
        available: true,
        assistants: [
          {
            id: "asst-coder",
            name: "代码助手",
            description: "专注编程与架构",
            identity: "Coder",
            workingRules: "",
            access: "workspace" as const,
            revision: 1,
            archived: false,
            updatedAt: 1,
          },
          {
            id: "asst-writer",
            name: "写作助手",
            description: "润色与总结",
            identity: "Writer",
            workingRules: "",
            access: "read_only" as const,
            revision: 1,
            archived: false,
            updatedAt: 1,
          },
        ],
      })),
      save: vi.fn(),
    },
    modelEndpoints: {
      listModelEndpoints: vi.fn(async () => ({
        activeEndpointId: "ep-main",
        endpoints: [
          {
            id: "ep-main",
            active: true,
            credentialConfigured: true,
            connection: { id: "conn-1", providerId: "openai" },
            protocol: { id: "openai" },
            model: {
              id: "gpt-5",
              operations: ["conversation"],
              inputModalities: options?.rejectDocumentAttachment ? ["text"] : ["text", "image", "document"],
              outputModalities: ["text"],
              features: [],
              catalog: { source: "static", revision: "1" },
            },
          },
        ],
      })),
    } as unknown as NonNullable<ChannelBridgeShell["modelEndpoints"]>,
    submitConversationOperation: vi.fn(async (req) => {
      submitted.push({
        text: req.text,
        ...(req.sessionId === undefined ? {} : { sessionId: req.sessionId }),
        ...(req.assistantId === undefined ? {} : { assistantId: req.assistantId }),
        ...(req.attachmentResourceIds === undefined
          ? {}
          : { attachmentResourceIds: [...req.attachmentResourceIds] }),
        ...(req.createNewSession === undefined ? {} : { createNewSession: req.createNewSession }),
        ...(req.preserveSelection === undefined ? {} : { preserveSelection: req.preserveSelection }),
      });

      if (
        options?.rejectDocumentAttachment &&
        req.attachmentResourceIds &&
        req.attachmentResourceIds.length > 0
      ) {
        return {
          kind: "assistant.conversation-operation.rejected" as const,
          reason: "unsupported_attachment" as const,
          message: "active provider does not support document attachment input",
          ...(req.sessionId === undefined ? {} : { sessionId: req.sessionId }),
        };
      }

      const sessionId = req.sessionId ?? `sess-${++sessionSeq}`;
      const operationId = `op-${++seq}`;
      const hold =
        options?.holdTurnOnText !== undefined && req.text.includes(options.holdTurnOnText);

      const outboundParts = options?.produceOutboundParts
        ? options.produceOutboundParts((content, mediaType, kind, label) =>
            storeResource(content, mediaType, kind, label, "tool_output"),
          )
        : [];

      const op: ConversationOperationReadModel = {
        kind: "assistant.conversation-operation",
        operationId,
        sessionId,
        state: hold ? "running" : "succeeded",
        createdAt: 1,
        updatedAt: 2,
        transcript: {
          rows: hold
            ? []
            : [
                {
                  key: `row-${operationId}`,
                  kind: "message",
                  role: "assistant",
                  status: "completed",
                  parts: [
                    {
                      key: "p-text",
                      type: "text",
                      text: `Reply:${req.text}${req.attachmentResourceIds?.length ? ` [att:${req.attachmentResourceIds.length}]` : ""}`,
                    },
                    ...outboundParts,
                  ],
                  capabilityRequests: [],
                  createdAt: 1,
                  updatedAt: 2,
                },
              ],
          totalRows: hold ? 0 : 1,
          truncated: false,
        },
        capabilities: { steerable: false, terminal: !hold } as ConversationOperationReadModel["capabilities"],
      };
      operations.set(sessionId, op);
      return { kind: "assistant.conversation-operation.found" as const, operation: op };
    }),
    readTrackedConversationOperation: vi.fn<ChannelBridgeShell["readTrackedConversationOperation"]>(async (req) => {
      const found = req?.sessionId ? operations.get(req.sessionId) : undefined;
      if (!found) {
        return {
          kind: "assistant.conversation-operation.untracked" as const,
          message: "untracked",
          ...(req?.sessionId === undefined ? {} : { sessionId: req.sessionId }),
        };
      }
      return { kind: "assistant.conversation-operation.found" as const, operation: found };
    }),
    cancelTrackedConversationOperation: vi.fn<NonNullable<ChannelBridgeShell["cancelTrackedConversationOperation"]>>(async (req) => {
      cancelledCalls.push({
        ...(req.sessionId === undefined ? {} : { sessionId: req.sessionId }),
        operationId: req.operationId,
      });
      const existing = req.sessionId ? operations.get(req.sessionId) : undefined;
      if (existing) {
        const next: ConversationOperationReadModel = {
          ...existing,
          state: "cancelled",
          capabilities: { ...existing.capabilities, terminal: true },
        };
        operations.set(existing.sessionId, next);
        emit({
          kind: "assistant.conversation.operation-updated",
          sessionId: existing.sessionId,
          operationId: existing.operationId,
        } as unknown as ConversationEvent);
        return {
          kind: "assistant.conversation-operation.cancel" as const,
          status: "cancelled" as const,
          operation: { kind: "assistant.conversation-operation.found" as const, operation: next },
        };
      }
      return {
        kind: "assistant.conversation-operation.cancel" as const,
        status: "untracked" as const,
        operation: {
          kind: "assistant.conversation-operation.untracked" as const,
          message: "untracked",
          ...(req.sessionId === undefined ? {} : { sessionId: req.sessionId }),
        },
      };
    }),
    resolveTrackedConversationApproval: vi.fn<ChannelBridgeShell["resolveTrackedConversationApproval"]>(async () => ({
      kind: "assistant.conversation-operation.rejected" as const,
      reason: "operation_not_found" as const,
      message: "none",
    })),
  };

  return { shell, submitted, cancelledCalls, resources };
}

function createFakeWebSocketPair() {
  const created: Array<{
    readonly url: string;
    readonly sent: Array<string | Uint8Array>;
    emitOpen(): void;
    emitMessage(data: string | Uint8Array): void;
    emitClose(code?: number): void;
  }> = [];

  const factory = (url: string): ChannelWebSocket => {
    const listeners = new Map<string, Set<(event: { data?: unknown; code?: number }) => void>>();
    let readyState = 0;
    const sent: Array<string | Uint8Array> = [];
    const dispatch = (type: string, event: { data?: unknown; code?: number } = {}) => {
      for (const fn of listeners.get(type) ?? []) fn(event);
    };
    const socket: ChannelWebSocket = {
      get readyState() {
        return readyState;
      },
      send(data) {
        sent.push(typeof data === "string" ? data : new Uint8Array(data));
      },
      close(code) {
        if (readyState === 3) return;
        readyState = 3;
        dispatch("close", { code: code ?? 1000 });
      },
      addEventListener(type, listener) {
        let set = listeners.get(type);
        if (!set) {
          set = new Set();
          listeners.set(type, set);
        }
        set.add(listener as (event: { data?: unknown; code?: number }) => void);
      },
    };
    created.push({
      url,
      sent,
      emitOpen() {
        readyState = 1;
        dispatch("open");
      },
      emitMessage(data) {
        dispatch("message", { data });
      },
      emitClose(code = 1000) {
        readyState = 3;
        dispatch("close", { code });
      },
    });
    return socket;
  };
  return { created, factory };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

async function waitForCondition(predicate: () => boolean, timeoutMs = 2_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
  throw new Error("Timed out waiting for condition.");
}

describe("Phase 2076: IM channels multimodal media, STT, and slash commands", () => {
  it("handles Telegram captionless photo ingestion, outbound sendPhoto/sendDocument, voice STT, and blocks unauthorized media downloads", async () => {
    const { storage } = createMockStorage();
    const { credentialStore, secretResolver } = createMockSecrets();
    const { shell, submitted, resources } = createMultimodalMockShell({
      produceOutboundParts: (ingest) => {
        const chartImg = ingest(PNG_BYTES, "image/png", "image", "chart.png");
        const reportPdf = ingest(PDF_BYTES, "application/pdf", "document", "report.pdf");
        return [
          {
            key: "out-img",
            type: "resource",
            resourceId: chartImg.id,
            sha256: chartImg.sha256,
            sizeBytes: chartImg.sizeBytes,
            kind: "image",
            mediaType: "image/png",
            origin: "tool_output",
            label: "chart.png",
          },
          {
            key: "out-pdf",
            type: "resource",
            resourceId: reportPdf.id,
            sha256: reportPdf.sha256,
            sizeBytes: reportPdf.sizeBytes,
            kind: "document",
            mediaType: "application/pdf",
            origin: "tool_output",
            label: "report.pdf",
          },
        ];
      },
    });

    const transcribeAudio = vi.fn<ChannelBridgeAudioPort["transcribeAudio"]>(async () => ({
      kind: "assistant-host.audio-transcribed",
      text: "帮我总结一下今天的重点",
      modelId: "whisper-large-v3-turbo",
      providerId: "groq",
    }));
    const audioTranscription: ChannelBridgeAudioPort = {
      readConfig: vi.fn<ChannelBridgeAudioPort["readConfig"]>(async () => ({
        config: { mode: "custom", protocol: "openai-compatible", credentialConfigured: true },
        readiness: { ready: true, source: "custom", modelId: "whisper-large-v3-turbo" },
      })),
      transcribeAudio,
    };

    const pendingUpdates: Array<Record<string, unknown>> = [];
    const getFileCalls: string[] = [];
    const sentMedia: Array<{ readonly method: string; readonly field: string; readonly filename: string }> = [];
    const sentTexts: string[] = [];

    const fetchImpl: typeof globalThis.fetch = vi.fn(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.endsWith("/getMe")) {
        return jsonResponse({ ok: true, result: { id: 9001, username: "wanex_mm_bot", first_name: "Wanex" } });
      }
      if (url.endsWith("/setMyCommands") || url.endsWith("/sendChatAction")) {
        return jsonResponse({ ok: true, result: true });
      }
      if (url.endsWith("/getUpdates")) {
        if (pendingUpdates.length > 0) {
          return jsonResponse({ ok: true, result: pendingUpdates.splice(0, pendingUpdates.length) });
        }
        await new Promise((r) => setTimeout(r, 20));
        return jsonResponse({ ok: true, result: [] });
      }
      if (url.endsWith("/getFile")) {
        const body = JSON.parse(String(init?.body ?? "{}")) as { file_id: string };
        getFileCalls.push(body.file_id);
        const filePath = body.file_id === "voice_1" ? "voice/msg.ogg" : "photos/pic.png";
        return jsonResponse({ ok: true, result: { file_id: body.file_id, file_path: filePath } });
      }
      if (url.includes("/file/bot") && url.endsWith("photos/pic.png")) {
        return new Response(PNG_BYTES, { status: 200, headers: { "content-type": "application/octet-stream" } });
      }
      if (url.includes("/file/bot") && url.endsWith("voice/msg.ogg")) {
        return new Response(OGG_BYTES, { status: 200, headers: { "content-type": "audio/ogg" } });
      }
      if (url.endsWith("/sendPhoto") || url.endsWith("/sendDocument")) {
        const method = url.endsWith("/sendPhoto") ? "sendPhoto" : "sendDocument";
        const form = init?.body as FormData;
        const field = method === "sendPhoto" ? "photo" : "document";
        const blob = form.get(field) as File | null;
        sentMedia.push({ method, field, filename: blob?.name ?? "" });
        return jsonResponse({ ok: true, result: { message_id: 200 + sentMedia.length } });
      }
      if (url.endsWith("/sendMessage")) {
        const body = JSON.parse(String(init?.body ?? "{}")) as { text: string };
        sentTexts.push(body.text);
        return jsonResponse({ ok: true, result: { message_id: 100 + sentTexts.length } });
      }
      throw new Error(`Unexpected Telegram URL: ${url}`);
    });

    const manager = createLocalChannelManager({
      shell,
      storage,
      credentialStore,
      secretResolver,
      audioTranscription,
      createCredentialRef: (id, rev) => `test-keychain://${id}/${rev}`,
      fetchImpl,
      initialRetryMs: 20,
    });

    try {
      const ch = await manager.connectTelegram({ botToken: "9001:AAH_demo_secret_token_01" });
      const token = new URL(ch.ownerPairing!.pairUrl!).searchParams.get("start")!;

      // Pair owner
      pendingUpdates.push({
        update_id: 1,
        message: {
          message_id: 1,
          chat: { id: 4242, type: "private" },
          from: { id: 4242, is_bot: false, username: "owner" },
          text: `/start ${token}`,
        },
      });
      await waitForCondition(() => sentTexts.some((t) => t.includes("绑定成功")));

      // Unauthorized user sends a photo -> must trigger ZERO getFile downloads!
      pendingUpdates.push({
        update_id: 2,
        message: {
          message_id: 2,
          chat: { id: 9999, type: "private" },
          from: { id: 9999, is_bot: false, username: "intruder" },
          photo: [{ file_id: "intruder_photo", width: 800, height: 600, file_size: 2000 }],
        },
      });
      await new Promise((r) => setTimeout(r, 60));
      expect(getFileCalls).toHaveLength(0);

      // Authorized owner sends captionless photo -> downloads, ingests PNG, submits isolated turn, receives outbound photo & PDF!
      pendingUpdates.push({
        update_id: 3,
        message: {
          message_id: 3,
          chat: { id: 4242, type: "private" },
          from: { id: 4242, is_bot: false, username: "owner" },
          photo: [
            { file_id: "small_thumb", width: 90, height: 90, file_size: 300 },
            { file_id: "large_photo", width: 1200, height: 900, file_size: 16000 },
          ],
        },
      });
      await waitForCondition(() => sentMedia.length >= 2);
      expect(getFileCalls).toEqual(["large_photo"]);
      expect(submitted[0]?.createNewSession).toBe(true);
      expect(submitted[0]?.preserveSelection).toBe(true);
      expect(submitted[0]?.attachmentResourceIds).toHaveLength(1);
      const ingestedRec = resources.get(submitted[0]!.attachmentResourceIds![0]!)?.record;
      expect(ingestedRec?.mediaType).toBe("image/png");
      expect(ingestedRec?.kind).toBe("image");
      expect(sentMedia.map((m) => `${m.method}:${m.filename}`)).toEqual([
        "sendPhoto:chart.png",
        "sendDocument:report.pdf",
      ]);

      // Authorized owner sends voice note -> auto-transcribed via STT and submitted as prompt text
      pendingUpdates.push({
        update_id: 4,
        message: {
          message_id: 4,
          chat: { id: 4242, type: "private" },
          from: { id: 4242, is_bot: false, username: "owner" },
          voice: { file_id: "voice_1", mime_type: "audio/ogg", file_size: 800 },
        },
      });
      await waitForCondition(() => submitted.length >= 2);
      expect(transcribeAudio).toHaveBeenCalledOnce();
      expect(submitted[1]?.text).toBe("帮我总结一下今天的重点");
    } finally {
      await manager.close();
    }
  });

  it("executes out-of-band /stop during an active turn plus /help, /status, and /assistant switching preserved across /new", async () => {
    const { storage } = createMockStorage();
    const { credentialStore, secretResolver } = createMockSecrets();
    const { shell, submitted, cancelledCalls } = createMultimodalMockShell({
      holdTurnOnText: "LONG_RUNNING_TASK",
    });

    const audioTranscription: ChannelBridgeAudioPort = {
      readConfig: vi.fn<ChannelBridgeAudioPort["readConfig"]>(async () => ({
        config: { mode: "auto", credentialConfigured: false },
        readiness: { ready: false, source: "none", reason: "no_transcription_provider" },
      })),
      transcribeAudio: vi.fn(async () => {
        throw new LocalAudioTranscriptionError(409, "no_transcription_provider", "not configured");
      }),
    };

    const pendingUpdates: Array<Record<string, unknown>> = [];
    const sentTexts: string[] = [];
    const fetchImpl: typeof globalThis.fetch = vi.fn(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.endsWith("/getMe")) {
        return jsonResponse({ ok: true, result: { id: 9002, username: "wanex_cmd_bot", first_name: "CmdBot" } });
      }
      if (url.endsWith("/setMyCommands") || url.endsWith("/sendChatAction")) {
        return jsonResponse({ ok: true, result: true });
      }
      if (url.endsWith("/getUpdates")) {
        if (pendingUpdates.length > 0) {
          return jsonResponse({ ok: true, result: pendingUpdates.splice(0, pendingUpdates.length) });
        }
        await new Promise((r) => setTimeout(r, 20));
        return jsonResponse({ ok: true, result: [] });
      }
      if (url.endsWith("/getFile")) {
        return jsonResponse({ ok: true, result: { file_path: "voice/v.ogg" } });
      }
      if (url.includes("/file/bot")) {
        return new Response(OGG_BYTES, { status: 200, headers: { "content-type": "audio/ogg" } });
      }
      if (url.endsWith("/sendMessage")) {
        const body = JSON.parse(String(init?.body ?? "{}")) as { text: string };
        sentTexts.push(body.text);
        return jsonResponse({ ok: true, result: { message_id: sentTexts.length } });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const manager = createLocalChannelManager({
      shell,
      storage,
      credentialStore,
      secretResolver,
      audioTranscription,
      createCredentialRef: (id, rev) => `test-keychain://${id}/${rev}`,
      fetchImpl,
      initialRetryMs: 20,
    });

    try {
      const ch = await manager.connectTelegram({ botToken: "9002:AAH_demo_secret_token_02" });
      const code = ch.ownerPairing!.pairCode;
      pendingUpdates.push({
        update_id: 1,
        message: {
          message_id: 1,
          chat: { id: 500, type: "private" },
          from: { id: 500, is_bot: false, username: "alice" },
          text: code,
        },
      });
      await waitForCondition(() => sentTexts.some((t) => t.includes("绑定成功")));

      // Start a long-running turn that stays in "running" state until cancelled
      pendingUpdates.push({
        update_id: 2,
        message: {
          message_id: 2,
          chat: { id: 500, type: "private" },
          from: { id: 500, is_bot: false, username: "alice" },
          text: "LONG_RUNNING_TASK",
        },
      });
      await waitForCondition(() => submitted.length === 1);

      // /status while running works out-of-band immediately
      pendingUpdates.push({
        update_id: 3,
        message: {
          message_id: 3,
          chat: { id: 500, type: "private" },
          from: { id: 500, is_bot: false, username: "alice" },
          text: "/status",
        },
      });
      await waitForCondition(() => sentTexts.some((t) => t.includes("正在回复中") && t.includes("gpt-5")));

      // /stop cancels the active turn out-of-band without deadlocking behind #peerQueues
      pendingUpdates.push({
        update_id: 4,
        message: {
          message_id: 4,
          chat: { id: 500, type: "private" },
          from: { id: 500, is_bot: false, username: "alice" },
          text: "/stop",
        },
      });
      await waitForCondition(() => cancelledCalls.length === 1 && sentTexts.some((t) => t.includes("已请求停止")));

      // /help and /assistant list + switch + /new persistence
      pendingUpdates.push(
        {
          update_id: 5,
          message: {
            message_id: 5,
            chat: { id: 500, type: "private" },
            from: { id: 500, is_bot: false, username: "alice" },
            text: "/help",
          },
        },
        {
          update_id: 6,
          message: {
            message_id: 6,
            chat: { id: 500, type: "private" },
            from: { id: 500, is_bot: false, username: "alice" },
            text: "/assistant",
          },
        },
      );
      await waitForCondition(
        () =>
          sentTexts.some((t) => t.includes("/stop")) &&
          sentTexts.some((t) => t.includes("1. 代码助手")),
      );

      pendingUpdates.push({
        update_id: 7,
        message: {
          message_id: 7,
          chat: { id: 500, type: "private" },
          from: { id: 500, is_bot: false, username: "alice" },
          text: "/assistant 1",
        },
      });
      await waitForCondition(() => sentTexts.some((t) => t.includes("已切换助手为「代码助手」")));

      // Send a prompt -> uses asst-coder, then /new -> still keeps asst-coder!
      pendingUpdates.push({
        update_id: 8,
        message: {
          message_id: 8,
          chat: { id: 500, type: "private" },
          from: { id: 500, is_bot: false, username: "alice" },
          text: "写个排序",
        },
      });
      await waitForCondition(() => submitted.length === 2);
      expect(submitted[1]?.assistantId).toBe("asst-coder");

      pendingUpdates.push({
        update_id: 9,
        message: {
          message_id: 9,
          chat: { id: 500, type: "private" },
          from: { id: 500, is_bot: false, username: "alice" },
          text: "/new 换个话题",
        },
      });
      await waitForCondition(() => submitted.length === 3);
      expect(submitted[2]?.sessionId).toBeUndefined();
      expect(submitted[2]?.assistantId).toBe("asst-coder");

      // Unconfigured voice note yields friendly setup guidance
      pendingUpdates.push({
        update_id: 10,
        message: {
          message_id: 10,
          chat: { id: 500, type: "private" },
          from: { id: 500, is_bot: false, username: "alice" },
          voice: { file_id: "v_unconfigured", mime_type: "audio/ogg" },
        },
      });
      await waitForCondition(() =>
        sentTexts.some((t) => t.includes("设置 → 模型 → 语音输入")),
      );
    } finally {
      await manager.close();
    }
  });

  it("handles Feishu, WeCom (AES-256-CBC + stream image), DingTalk (downloadCode + audio recognition), QQ, and WeChat (AES-128-ECB + CDN upload) media flows", async () => {
    // 1. Crypto & MIME & bounded-limit direct checks
    const wxKey = randomBytes(16);
    const wxEnc = encryptWechatAesEcb(PNG_BYTES, wxKey);
    expect(decryptWechatAesEcb(wxEnc, Buffer.from(wxKey.toString("hex"), "ascii").toString("base64"))).toEqual(
      Buffer.from(PNG_BYTES),
    );
    const wecomKey = randomBytes(32);
    const wecomCipher = createCipheriv("aes-256-cbc", wecomKey, wecomKey.subarray(0, 16));
    const wecomEnc = Buffer.concat([wecomCipher.update(PNG_BYTES), wecomCipher.final()]);
    expect(decryptWecomAesCbc(wecomEnc, wecomKey.toString("base64").replace(/=+$/, ""))).toEqual(
      Buffer.from(PNG_BYTES),
    );
    expect(inferMediaType({ content: PNG_BYTES })).toBe("image/png");
    expect(inferMediaType({ content: PDF_BYTES })).toBe("application/pdf");

    // Bounded download rejects oversized payload
    await expect(
      downloadBoundedBytes({
        url: "https://cdn.example.com/huge.bin",
        maxBytes: 10,
        fetchImpl: vi.fn(async () => new Response(new Uint8Array(32), { status: 200 })),
      }),
    ).rejects.toBeInstanceOf(ChannelMediaLimitError);

    // 2. Multi-platform end-to-end (Feishu + WeCom + DingTalk + QQ + WeChat)
    const { storage } = createMockStorage();
    const { credentialStore, secretResolver } = createMockSecrets();
    const { shell, submitted } = createMultimodalMockShell({
      produceOutboundParts: (ingest) => {
        const outImg = ingest(PNG_BYTES, "image/png", "image", "diagram.png");
        return [
          {
            key: "out-diagram",
            type: "resource",
            resourceId: outImg.id,
            sha256: outImg.sha256,
            sizeBytes: outImg.sizeBytes,
            kind: "image",
            mediaType: "image/png",
            origin: "model_output",
            label: "diagram.png",
          },
        ];
      },
    });
    const ws = createFakeWebSocketPair();

    const feishuSent: Array<{ readonly msg_type: string }> = [];
    const dingtalkBatchSent: Array<{ readonly msgKey: string }> = [];
    const qqReplies: string[] = [];
    const wechatSentTypes: number[] = [];
    let wechatPolled = false;

    const fetchImpl: typeof globalThis.fetch = vi.fn(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      // Feishu
      if (url.includes("/open-apis/auth/v3/tenant_access_token/internal")) {
        return jsonResponse({ code: 0, tenant_access_token: "fs_tok", expire: 7200 });
      }
      if (url.includes("/callback/ws/endpoint")) {
        return jsonResponse({ code: 0, data: { URL: "wss://feishu.test/ws?service_id=1" } });
      }
      if (url.includes("/open-apis/im/v1/messages/om_img_1/resources/img_key_1")) {
        return new Response(PNG_BYTES, { status: 200 });
      }
      if (url.includes("/open-apis/im/v1/images")) {
        return jsonResponse({ code: 0, data: { image_key: "img_out_1" } });
      }
      if (url.includes("/open-apis/im/v1/messages?")) {
        const body = JSON.parse(String(init?.body ?? "{}")) as { msg_type: string };
        feishuSent.push({ msg_type: body.msg_type });
        return jsonResponse({ code: 0, data: {} });
      }
      // WeCom encrypted media download
      if (url === "https://wecom.cdn.test/img1") {
        return new Response(wecomEnc, { status: 200 });
      }
      // DingTalk
      if (url.includes("/v1.0/gateway/connections/open")) {
        return jsonResponse({ endpoint: "wss://dingtalk.test/ws", ticket: "tk1" });
      }
      if (url.includes("/v1.0/oauth2/accessToken")) {
        return jsonResponse({ accessToken: "dt_tok", expireIn: 7200 });
      }
      if (url.includes("/v1.0/robot/messageFiles/download")) {
        return jsonResponse({ downloadUrl: "https://dt.cdn.test/pic1" });
      }
      if (url === "https://dt.cdn.test/pic1") {
        return new Response(PNG_BYTES, { status: 200 });
      }
      if (url.includes("/media/upload")) {
        return jsonResponse({ errcode: 0, media_id: "@lADP_media_1" });
      }
      if (url.includes("/v1.0/robot/oToMessages/batchSend")) {
        const body = JSON.parse(String(init?.body ?? "{}")) as { msgKey: string };
        dingtalkBatchSent.push({ msgKey: body.msgKey });
        return jsonResponse({ processQueryKey: "ok" });
      }
      if (url === "https://dt.webhook.test/reply") {
        return jsonResponse({ errcode: 0 });
      }
      // QQ
      if (url.includes("getAppAccessToken")) {
        return jsonResponse({ access_token: "qq_tok", expires_in: "7200" });
      }
      if (url.endsWith("/gateway")) {
        return jsonResponse({ url: "wss://qq.test/ws" });
      }
      if (url === "https://qq.cdn.test/att1.png") {
        return new Response(PNG_BYTES, { status: 200 });
      }
      if (url.includes("/v2/users/") && url.endsWith("/messages")) {
        const body = JSON.parse(String(init?.body ?? "{}")) as { content: string };
        qqReplies.push(body.content);
        return jsonResponse({ id: "qq_sent" });
      }
      // WeChat iLink
      if (url.includes("/ilink/bot/get_bot_qrcode")) {
        return jsonResponse({ qrcode: "qr_mm", qrcode_img_content: "https://wx.qr/mm" });
      }
      if (url.includes("/ilink/bot/get_qrcode_status")) {
        return jsonResponse({
          status: "confirmed",
          bot_token: "wx_mm_tok",
          ilink_bot_id: "bot_mm@im.bot",
          ilink_user_id: "owner_wx@im.wechat",
        });
      }
      if (url.includes("/ilink/bot/getupdates")) {
        if (!wechatPolled) {
          wechatPolled = true;
          return jsonResponse({
            ret: 0,
            get_updates_buf: "buf2",
            msgs: [
              {
                message_id: "wx_img_1",
                message_type: 1,
                from_user_id: "owner_wx@im.wechat",
                context_token: "ctx_wx_1",
                item_list: [
                  {
                    type: 2,
                    image_item: {
                      aeskey: wxKey.toString("hex"),
                      media: { encrypt_query_param: "enc_q_1" },
                    },
                  },
                ],
              },
            ],
          });
        }
        await new Promise((r) => setTimeout(r, 25));
        return jsonResponse({ ret: 0, get_updates_buf: "buf2", msgs: [] });
      }
      if (url.includes("/c2c/download?encrypted_query_param=enc_q_1")) {
        return new Response(wxEnc, { status: 200 });
      }
      if (url.includes("/ilink/bot/getuploadurl")) {
        return jsonResponse({ upload_param: "up_param_1" });
      }
      if (url.includes("/c2c/upload?encrypted_query_param=up_param_1")) {
        return new Response(null, { status: 200, headers: { "x-encrypted-param": "dl_param_out_1" } });
      }
      if (url.includes("/ilink/bot/sendmessage")) {
        const body = JSON.parse(String(init?.body ?? "{}")) as {
          msg: { item_list: Array<{ type: number }> };
        };
        wechatSentTypes.push(body.msg.item_list[0]!.type);
        return jsonResponse({ ret: 0 });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const manager = createLocalChannelManager({
      shell,
      storage,
      credentialStore,
      secretResolver,
      createCredentialRef: (id, rev) => `test-keychain://${id}/${rev}`,
      fetchImpl,
      webSocketFactory: ws.factory,
      wechatCdnBaseUrl: "https://cdn.wx.test/c2c",
      dingtalkOapiBaseUrl: "https://oapi.dt.test",
      initialRetryMs: 20,
    });

    try {
      // Feishu connect + pair + inbound image -> outbound text + image
      const fsCh = await manager.connectChannel({
        platform: "feishu",
        appId: "cli_1",
        appSecret: "sec_1",
      });
      await waitForCondition(() => ws.created.some((s) => s.url.includes("feishu.test")));
      const fsSock = ws.created.find((s) => s.url.includes("feishu.test"))!;
      fsSock.emitOpen();
      const sendFsEvent = (eventId: string, msgId: string, msgType: string, content: unknown) => {
        fsSock.emitMessage(
          encodePbbp2Frame({
            seqId: BigInt(eventId.length),
            logId: 1n,
            service: 1,
            method: FRAME_TYPE_DATA,
            headers: [{ key: "type", value: "event" }, { key: "message_id", value: msgId }],
            payload: new TextEncoder().encode(
              JSON.stringify({
                header: { event_id: eventId, event_type: "im.message.receive_v1" },
                event: {
                  sender: { sender_type: "user", sender_id: { open_id: "ou_fs_owner" } },
                  message: {
                    message_id: msgId,
                    chat_id: "oc_fs_1",
                    chat_type: "p2p",
                    message_type: msgType,
                    content: JSON.stringify(content),
                  },
                },
              }),
            ),
          }),
        );
      };
      sendFsEvent("ev1", "om_pair", "text", { text: fsCh.ownerPairing!.pairCode });
      await waitForCondition(() => feishuSent.length >= 1);
      sendFsEvent("ev2", "om_img_1", "image", { image_key: "img_key_1" });
      await waitForCondition(() => feishuSent.some((m) => m.msg_type === "image"));

      // WeCom connect + pair + AES-256-CBC image -> outbound inline msg_item image
      const wecomPromise = manager.connectChannel({
        platform: "wecom",
        botId: "aib_mm",
        secret: "sec_mm",
      });
      await waitForCondition(() => ws.created.some((s) => s.url.includes("openws.work.weixin.qq.com")));
      const verifySock = ws.created[ws.created.length - 1]!;
      verifySock.emitOpen();
      const subFrame = JSON.parse(String(verifySock.sent[0])) as { headers: { req_id: string } };
      verifySock.emitMessage(JSON.stringify({ cmd: "aibot_subscribe", headers: { req_id: subFrame.headers.req_id }, errcode: 0 }));
      const wcCh = await wecomPromise;
      await waitForCondition(() => ws.created.filter((s) => s.url.includes("openws.work.weixin.qq.com")).length >= 2);
      const wcSock = ws.created[ws.created.length - 1]!;
      wcSock.emitOpen();
      const liveSub = JSON.parse(String(wcSock.sent[0])) as { headers: { req_id: string } };
      wcSock.emitMessage(JSON.stringify({ cmd: "aibot_subscribe", headers: { req_id: liveSub.headers.req_id }, errcode: 0 }));
      wcSock.emitMessage(
        JSON.stringify({
          cmd: "aibot_msg_callback",
          headers: { req_id: "req_pair" },
          body: { msgid: "m_pair", chattype: "single", from: { userid: "wc_owner" }, msgtype: "text", text: { content: wcCh.ownerPairing!.pairCode } },
        }),
      );
      await waitForCondition(() => wcSock.sent.length >= 2);
      wcSock.emitMessage(
        JSON.stringify({
          cmd: "aibot_msg_callback",
          headers: { req_id: "req_img" },
          body: {
            msgid: "m_img",
            chattype: "single",
            from: { userid: "wc_owner" },
            msgtype: "image",
            image: { url: "https://wecom.cdn.test/img1", aeskey: wecomKey.toString("base64").replace(/=+$/, "") },
          },
        }),
      );
      await waitForCondition(() =>
        wcSock.sent.some((raw) => {
          const parsed = JSON.parse(String(raw)) as { body?: { stream?: { msg_item?: unknown[] } } };
          return (parsed.body?.stream?.msg_item?.length ?? 0) > 0;
        }),
      );

      // DingTalk connect + pair + audio recognition + picture downloadCode -> outbound sampleImageMsg
      const dtCh = await manager.connectChannel({
        platform: "dingtalk",
        clientId: "dt_id",
        clientSecret: "dt_sec",
      });
      await waitForCondition(() => ws.created.some((s) => s.url.includes("dingtalk.test")));
      const dtSock = ws.created.find((s) => s.url.includes("dingtalk.test"))!;
      dtSock.emitOpen();
      const sendDt = (msgId: string, body: Record<string, unknown>) => {
        dtSock.emitMessage(
          JSON.stringify({
            type: "CALLBACK",
            headers: { messageId: msgId, topic: DINGTALK_BOT_CALLBACK_TOPIC },
            data: JSON.stringify({
              msgId,
              conversationId: "cid_dt_1",
              conversationType: "1",
              senderStaffId: "dt_owner",
              senderNick: "Alice",
              robotCode: "dt_bot_1",
              sessionWebhook: "https://dt.webhook.test/reply",
              ...body,
            }),
          }),
        );
      };
      sendDt("dt_p", { msgtype: "text", text: { content: dtCh.ownerPairing!.pairCode } });
      await new Promise((r) => setTimeout(r, 40));
      sendDt("dt_aud", { msgtype: "audio", content: { recognition: "钉钉语音识别内容" } });
      await waitForCondition(() => submitted.some((s) => s.text === "钉钉语音识别内容"));
      sendDt("dt_pic", { msgtype: "picture", content: { downloadCode: "dl_code_1" } });
      await waitForCondition(() => dingtalkBatchSent.some((b) => b.msgKey === "sampleImageMsg"));

      // QQ connect + pair + attachment -> outbound text notice for generated diagram.png
      const qqCh = await manager.connectChannel({
        platform: "qq",
        appId: "qq_app",
        clientSecret: "qq_sec",
      });
      await waitForCondition(() => ws.created.some((s) => s.url.includes("qq.test")));
      const qqSock = ws.created.find((s) => s.url.includes("qq.test"))!;
      qqSock.emitOpen();
      qqSock.emitMessage(JSON.stringify({ op: 10, d: { heartbeat_interval: 60000 } }));
      await waitForCondition(() => qqSock.sent.length >= 1);
      const ident = JSON.parse(String(qqSock.sent[0])) as { d: { intents: number } };
      expect(ident.d.intents).toBe(QQ_INTENT_GROUP_AND_C2C_EVENT);
      qqSock.emitMessage(JSON.stringify({ op: 0, t: "READY", d: { user: { username: "WanexQQ" } } }));
      qqSock.emitMessage(
        JSON.stringify({
          op: 0,
          t: "C2C_MESSAGE_CREATE",
          d: { id: "qq_pair", content: qqCh.ownerPairing!.pairCode, author: { user_openid: "qq_owner" } },
        }),
      );
      await waitForCondition(() => qqReplies.some((r) => r.includes("绑定成功")));
      qqSock.emitMessage(
        JSON.stringify({
          op: 0,
          t: "C2C_MESSAGE_CREATE",
          d: {
            id: "qq_att_1",
            content: "",
            author: { user_openid: "qq_owner" },
            attachments: [{ url: "https://qq.cdn.test/att1.png", content_type: "image/png", filename: "att1.png" }],
          },
        }),
      );
      await waitForCondition(() => qqReplies.some((r) => r.includes("diagram.png")));

      // WeChat QR confirm -> inbound AES-128-ECB image -> outbound text + CDN uploaded image (type 2)
      const qr = await manager.startQrOnboarding({ platform: "wechat" });
      await manager.pollQrOnboarding({ onboardingId: qr.onboardingId });
      await waitForCondition(() => wechatSentTypes.includes(1) && wechatSentTypes.includes(2));
    } finally {
      await manager.close();
    }
  });

  it("falls back to bounded UTF-8 text inlining when active model rejects document attachments", async () => {
    const { storage } = createMockStorage();
    const { credentialStore, secretResolver } = createMockSecrets();
    const { shell, submitted } = createMultimodalMockShell({ rejectDocumentAttachment: true });
    const pendingUpdates: Array<Record<string, unknown>> = [];
    const sentTexts: string[] = [];

    const fetchImpl: typeof globalThis.fetch = vi.fn(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.endsWith("/getMe")) {
        return jsonResponse({ ok: true, result: { id: 9003, username: "wanex_doc_bot", first_name: "DocBot" } });
      }
      if (url.endsWith("/setMyCommands") || url.endsWith("/sendChatAction")) {
        return jsonResponse({ ok: true, result: true });
      }
      if (url.endsWith("/getUpdates")) {
        if (pendingUpdates.length > 0) {
          return jsonResponse({ ok: true, result: pendingUpdates.splice(0, pendingUpdates.length) });
        }
        await new Promise((r) => setTimeout(r, 20));
        return jsonResponse({ ok: true, result: [] });
      }
      if (url.endsWith("/getFile")) {
        return jsonResponse({ ok: true, result: { file_path: "docs/notes.md" } });
      }
      if (url.includes("/file/bot")) {
        return new Response("# Q4 Plan\nShip multimodal channels.", {
          status: 200,
          headers: { "content-type": "text/markdown" },
        });
      }
      if (url.endsWith("/sendMessage")) {
        const body = JSON.parse(String(init?.body ?? "{}")) as { text: string };
        sentTexts.push(body.text);
        return jsonResponse({ ok: true, result: { message_id: sentTexts.length } });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const manager = createLocalChannelManager({
      shell,
      storage,
      credentialStore,
      secretResolver,
      createCredentialRef: (id, rev) => `test-keychain://${id}/${rev}`,
      fetchImpl,
      initialRetryMs: 20,
    });

    try {
      const ch = await manager.connectTelegram({ botToken: "9003:AAH_demo_secret_token_03" });
      pendingUpdates.push({
        update_id: 1,
        message: {
          message_id: 1,
          chat: { id: 600, type: "private" },
          from: { id: 600, is_bot: false, username: "bob" },
          text: ch.ownerPairing!.pairCode,
        },
      });
      await waitForCondition(() => sentTexts.some((t) => t.includes("绑定成功")));

      pendingUpdates.push({
        update_id: 2,
        message: {
          message_id: 2,
          chat: { id: 600, type: "private" },
          from: { id: 600, is_bot: false, username: "bob" },
          caption: "总结这份文档",
          document: { file_id: "doc_1", file_name: "notes.md", mime_type: "text/markdown" },
        },
      });
      await waitForCondition(() => sentTexts.some((t) => t.includes("Reply:总结这份文档")));
      // First attempt used attachmentResourceIds, rejected -> second attempt inlined markdown cleanly!
      expect(submitted).toHaveLength(2);
      expect(submitted[0]?.attachmentResourceIds).toHaveLength(1);
      expect(submitted[1]?.attachmentResourceIds).toBeUndefined();
      expect(submitted[1]?.text).toContain("Ship multimodal channels.");
    } finally {
      await manager.close();
    }
  });
});
