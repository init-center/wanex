import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type {
  ConversationEvent,
  ConversationEventListener,
  ConversationOperationReadModel,
  Shell,
} from "@wanex/assistant";
import type { JsonValue } from "@wanex/protocol";
import type { SecretResolverPort, SecretStorePort } from "@wanex/runtime/secrets";
import { describe, expect, it, vi } from "vite-plus/test";
import {
  channelCursorConfigKey,
  channelRoutesConfigKey,
} from "../src/channels/store.js";
import {
  CHANNELS_CURSORS_KEY,
  CHANNELS_RECORDS_KEY,
  CHANNELS_ROUTES_KEY,
  CHANNELS_SCHEDULE_PUSHES_KEY,
  DINGTALK_BOT_CALLBACK_TOPIC,
  FRAME_TYPE_CONTROL,
  FRAME_TYPE_DATA,
  FeishuFragmentAssembler,
  QQ_INTENT_GROUP_AND_C2C_EVENT,
  createLocalChannelManager,
  decodePbbp2Frame,
  encodePbbp2Frame,
  getPbbp2Header,
  type ChannelWebSocket,
} from "../src/channels/index.js";
import { encodeLocalScheduleOccurrenceRecord } from "../src/schedule/codec.js";
import {
  deriveLocalScheduleExecutionIdentity,
  localScheduleOccurrenceKey,
} from "../src/schedule/identity.js";
import { createWebNodeRequestHandler } from "../src/web-host/index.js";
import { createLocalMobileAccessPort } from "../src/web-host/mobile-access.js";
import { LocalChannelStore } from "../src/channels/store.js";

function createMockConfigStorage() {
  const entries = new Map<string, { value: JsonValue; revision: number }>();
  const turns = new Map<
    string,
    {
      readonly turnId: string;
      readonly state: "completed" | "failed" | "cancelled" | "interrupted" | "recovery_required";
      readonly error?: JsonValue;
    }
  >();
  const messagesBySession = new Map<
    string,
    Array<{
      readonly role: "user" | "assistant";
      readonly turnId: string;
      readonly outputPhase?: "commentary" | "final_answer";
      readonly content: readonly { readonly type: "text"; readonly text: string }[];
    }>
  >();
  return {
    entries,
    turns,
    messagesBySession,
    storage: {
      getConfigEntry: vi.fn(async (key: string) => {
        const found = entries.get(key);
        return found === undefined
          ? null
          : { key, value: found.value, revision: found.revision, updatedAt: 1 };
      }),
      listConfigEntries: vi.fn(async (request?: { readonly prefix?: string; readonly limit?: number }) => {
        const prefix = request?.prefix ?? "";
        const limit = request?.limit ?? 100;
        const out: Array<{ key: string; value: JsonValue; revision: number; updatedAt: number }> = [];
        for (const [key, val] of entries) {
          if (key.startsWith(prefix)) {
            out.push({ key, value: val.value, revision: val.revision, updatedAt: 1 });
            if (out.length >= limit) break;
          }
        }
        return out;
      }),
      getSessionTurn: vi.fn(async (turnId: string) => {
        const found = turns.get(turnId);
        return found === undefined ? null : (found as never);
      }),
      listSessionMessages: vi.fn(
        async (request: { readonly sessionId: string; readonly turnIds?: readonly string[] }) => {
          const rows = messagesBySession.get(request.sessionId) ?? [];
          const filtered =
            request.turnIds === undefined
              ? rows
              : rows.filter((row) => request.turnIds!.includes(row.turnId));
          return filtered as never;
        },
      ),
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
    let disposed = false;
    return {
      ref,
      provider: "test-keychain",
      get disposed() {
        return disposed;
      },
      reveal: () => value,
      dispose: () => {
        disposed = true;
      },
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
  const secretResolver: SecretResolverPort = { resolve };
  return { secrets, credentialStore, secretResolver };
}

function createMockShell(options?: {
  readonly requireApprovalOnText?: string;
}) {
  const listeners = new Set<ConversationEventListener>();
  const operations = new Map<string, ConversationOperationReadModel>();
  const submitted: Array<{ readonly text: string; readonly sessionId?: string; readonly assistantId?: string | null }> = [];
  const resolvedApprovals: Array<{ readonly approvalId: string; readonly decision: string }> = [];
  let seq = 0;
  let sessionSeq = 0;

  const emit = (event: ConversationEvent) => {
    for (const listener of listeners) listener(event);
  };

  const makeOp = (params: {
    sessionId: string;
    operationId: string;
    state: ConversationOperationReadModel["state"];
    terminal: boolean;
    replyText?: string;
    approval?: { id: string; revision: number; toolName: string; summary: string };
  }): ConversationOperationReadModel => ({
    kind: "assistant.conversation-operation",
    operationId: params.operationId,
    sessionId: params.sessionId,
    state: params.state,
    createdAt: 1,
    updatedAt: 2,
    transcript: {
      rows: params.replyText
        ? [
            {
              key: `row-${params.operationId}`,
              kind: "message",
              role: "assistant",
              status: "completed",
              parts: [{ key: "p1", type: "text", text: params.replyText }],
              capabilityRequests: [],
              createdAt: 1,
              updatedAt: 2,
            },
          ]
        : [],
      totalRows: params.replyText ? 1 : 0,
      truncated: false,
    },
    capabilities: {
      steerable: false,
      terminal: params.terminal,
    } as ConversationOperationReadModel["capabilities"],
    ...(params.approval
      ? {
          approvals: {
            items: [
              {
                approvalId: params.approval.id,
                approvalRevision: params.approval.revision,
                tool: {
                  name: params.approval.toolName,
                  title: "Run Shell Command",
                  risk: "mutating",
                  idempotent: false,
                },
                presentation: {
                  summary: params.approval.summary,
                  summaryTruncated: false,
                  details: [],
                  detailsTruncated: false,
                },
                attemptCount: 1,
                createdAt: 1,
                updatedAt: 2,
                availableDecisions: ["approve_once", "deny"],
              },
            ],
            truncated: false,
          },
        }
      : {}),
  });

  const shell: Pick<
    Shell,
    | "events"
    | "submitConversationOperation"
    | "readTrackedConversationOperation"
    | "resolveTrackedConversationApproval"
  > = {
    events: {
      subscribeConversationEvents(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
    submitConversationOperation: vi.fn<Shell["submitConversationOperation"]>(async (req) => {
      submitted.push({
        text: req.text,
        ...(req.sessionId === undefined ? {} : { sessionId: req.sessionId }),
        ...(req.assistantId === undefined ? {} : { assistantId: req.assistantId }),
      });
      const sessionId = req.sessionId ?? `sess-${++sessionSeq}`;
      const operationId = `op-${++seq}`;
      const needsApproval =
        options?.requireApprovalOnText !== undefined &&
        req.text.includes(options.requireApprovalOnText);

      const initial = needsApproval
        ? makeOp({
            sessionId,
            operationId,
            state: "waiting",
            terminal: false,
            approval: {
              id: `apr-${seq}`,
              revision: 1,
              toolName: "shell.exec",
              summary: "Run ls -la in workspace",
            },
          })
        : makeOp({
            sessionId,
            operationId,
            state: "succeeded",
            terminal: true,
            replyText: `Reply(${sessionId}): ${req.text}`,
          });
      operations.set(operationId, initial);
      return {
        kind: "assistant.conversation-operation.found",
        operation: initial,
      };
    }),
    readTrackedConversationOperation: vi.fn<Shell["readTrackedConversationOperation"]>(async (req) => {
      const op = req?.sessionId
        ? [...operations.values()].reverse().find((item) => item.sessionId === req.sessionId)
        : undefined;
      if (!op) {
        return {
          kind: "assistant.conversation-operation.missing",
          sessionId: req?.sessionId ?? "missing",
          operationId: "missing",
          message: "missing",
        };
      }
      return { kind: "assistant.conversation-operation.found", operation: op };
    }),
    resolveTrackedConversationApproval: vi.fn<Shell["resolveTrackedConversationApproval"]>(async (req) => {
      resolvedApprovals.push({ approvalId: req.approvalId, decision: req.decision });
      for (const [opId, op] of operations) {
        if (op.approvals?.items.some((i) => i.approvalId === req.approvalId)) {
          const settled = makeOp({
            sessionId: op.sessionId,
            operationId: opId,
            state: "succeeded",
            terminal: true,
            replyText:
              req.decision === "approve_once"
                ? "Command executed after owner approval."
                : "Command cancelled by owner.",
          });
          operations.set(opId, settled);
          emit({
            kind: "assistant.conversation.operation-invalidated",
            sequence: ++seq,
            at: Date.now(),
            operationId: opId,
            sessionId: op.sessionId,
            cause: "execution_settled",
          });
          return {
            kind: "assistant.conversation-approval.resolved",
            decision: req.decision,
            action: "turn_requeued",
            operation: { kind: "assistant.conversation-operation.found", operation: settled },
          };
        }
      }
      return {
        kind: "assistant.conversation-operation.rejected",
        reason: "approval_not_found",
        message: "not found",
      };
    }),
  };

  return { shell, submitted, resolvedApprovals };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

async function waitFor(predicate: () => boolean | Promise<boolean>, timeoutMs = 3_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
  throw new Error("Timed out waiting for condition");
}

describe("Phase 2071-A: WeChat iLink native QR & message bridge", () => {
  it("completes native QR scan, stores bot_token only in keychain, enforces owner_only, echoes context_token, and handles -14 expiry", async () => {
    const { entries, storage } = createMockConfigStorage();
    const { secrets, credentialStore, secretResolver } = createMockSecrets();
    const { shell, submitted } = createMockShell();

    let qrPollCount = 0;
    let updatesCall = 0;
    const sentWechatMessages: Array<{
      headers: Record<string, string>;
      body: Record<string, unknown>;
    }> = [];

    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("/ilink/bot/get_bot_qrcode")) {
        expect(url).toContain("bot_type=3");
        return jsonResponse({
          qrcode: "qr-token-1",
          qrcode_img_content: "https://weixin.qq.com/x/qr-login-demo",
        });
      }
      if (url.includes("/ilink/bot/get_qrcode_status")) {
        qrPollCount += 1;
        if (qrPollCount === 1) return jsonResponse({ status: "wait" });
        if (qrPollCount === 2) return jsonResponse({ status: "scaned" });
        return jsonResponse({
          status: "confirmed",
          bot_token: "wx-secret-token-xyz",
          ilink_bot_id: "bot-001@im.bot",
          ilink_user_id: "owner-wx@im.wechat",
          baseurl: "https://ilinkai.weixin.qq.com",
        });
      }
      if (url.includes("/ilink/bot/getupdates")) {
        updatesCall += 1;
        if (updatesCall === 1) {
          return jsonResponse({
            ret: 0,
            get_updates_buf: "cursor-1",
            msgs: [
              // Stranger should be blocked by default owner_only policy
              {
                message_id: "m-stranger",
                from_user_id: "stranger@im.wechat",
                message_type: 1,
                context_token: "ctx-stranger",
                item_list: [{ type: 1, text_item: { text: "hack me" } }],
              },
              // Bound owner message should be admitted
              {
                message_id: "m-owner-1",
                from_user_id: "owner-wx@im.wechat",
                message_type: 1,
                context_token: "ctx-owner-1",
                item_list: [{ type: 1, text_item: { text: "你好 Wanex" } }],
              },
            ],
          });
        }
        if (updatesCall === 2) {
          // Wait until reply is sent before expiring session
          await new Promise((resolve) => setTimeout(resolve, 120));
          return jsonResponse({ errcode: -14, errmsg: "session timeout" });
        }
        return jsonResponse({ ret: 0, get_updates_buf: "cursor-1", msgs: [] });
      }
      if (url.includes("/ilink/bot/sendmessage")) {
        const hdrs = Object.fromEntries(new Headers(init?.headers).entries());
        const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        sentWechatMessages.push({ headers: hdrs, body });
        return jsonResponse({ ret: 0 });
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    }) as unknown as typeof globalThis.fetch;

    const manager = createLocalChannelManager({
      shell,
      storage,
      credentialStore,
      secretResolver,
      createCredentialRef: (channelId, rev) => `test-keychain://wanex/channel-${channelId}/${rev}`,
      fetchImpl: fetchMock,
      initialRetryMs: 20,
    });

    try {
      const started = await manager.startQrOnboarding({ platform: "wechat" });
      expect(started.qrText).toBe("https://weixin.qq.com/x/qr-login-demo");
      expect(started.status).toBe("wait");

      expect((await manager.pollQrOnboarding({ onboardingId: started.onboardingId })).status).toBe("wait");
      expect((await manager.pollQrOnboarding({ onboardingId: started.onboardingId })).status).toBe("scanned");
      const confirmed = await manager.pollQrOnboarding({ onboardingId: started.onboardingId });
      expect(confirmed.status).toBe("confirmed");
      expect(confirmed.channel?.platform).toBe("wechat");
      expect(confirmed.channel?.ownerBound).toBe(true);

      // Secret is in keychain ONLY — never in SQLite or read model!
      expect([...secrets.values()]).toEqual(["wx-secret-token-xyz"]);
      expect(JSON.stringify(entries.get(CHANNELS_RECORDS_KEY)?.value)).not.toContain("wx-secret-token-xyz");
      expect(JSON.stringify(confirmed.channel)).not.toContain("wx-secret-token-xyz");

      // Wait for inbound owner turn + WeChat reply
      await waitFor(() => sentWechatMessages.length >= 1);
      expect(submitted).toHaveLength(1);
      expect(submitted[0]?.text).toBe("你好 Wanex");

      const firstReply = sentWechatMessages[0]!;
      expect(firstReply.headers.authorization).toBe("Bearer wx-secret-token-xyz");
      expect(firstReply.headers.authorizationtype).toBe("ilink_bot_token");
      expect(firstReply.headers["x-wechat-uin"]).toBeTruthy();
      const msgPayload = firstReply.body.msg as Record<string, unknown>;
      expect(msgPayload.to_user_id).toBe("owner-wx@im.wechat");
      expect(msgPayload.context_token).toBe("ctx-owner-1");
      expect(msgPayload.message_type).toBe(2);
      expect(msgPayload.message_state).toBe(2);
      expect(JSON.stringify(msgPayload.item_list)).toContain("Reply(sess-1): 你好 Wanex");

      // Cursor & route persisted in SQLite under per-channel v2 keys
      const channelId = confirmed.channel!.channelId;
      expect(JSON.stringify(entries.get(channelCursorConfigKey(channelId))?.value)).toContain("cursor-1");
      expect(JSON.stringify(entries.get(channelRoutesConfigKey(channelId))?.value)).toContain("sess-1");

      // Wait for errcode -14 session expiry transition
      await waitFor(async () => {
        const list = await manager.listChannels();
        return list[0]?.state === "error";
      });
      const afterExpiry = (await manager.listChannels())[0]!;
      expect(afterExpiry.state).toBe("error");
      expect(afterExpiry.errorCode).toBe("session_expired");
    } finally {
      await manager.close();
    }
  });
});

describe("Phase 2071-A: Telegram guided token + QR owner pairing + inline approval", () => {
  it("locks owner via /start pairToken, blocks strangers, routes replies & /new, and resolves inline tool approval", async () => {
    const { entries, storage } = createMockConfigStorage();
    const { secrets, credentialStore, secretResolver } = createMockSecrets();
    const { shell, submitted, resolvedApprovals } = createMockShell({
      requireApprovalOnText: "run command",
    });

    const sentTelegram: Array<{ method: string; body: Record<string, unknown> }> = [];
    const updateQueue: Array<Record<string, unknown>> = [];
    let pollResolvedCount = 0;

    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith("/getMe")) {
        return jsonResponse({
          ok: true,
          result: { id: 9001, is_bot: true, first_name: "Wanex Bot", username: "wanex_demo_bot" },
        });
      }
      if (url.endsWith("/getUpdates")) {
        if (updateQueue.length > 0) {
          const batch = updateQueue.splice(0, updateQueue.length);
          pollResolvedCount += 1;
          return jsonResponse({ ok: true, result: batch });
        }
        await new Promise((resolve) => setTimeout(resolve, 25));
        return jsonResponse({ ok: true, result: [] });
      }
      const method = url.split("/").pop() ?? "";
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      sentTelegram.push({ method, body });
      if (method === "sendMessage") {
        return jsonResponse({ ok: true, result: { message_id: 500 + sentTelegram.length } });
      }
      return jsonResponse({ ok: true, result: true });
    }) as unknown as typeof globalThis.fetch;

    const manager = createLocalChannelManager({
      shell,
      storage,
      credentialStore,
      secretResolver,
      createCredentialRef: (channelId, rev) => `test-keychain://wanex/channel-${channelId}/${rev}`,
      fetchImpl: fetchMock,
      initialRetryMs: 20,
      telegramPollTimeoutSeconds: 1,
    });

    try {
      const channel = await manager.connectTelegram({ botToken: "9001:AAH_demo_secret_token" });
      expect(channel.platform).toBe("telegram");
      expect(channel.state).toBe("pairing_owner");
      expect(channel.ownerBound).toBe(false);
      expect(channel.ownerPairing?.pairUrl).toContain("https://t.me/wanex_demo_bot?start=");
      expect(channel.ownerPairing?.pairCode).toMatch(/^\d{6}$/);
      expect([...secrets.values()]).toEqual(["9001:AAH_demo_secret_token"]);
      expect(JSON.stringify(entries.get(CHANNELS_RECORDS_KEY)?.value)).not.toContain(
        "AAH_demo_secret_token",
      );

      const pairToken = new URL(channel.ownerPairing!.pairUrl!).searchParams.get("start")!;

      // 1. Stranger message before pairing must be completely ignored
      updateQueue.push({
        update_id: 1,
        message: {
          message_id: 10,
          chat: { id: 7777, type: "private" },
          from: { id: 7777, is_bot: false, username: "intruder" },
          text: "delete everything",
        },
      });
      await waitFor(() => pollResolvedCount >= 1);
      await new Promise((resolve) => setTimeout(resolve, 40));
      expect(submitted).toHaveLength(0);

      // 2. Owner scans QR and taps Start -> waitOwnerPairing wakes immediately without polling
      const abortWait = new AbortController();
      const aborted = manager.waitOwnerPairing({ channelId: channel.channelId }, abortWait.signal);
      abortWait.abort();
      expect((await aborted).ownerBound).toBe(false);

      const waitBound = manager.waitOwnerPairing({ channelId: channel.channelId });
      updateQueue.push({
        update_id: 2,
        message: {
          message_id: 11,
          chat: { id: 4242, type: "private" },
          from: { id: 4242, is_bot: false, username: "alice" },
          text: `/start ${pairToken}`,
        },
      });
      const bound = await waitBound;
      expect(bound.ownerBound).toBe(true);
      expect(bound.ownerLabel).toBe("@alice");
      expect(bound.state).toBe("online");

      // 3. Owner sends message triggering tool approval -> inline keyboard sent (never auto-approved!)
      updateQueue.push({
        update_id: 3,
        message: {
          message_id: 12,
          chat: { id: 4242, type: "private" },
          from: { id: 4242, is_bot: false, username: "alice" },
          text: "please run command",
        },
      });
      await waitFor(() =>
        sentTelegram.some((m) => m.method === "sendMessage" && m.body.reply_markup !== undefined),
      );
      const approvalMsg = sentTelegram.find(
        (m) => m.method === "sendMessage" && m.body.reply_markup !== undefined,
      )!;
      const keyboard = (
        approvalMsg.body.reply_markup as { inline_keyboard: Array<Array<{ callback_data: string }>> }
      ).inline_keyboard;
      const allowCallbackData = keyboard[0]![0]!.callback_data;
      expect(allowCallbackData).toMatch(/^wanex_apr:allow:/);
      expect(resolvedApprovals).toHaveLength(0);

      // 4. Owner taps Allow Once inline button -> resolves approval & delivers final reply
      updateQueue.push({
        update_id: 4,
        callback_query: {
          id: "cb-1",
          from: { id: 4242, is_bot: false, username: "alice" },
          message: { message_id: 502, chat: { id: 4242, type: "private" } },
          data: allowCallbackData,
        },
      });
      await waitFor(() =>
        sentTelegram.some(
          (m) =>
            m.method === "sendMessage" &&
            typeof m.body.text === "string" &&
            m.body.text.includes("Command executed after owner approval."),
        ),
      );
      expect(resolvedApprovals).toEqual([{ approvalId: "apr-1", decision: "approve_once" }]);
      expect(sentTelegram.some((m) => m.method === "answerCallbackQuery")).toBe(true);

      // 5. /new command resets session route so next prompt starts a fresh Wanex session
      updateQueue.push({
        update_id: 5,
        message: {
          message_id: 13,
          chat: { id: 4242, type: "private" },
          from: { id: 4242, is_bot: false, username: "alice" },
          text: "/new",
        },
      });
      await waitFor(() =>
        sentTelegram.some(
          (m) =>
            m.method === "sendMessage" &&
            typeof m.body.text === "string" &&
            m.body.text.includes("已开启新对话"),
        ),
      );
      updateQueue.push({
        update_id: 6,
        message: {
          message_id: 14,
          chat: { id: 4242, type: "private" },
          from: { id: 4242, is_bot: false, username: "alice" },
          text: "fresh topic",
        },
      });
      await waitFor(() =>
        sentTelegram.some(
          (m) =>
            m.method === "sendMessage" &&
            typeof m.body.text === "string" &&
            m.body.text.includes("Reply(sess-2): fresh topic"),
        ),
      );

      // 6. Proactive test message succeeds
      const testRes = await manager.sendTestMessage({ channelId: channel.channelId });
      expect(testRes.delivered).toBe(true);

      // 7. Disconnect removes keychain secret and SQLite record
      await manager.disconnectChannel({ channelId: channel.channelId });
      expect(await manager.listChannels()).toEqual([]);
      expect(secrets.size).toBe(0);
    } finally {
      await manager.close();
    }
  });
});

describe("Phase 2071-A: Web-host channel route auth & LAN mobile isolation", () => {
  it("exposes /wanex/assistant/channels only on local host with session token and keeps it hidden from LAN mobile server", async () => {
    const { storage } = createMockConfigStorage();
    const { credentialStore, secretResolver } = createMockSecrets();
    const { shell } = createMockShell();
    const channels = createLocalChannelManager({
      shell,
      storage,
      credentialStore,
      secretResolver,
      createCredentialRef: (channelId, rev) => `test-keychain://wanex/channel-${channelId}/${rev}`,
    });

    const controller = {
      snapshot: () => ({ kind: "web.snapshot" }),
      refresh: async () => ({ kind: "web.snapshot" }),
      reconcileEvents: async () => ({ kind: "web.snapshot" }),
      dispatchAction: async () => ({ ok: true }),
    } as never;
    const surfaceEvents = {
      readSurfaceEvents: async () => ({ kind: "assistant.events", events: [], cursor: 0 }),
      subscribeSurfaceEvents: () => () => {},
    } as never;
    const browserAssets = {
      clientScript: "console.log('client');",
      stylesheet: "body{}",
      diagramScript: "console.log('diagram');",
    };

    const handler = createWebNodeRequestHandler({
      controller,
      surfaceEvents,
      attachments: { uploadAttachment: vi.fn() } as never,
      resourceDeliveries: { close: vi.fn() } as never,
      channels,
      browserAssets,
    });

    const localServer = createServer(handler);
    await new Promise<void>((resolve) => localServer.listen(0, "127.0.0.1", resolve));

    const mobile = createLocalMobileAccessPort({
      controller,
      surfaceEvents,
      attachments: { uploadAttachment: vi.fn() } as never,
      resourceDeliveries: { close: vi.fn() } as never,
      storage,
      browserAssets,
      bindHostname: "127.0.0.1",
      defaultPort: 0,
      discoverLanAddresses: () => [{ interfaceName: "en0", address: "127.0.0.1" }],
    });

    try {
      const localPort = (localServer.address() as AddressInfo).port;
      const localBase = `http://127.0.0.1:${localPort}`;

      const docRes = await fetch(`${localBase}/`);
      const html = await docRes.text();
      expect(html).toContain('data-channel-settings-path="/wanex/assistant/channels"');
      const tokenMatch = /data-host-session-token="([^"]+)"/.exec(html);
      expect(tokenMatch?.[1]).toBeTruthy();
      const sessionCookie = docRes.headers.getSetCookie()[0]?.split(";")[0] ?? "";

      // Unauthenticated request rejected
      const unauth = await fetch(`${localBase}/wanex/assistant/channels`);
      expect(unauth.status).toBe(403);

      // Authenticated local request succeeds
      const okRes = await fetch(`${localBase}/wanex/assistant/channels`, {
        headers: {
          cookie: sessionCookie,
          "x-wanex-host-session": tokenMatch![1]!,
        },
      });
      expect(okRes.status).toBe(200);
      const okJson = (await okRes.json()) as { ok: boolean; channels: unknown[] };
      expect(okJson.ok).toBe(true);
      expect(okJson.channels).toEqual([]);

      // LAN mobile server must NEVER expose /wanex/assistant/channels (unauthenticated -> 401; paired device -> 404)
      const mobileState = await mobile.setEnabled(true);
      const mobileBase = `http://127.0.0.1:${mobileState.port}`;
      const mobileUnauth = await fetch(`${mobileBase}/wanex/assistant/channels`);
      expect(mobileUnauth.status).toBe(401);

      const challenge = await mobile.createPairing({ hostAddress: "127.0.0.1" });
      const pairRes = await fetch(`${mobileBase}/wanex/mobile/pair`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ code: challenge.code, deviceName: "Test Phone" }),
      });
      expect(pairRes.status).toBe(200);
      const mobileCookies = pairRes.headers
        .getSetCookie()
        .map((c) => c.split(";")[0]!)
        .join("; ");
      const mobileDoc = await fetch(`${mobileBase}/`, { headers: { cookie: mobileCookies } });
      expect(await mobileDoc.text()).not.toContain("data-channel-settings-path");
      const mobilePairedRes = await fetch(`${mobileBase}/wanex/assistant/channels`, {
        headers: { cookie: mobileCookies },
      });
      expect(mobilePairedRes.status).toBe(404);
    } finally {
      await mobile.close();
      await channels.close();
      handler.closeActiveStreams();
      await new Promise<void>((resolve) => localServer.close(() => resolve()));
    }
  });
});

interface MockWsInstance extends ChannelWebSocket {
  readonly url: string;
  readonly sent: Array<string | Uint8Array>;
  emitOpen(): void;
  emitMessage(data: unknown): void;
  emitClose(code?: number): void;
}

function createMockWsFactory() {
  const sockets: MockWsInstance[] = [];
  const factory = (url: string): ChannelWebSocket => {
    const listeners = new Map<string, Array<(arg?: unknown) => void>>();
    let readyState = 0;
    const sent: Array<string | Uint8Array> = [];
    const instance: MockWsInstance = {
      url,
      sent,
      get readyState() {
        return readyState;
      },
      send(data) {
        sent.push(data);
      },
      close(code = 1000) {
        if (readyState === 3) return;
        readyState = 3;
        for (const fn of listeners.get("close") ?? []) fn({ code });
      },
      addEventListener: ((type: string, listener: (arg?: unknown) => void) => {
        const list = listeners.get(type) ?? [];
        list.push(listener);
        listeners.set(type, list);
      }) as ChannelWebSocket["addEventListener"],
      emitOpen() {
        readyState = 1;
        for (const fn of listeners.get("open") ?? []) fn();
      },
      emitMessage(data: unknown) {
        for (const fn of listeners.get("message") ?? []) fn({ data });
      },
      emitClose(code = 1000) {
        readyState = 3;
        for (const fn of listeners.get("close") ?? []) fn({ code });
      },
    };
    sockets.push(instance);
    return instance;
  };
  return { sockets, factory };
}

describe("Phase 2071-B: Feishu/Lark, WeCom, DingTalk, and QQ WebSocket channels", () => {
  it("encodes/decodes Feishu pbbp2 frames, reassembles fragments, ACKs events, pairs owner, and routes replies", async () => {
    // 1. Protobuf codec round-trip & fragment assembly
    const rawEvent = new TextEncoder().encode(JSON.stringify({ hello: "feishu" }));
    const encoded = encodePbbp2Frame({
      seqId: 42n,
      logId: 99n,
      service: 1234,
      method: FRAME_TYPE_DATA,
      headers: [
        { key: "type", value: "event" },
        { key: "message_id", value: "m1" },
      ],
      payload: rawEvent,
    });
    const decoded = decodePbbp2Frame(encoded);
    expect(decoded.seqId).toBe(42n);
    expect(decoded.service).toBe(1234);
    expect(decoded.method).toBe(FRAME_TYPE_DATA);
    expect(getPbbp2Header(decoded.headers, "type")).toBe("event");
    expect(new TextDecoder().decode(decoded.payload)).toBe(JSON.stringify({ hello: "feishu" }));

    const assembler = new FeishuFragmentAssembler();
    expect(assembler.combine("f1", 2, 0, new Uint8Array([65, 66]))).toBeUndefined();
    const merged = assembler.combine("f1", 2, 1, new Uint8Array([67, 68]));
    expect(new TextDecoder().decode(merged)).toBe("ABCD");

    // 2. End-to-end Feishu WebSocket lifecycle
    const { entries, storage } = createMockConfigStorage();
    const { secrets, credentialStore, secretResolver } = createMockSecrets();
    const { shell, submitted } = createMockShell();
    const ws = createMockWsFactory();
    const sentFeishu: Array<Record<string, unknown>> = [];

    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("/open-apis/auth/v3/tenant_access_token/internal")) {
        return jsonResponse({ code: 0, tenant_access_token: "t-feishu-1", expire: 7200 });
      }
      if (url.includes("/callback/ws/endpoint")) {
        return jsonResponse({
          code: 0,
          data: {
            URL: "wss://msg-frontier.feishu.cn/ws/v2?service_id=3355",
            ClientConfig: { PingInterval: 120 },
          },
        });
      }
      if (url.includes("/open-apis/im/v1/messages")) {
        sentFeishu.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
        return jsonResponse({ code: 0, data: { message_id: "om_out" } });
      }
      throw new Error(`Unexpected Feishu URL: ${url}`);
    }) as unknown as typeof globalThis.fetch;

    const manager = createLocalChannelManager({
      shell,
      storage,
      credentialStore,
      secretResolver,
      createCredentialRef: (id, rev) => `test-keychain://wanex/channel-${id}/${rev}`,
      fetchImpl: fetchMock,
      webSocketFactory: ws.factory,
      initialRetryMs: 20,
    });

    try {
      const channel = await manager.connectChannel({
        platform: "feishu",
        appId: "cli_feishu_1",
        appSecret: "secret_feishu_xyz",
        domain: "feishu",
      });
      expect(channel.platform).toBe("feishu");
      expect(channel.state).toBe("pairing_owner");
      expect(channel.ownerPairing?.pairCode).toMatch(/^\d{6}$/);
      expect(JSON.stringify(entries.get(CHANNELS_RECORDS_KEY)?.value)).not.toContain("secret_feishu_xyz");
      expect([...secrets.values()][0]).toContain("secret_feishu_xyz");

      await waitFor(() => ws.sockets.length === 1);
      const sock = ws.sockets[0]!;
      sock.emitOpen();
      // Initial binary ping frame sent
      expect(sock.sent.length).toBe(1);
      const pingFrame = decodePbbp2Frame(sock.sent[0] as Uint8Array);
      expect(pingFrame.method).toBe(FRAME_TYPE_CONTROL);
      expect(pingFrame.service).toBe(3355);

      // Pair owner with 6-digit code
      const emitFeishuMsg = (eventId: string, openId: string, text: string) => {
        const payload = new TextEncoder().encode(
          JSON.stringify({
            schema: "2.0",
            header: { event_id: eventId, event_type: "im.message.receive_v1" },
            event: {
              sender: { sender_type: "user", sender_id: { open_id: openId } },
              message: {
                message_id: `om_${eventId}`,
                chat_id: "oc_chat_1",
                chat_type: "p2p",
                message_type: "text",
                content: JSON.stringify({ text }),
              },
            },
          }),
        );
        sock.emitMessage(
          encodePbbp2Frame({
            seqId: 2n,
            logId: 2n,
            service: 3355,
            method: FRAME_TYPE_DATA,
            headers: [
              { key: "type", value: "event" },
              { key: "message_id", value: eventId },
            ],
            payload,
          }),
        );
      };

      emitFeishuMsg("ev-pair", "ou_owner_1", channel.ownerPairing!.pairCode);
      await waitFor(async () => (await manager.listChannels())[0]?.ownerBound === true);
      // Immediate binary ACK frame sent back
      expect(sock.sent.length).toBeGreaterThanOrEqual(2);
      const ackFrame = decodePbbp2Frame(sock.sent[1] as Uint8Array);
      expect(new TextDecoder().decode(ackFrame.payload)).toContain('"code":200');

      // Stranger rejected; owner admitted
      emitFeishuMsg("ev-stranger", "ou_stranger", "sneak");
      emitFeishuMsg("ev-owner", "ou_owner_1", "总结今日进展");
      await waitFor(() =>
        sentFeishu.some((m) => String(m.content).includes("Reply(sess-1): 总结今日进展")),
      );
      expect(submitted).toHaveLength(1);

      const testRes = await manager.sendTestMessage({ channelId: channel.channelId });
      expect(testRes.delivered).toBe(true);
    } finally {
      await manager.close();
    }
  });

  it("connects WeCom AIBot WebSocket, pairs owner, streams replies via aibot_respond_msg, and sends proactive test", async () => {
    const { storage } = createMockConfigStorage();
    const { credentialStore, secretResolver } = createMockSecrets();
    const { shell } = createMockShell();
    const ws = createMockWsFactory();

    const manager = createLocalChannelManager({
      shell,
      storage,
      credentialStore,
      secretResolver,
      createCredentialRef: (id, rev) => `test-keychain://wanex/channel-${id}/${rev}`,
      webSocketFactory: ws.factory,
      initialRetryMs: 20,
      wecomPingIntervalMs: 60_000,
    });

    try {
      const connectPromise = manager.connectChannel({
        platform: "wecom",
        botId: "aib_1001",
        secret: "wecom_secret_abc",
      });
      await waitFor(() => ws.sockets.length === 1);
      const verifySock = ws.sockets[0]!;
      verifySock.emitOpen();
      const verifySub = JSON.parse(String(verifySock.sent[0])) as { headers: { req_id: string }; cmd: string };
      expect(verifySub.cmd).toBe("aibot_subscribe");
      verifySock.emitMessage(
        JSON.stringify({ cmd: "aibot_subscribe", headers: { req_id: verifySub.headers.req_id }, errcode: 0 }),
      );

      const channel = await connectPromise;
      expect(channel.platform).toBe("wecom");
      expect(channel.ownerPairing?.pairCode).toMatch(/^\d{6}$/);

      // Live worker socket opens and subscribes
      await waitFor(() => ws.sockets.length === 2);
      const liveSock = ws.sockets[1]!;
      liveSock.emitOpen();
      const liveSub = JSON.parse(String(liveSock.sent[0])) as { headers: { req_id: string } };
      liveSock.emitMessage(
        JSON.stringify({ cmd: "aibot_subscribe", headers: { req_id: liveSub.headers.req_id }, errcode: 0 }),
      );

      // Pair owner via 6-digit code
      liveSock.emitMessage(
        JSON.stringify({
          cmd: "aibot_msg_callback",
          headers: { req_id: "cb-pair" },
          body: {
            msgid: "wm-1",
            chattype: "single",
            chatid: "wecom-chat-1",
            from: { userid: "zhangsan" },
            msgtype: "text",
            text: { content: channel.ownerPairing!.pairCode },
          },
        }),
      );
      await waitFor(async () => (await manager.listChannels())[0]?.ownerBound === true);

      // Owner sends message -> native stream reply finish:true
      liveSock.emitMessage(
        JSON.stringify({
          cmd: "aibot_msg_callback",
          headers: { req_id: "cb-2" },
          body: {
            msgid: "wm-2",
            chattype: "single",
            chatid: "wecom-chat-1",
            from: { userid: "zhangsan" },
            msgtype: "text",
            text: { content: "帮我写周报" },
          },
        }),
      );
      await waitFor(() =>
        liveSock.sent.some((raw) => {
          const parsed = JSON.parse(String(raw)) as { cmd?: string; body?: { stream?: { finish?: boolean; content?: string } } };
          return (
            parsed.cmd === "aibot_respond_msg" &&
            parsed.body?.stream?.finish === true &&
            parsed.body.stream.content?.includes("Reply(sess-1): 帮我写周报")
          );
        }),
      );

      // Proactive test message uses aibot_send_msg
      const testRes = await manager.sendTestMessage({ channelId: channel.channelId });
      expect(testRes.delivered).toBe(true);
      expect(
        liveSock.sent.some((raw) => (JSON.parse(String(raw)) as { cmd?: string }).cmd === "aibot_send_msg"),
      ).toBe(true);
    } finally {
      await manager.close();
    }
  });

  it("connects DingTalk Stream WebSocket, ACKs ping/callback, replies via sessionWebhook, and sends proactive test", async () => {
    const { storage } = createMockConfigStorage();
    const { credentialStore, secretResolver } = createMockSecrets();
    const { shell } = createMockShell();
    const ws = createMockWsFactory();
    const webhookReplies: Array<Record<string, unknown>> = [];
    const proactiveSends: Array<Record<string, unknown>> = [];

    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("/v1.0/gateway/connections/open")) {
        return jsonResponse({ endpoint: "wss://stream.dingtalk.test/connect", ticket: "tk_123" });
      }
      if (url.includes("session-webhook.test")) {
        webhookReplies.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
        return jsonResponse({ errcode: 0 });
      }
      if (url.includes("/v1.0/oauth2/accessToken")) {
        return jsonResponse({ accessToken: "dt-token-1", expireIn: 7200 });
      }
      if (url.includes("/v1.0/robot/oToMessages/batchSend")) {
        proactiveSends.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
        return jsonResponse({ processQueryKey: "ok" });
      }
      throw new Error(`Unexpected DingTalk URL: ${url}`);
    }) as unknown as typeof globalThis.fetch;

    const manager = createLocalChannelManager({
      shell,
      storage,
      credentialStore,
      secretResolver,
      createCredentialRef: (id, rev) => `test-keychain://wanex/channel-${id}/${rev}`,
      fetchImpl: fetchMock,
      webSocketFactory: ws.factory,
      initialRetryMs: 20,
    });

    try {
      const channel = await manager.connectChannel({
        platform: "dingtalk",
        clientId: "ding_app_1",
        clientSecret: "ding_secret_1",
      });
      await waitFor(() => ws.sockets.length === 1);
      const sock = ws.sockets[0]!;
      expect(sock.url).toContain("ticket=tk_123");
      sock.emitOpen();

      // SYSTEM ping ACK
      sock.emitMessage(
        JSON.stringify({ type: "SYSTEM", headers: { topic: "ping", messageId: "p-1" }, data: '{"opaque":"x"}' }),
      );
      await waitFor(() => sock.sent.length === 1);
      expect(JSON.parse(String(sock.sent[0])).headers.messageId).toBe("p-1");

      // Owner pairing via 6-digit code
      sock.emitMessage(
        JSON.stringify({
          type: "CALLBACK",
          headers: { topic: DINGTALK_BOT_CALLBACK_TOPIC, messageId: "cb-pair" },
          data: JSON.stringify({
            msgId: "dm-1",
            conversationId: "cid-1",
            conversationType: "1",
            senderStaffId: "staff_alice",
            senderNick: "Alice",
            robotCode: "ding_robot_1",
            text: { content: channel.ownerPairing!.pairCode },
            sessionWebhook: "https://session-webhook.test/reply",
          }),
        }),
      );
      await waitFor(async () => (await manager.listChannels())[0]?.ownerBound === true);

      // Owner DM routed & replied via sessionWebhook
      sock.emitMessage(
        JSON.stringify({
          type: "CALLBACK",
          headers: { topic: DINGTALK_BOT_CALLBACK_TOPIC, messageId: "cb-msg" },
          data: JSON.stringify({
            msgId: "dm-2",
            conversationId: "cid-1",
            conversationType: "1",
            senderStaffId: "staff_alice",
            senderNick: "Alice",
            robotCode: "ding_robot_1",
            text: { content: "查一下排期" },
            sessionWebhook: "https://session-webhook.test/reply",
          }),
        }),
      );
      await waitFor(() =>
        webhookReplies.some((r) => JSON.stringify(r).includes("Reply(sess-1): 查一下排期")),
      );

      const testRes = await manager.sendTestMessage({ channelId: channel.channelId });
      expect(testRes.delivered).toBe(true);
      expect(proactiveSends).toHaveLength(1);
    } finally {
      await manager.close();
    }
  });

  it("connects QQ Official Bot Gateway (OpCode 10/2/0), enforces C2C owner pairing, replies with msg_seq, and gates groups", async () => {
    const { storage } = createMockConfigStorage();
    const { credentialStore, secretResolver } = createMockSecrets();
    const { shell } = createMockShell();
    const ws = createMockWsFactory();
    const sentQq: Array<{ url: string; body: Record<string, unknown> }> = [];

    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("getAppAccessToken")) {
        return jsonResponse({ access_token: "qq-tok-1", expires_in: "7200" });
      }
      if (url.endsWith("/gateway")) {
        expect(new Headers(init?.headers).get("authorization")).toBe("QQBot qq-tok-1");
        return jsonResponse({ url: "wss://api.sgroup.qq.com/websocket" });
      }
      if (url.includes("/v2/users/") || url.includes("/v2/groups/")) {
        sentQq.push({ url, body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown> });
        return jsonResponse({ id: "qq-out-1" });
      }
      throw new Error(`Unexpected QQ URL: ${url}`);
    }) as unknown as typeof globalThis.fetch;

    const manager = createLocalChannelManager({
      shell,
      storage,
      credentialStore,
      secretResolver,
      createCredentialRef: (id, rev) => `test-keychain://wanex/channel-${id}/${rev}`,
      fetchImpl: fetchMock,
      webSocketFactory: ws.factory,
      initialRetryMs: 20,
    });

    try {
      const channel = await manager.connectChannel({
        platform: "qq",
        appId: "1020001",
        clientSecret: "qq_secret_xyz",
      });
      await waitFor(() => ws.sockets.length === 1);
      const sock = ws.sockets[0]!;
      sock.emitOpen();

      // Server sends OpCode 10 Hello -> client sends OpCode 2 Identify with GROUP_AND_C2C_EVENT
      sock.emitMessage(JSON.stringify({ op: 10, d: { heartbeat_interval: 45_000 } }));
      await waitFor(() => sock.sent.length === 1);
      const identify = JSON.parse(String(sock.sent[0])) as { op: number; d: { intents: number; token: string } };
      expect(identify.op).toBe(2);
      expect(identify.d.intents).toBe(QQ_INTENT_GROUP_AND_C2C_EVENT);
      expect(identify.d.token).toBe("QQBot qq-tok-1");

      sock.emitMessage(JSON.stringify({ op: 0, s: 1, t: "READY", d: { user: { username: "WanexQQ" } } }));

      // Pair owner on C2C_MESSAGE_CREATE
      sock.emitMessage(
        JSON.stringify({
          op: 0,
          s: 2,
          t: "C2C_MESSAGE_CREATE",
          d: {
            id: "qq-m1",
            author: { user_openid: "openid_owner_1" },
            content: channel.ownerPairing!.pairCode,
          },
        }),
      );
      await waitFor(async () => (await manager.listChannels())[0]?.ownerBound === true);

      // Owner C2C reply
      sock.emitMessage(
        JSON.stringify({
          op: 0,
          s: 3,
          t: "C2C_MESSAGE_CREATE",
          d: {
            id: "qq-m2",
            author: { user_openid: "openid_owner_1" },
            content: "QQ 测试",
          },
        }),
      );
      await waitFor(() =>
        sentQq.some(
          (r) =>
            r.url.includes("/v2/users/openid_owner_1/messages") &&
            r.body.msg_id === "qq-m2" &&
            r.body.msg_seq === 1 &&
            String(r.body.content).includes("Reply(sess-1): QQ 测试"),
        ),
      );

      // Enable group @ replies and verify group route
      await manager.updateChannel({ channelId: channel.channelId, allowGroups: true });
      sock.emitMessage(
        JSON.stringify({
          op: 0,
          s: 4,
          t: "GROUP_AT_MESSAGE_CREATE",
          d: {
            id: "qq-g1",
            group_openid: "grp_99",
            author: { member_openid: "openid_owner_1" },
            content: "群里问一下",
          },
        }),
      );
      await waitFor(() =>
        sentQq.some(
          (r) =>
            r.url.includes("/v2/groups/grp_99/messages") &&
            r.body.msg_id === "qq-g1" &&
            String(r.body.content).includes("群里问一下"),
        ),
      );
    } finally {
      await manager.close();
    }
  });
});

describe("Phase 2071-C: Schedule proactive push to connected IM channels", () => {
  it("pushes completed scheduled turns at-most-once, handles failure/cancel/paused edges, exposes HTTP operations, and cleans up on disconnect", async () => {
    const { storage, entries, turns, messagesBySession } = createMockConfigStorage();
    const { credentialStore, secretResolver } = createMockSecrets();
    const shell = createMockShell();

    const sentTelegram: Array<{ chat_id: string; text: string }> = [];
    let updatesServed = false;
    let pairingToken = "";

    const fetchImpl = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const body =
        typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : {};
      if (url.endsWith("/getMe")) {
        return jsonResponse({ ok: true, result: { id: 901, username: "wanex_sched_bot", first_name: "SchedBot" } });
      }
      if (url.endsWith("/getUpdates")) {
        if (!updatesServed && pairingToken.length > 0) {
          updatesServed = true;
          return jsonResponse({
            ok: true,
            result: [
              {
                update_id: 1,
                message: {
                  message_id: 10,
                  chat: { id: 777, type: "private" },
                  from: { id: 777, first_name: "Owner" },
                  text: `/start ${pairingToken}`,
                },
              },
            ],
          });
        }
        await new Promise((resolve) => setTimeout(resolve, 25));
        return jsonResponse({ ok: true, result: [] });
      }
      if (url.endsWith("/sendMessage")) {
        sentTelegram.push({ chat_id: String(body.chat_id), text: String(body.text) });
        return jsonResponse({ ok: true, result: { message_id: sentTelegram.length + 10 } });
      }
      return jsonResponse({ ok: true, result: {} });
    }) as unknown as typeof globalThis.fetch;

    const manager = createLocalChannelManager({
      shell: shell.shell,
      storage,
      credentialStore,
      secretResolver,
      createCredentialRef: (channelId, rev) => `local://chan/${channelId}/${rev}`,
      fetchImpl,
      telegramPollTimeoutSeconds: 0,
      initialRetryMs: 20,
    });

    const scheduleId = "schedule_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const scheduleDef = {
      title: "每日简报",
      prompt: "总结今天重点",
      trigger: { kind: "cron" as const, expression: "0 9 * * *", timeZone: "Asia/Shanghai" },
      sessionPolicy: { kind: "isolated" as const },
      modelPolicy: { kind: "active" as const },
      misfirePolicy: "skip" as const,
      overlapPolicy: "skip_if_running" as const,
      enabled: true,
    };

    const seedOccurrence = (occurrenceAt: number, turnState: "completed" | "failed" | "cancelled", error?: JsonValue) => {
      const execution = deriveLocalScheduleExecutionIdentity({
        scheduleId,
        definitionRevision: 1,
        occurrenceAt,
        definition: scheduleDef,
      });
      const occKey = localScheduleOccurrenceKey({
        scheduleId,
        definitionRevision: 1,
        occurrenceAt,
      });
      entries.set(occKey, {
        revision: 1,
        value: encodeLocalScheduleOccurrenceRecord({
          kind: "local.schedule-occurrence",
          scheduleId,
          definitionRevision: 1,
          occurrenceAt,
          definition: scheduleDef,
          execution,
          claimedAt: occurrenceAt,
          delivery: {
            state: "submitted",
            settledAt: occurrenceAt + 100,
            sessionId: execution.sessionId,
            inputId: execution.inputId,
            turnId: execution.turnId,
            jobId: execution.jobId,
            submittedAt: occurrenceAt + 50,
          },
        }),
      });
      turns.set(execution.turnId, {
        turnId: execution.turnId,
        state: turnState,
        ...(error === undefined ? {} : { error }),
      });
      return execution;
    };

    try {
      // Connect and bind owner on Telegram
      const channel = await manager.connectTelegram({ botToken: "901:sched-secret" });
      pairingToken = new URL(channel.ownerPairing!.pairUrl!).searchParams.get("start")!;
      await waitFor(async () => (await manager.listChannels())[0]?.ownerBound === true);
      sentTelegram.length = 0;

      // Bind schedule -> channel via HTTP route and verify persistence
      const handler = createWebNodeRequestHandler({
        controller: {
          snapshot: () => ({ kind: "web.snapshot" }),
          refresh: async () => ({ kind: "web.snapshot" }),
          reconcileEvents: async () => ({ kind: "web.snapshot" }),
          dispatchAction: async () => ({ ok: true }),
        } as never,
        surfaceEvents: {
          readSurfaceEvents: async () => ({ kind: "assistant.events", events: [], cursor: 0 }),
          subscribeSurfaceEvents: () => () => {},
        } as never,
        attachments: { uploadAttachment: vi.fn() } as never,
        resourceDeliveries: { close: vi.fn() } as never,
        browserAssets: {
          clientScript: "console.log('client');",
          stylesheet: "body{}",
          diagramScript: "console.log('diagram');",
        },
        channels: manager,
      });
      const server = createServer(handler);
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
      try {
        const port = (server.address() as AddressInfo).port;
        const docRes = await fetch(`http://127.0.0.1:${port}/`);
        const html = await docRes.text();
        const hostToken = /data-host-session-token="([^"]+)"/.exec(html)![1]!;
        const sessionCookie = docRes.headers.getSetCookie()[0]?.split(";")[0] ?? "";
        const setRes = await fetch(`http://127.0.0.1:${port}/wanex/assistant/channels`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            cookie: sessionCookie,
            "x-wanex-host-session": hostToken,
          },
          body: JSON.stringify({
            operation: "set-schedule-push",
            request: { scheduleId, channelId: channel.channelId },
          }),
        });
        expect(setRes.status).toBe(200);
        const setJson = (await setRes.json()) as { binding: { scheduleId: string; channelId: string } };
        expect(setJson.binding.scheduleId).toBe(scheduleId);
        expect(setJson.binding.channelId).toBe(channel.channelId);

        const listRes = await fetch(`http://127.0.0.1:${port}/wanex/assistant/channels`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            cookie: sessionCookie,
            "x-wanex-host-session": hostToken,
          },
          body: JSON.stringify({ operation: "list-schedule-pushes", request: {} }),
        });
        expect(listRes.status).toBe(200);
        const listJson = (await listRes.json()) as { bindings: readonly { scheduleId: string }[] };
        expect(listJson.bindings).toHaveLength(1);
        expect(entries.has(CHANNELS_SCHEDULE_PUSHES_KEY)).toBe(true);
      } finally {
        handler.closeActiveStreams();
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }

      // 1. Completed turn pushes exact turn reply once (at-most-once deduplication)
      const exec1 = seedOccurrence(1_700_000_000_000, "completed");
      messagesBySession.set(exec1.sessionId, [
        {
          role: "assistant",
          turnId: "turn_schedule_older",
          content: [{ type: "text", text: "旧回复不应发送" }],
        },
        {
          role: "assistant",
          turnId: exec1.turnId,
          outputPhase: "final_answer",
          content: [{ type: "text", text: "今天有 3 项重要待办。" }],
        },
      ]);
      await manager.handleScheduleTurnTerminal({
        sessionId: exec1.sessionId,
        turnId: exec1.turnId,
        jobId: exec1.jobId,
      });
      await manager.handleScheduleTurnTerminal({
        sessionId: exec1.sessionId,
        turnId: exec1.turnId,
        jobId: exec1.jobId,
      });
      expect(sentTelegram).toHaveLength(1);
      expect(sentTelegram[0]!.chat_id).toBe("777");
      expect(sentTelegram[0]!.text).toBe("【每日简报】\n\n今天有 3 项重要待办。");
      const afterFirst = await manager.listSchedulePushes();
      expect(afterFirst[0]?.lastDelivery?.status).toBe("sent");
      expect(afterFirst[0]?.lastDelivery?.turnId).toBe(exec1.turnId);

      // 2. Cancelled turn is skipped without pushing
      const exec2 = seedOccurrence(1_700_000_060_000, "cancelled");
      await manager.handleScheduleTurnTerminal({
        sessionId: exec2.sessionId,
        turnId: exec2.turnId,
        jobId: exec2.jobId,
      });
      expect(sentTelegram).toHaveLength(1);

      // 3. Failed turn without reply pushes concise failure summary
      const exec3 = seedOccurrence(1_700_000_120_000, "failed", { message: "Provider rate limited" });
      await manager.handleScheduleTurnTerminal({
        sessionId: exec3.sessionId,
        turnId: exec3.turnId,
        jobId: exec3.jobId,
      });
      expect(sentTelegram).toHaveLength(2);
      expect(sentTelegram[1]!.text).toContain("【每日简报】");
      expect(sentTelegram[1]!.text).toContain("Provider rate limited");

      // 4. Paused channel skips delivery cleanly
      await manager.updateChannel({ channelId: channel.channelId, enabled: false });
      const exec4 = seedOccurrence(1_700_000_180_000, "completed");
      messagesBySession.set(exec4.sessionId, [
        {
          role: "assistant",
          turnId: exec4.turnId,
          content: [{ type: "text", text: "暂停后不应推送" }],
        },
      ]);
      await manager.handleScheduleTurnTerminal({
        sessionId: exec4.sessionId,
        turnId: exec4.turnId,
        jobId: exec4.jobId,
      });
      expect(sentTelegram).toHaveLength(2);
      expect((await manager.listSchedulePushes())[0]?.lastDelivery?.status).toBe("skipped");

      // 5. Disconnecting the channel removes its schedule push bindings automatically
      await manager.disconnectChannel({ channelId: channel.channelId });
      expect(await manager.listSchedulePushes()).toEqual([]);
    } finally {
      await manager.close();
    }
  });

  it("throws explicit conflict errors when channel store CAS retries are exhausted", async () => {
    const seeded = new Map<string, { value: JsonValue; revision: number }>([
      [CHANNELS_ROUTES_KEY, { value: { "ch_1:peer_1": { sessionId: "ses_1", updatedAt: 1 } }, revision: 1 }],
      [CHANNELS_CURSORS_KEY, { value: { ch_1: { telegramOffset: 10, updatedAt: 1 } }, revision: 1 }],
      [
        CHANNELS_SCHEDULE_PUSHES_KEY,
        {
          value: {
            bindings: { sched_1: { scheduleId: "sched_1", channelId: "ch_1", updatedAt: 1 } },
            deliveredTurnIds: [],
          },
          revision: 1,
        },
      ],
    ]);
    const conflictingStorage = {
      getConfigEntry: vi.fn(async (key: string) => {
        const found = seeded.get(key);
        return found === undefined ? null : { key, value: found.value, revision: found.revision, updatedAt: 1 };
      }),
      compareAndApplyConfigMutations: vi.fn(async () => ({ kind: "conflict" as const, conflicts: [] })),
    };
    const store = new LocalChannelStore(conflictingStorage);
    await expect(store.saveRoute("ch_1", "peer_2", "ses_2")).rejects.toThrow("concurrent updates");
    await expect(store.deleteRoute("ch_1", "peer_1")).rejects.toThrow("concurrent updates");
    await expect(store.setPeerAssistant("ch_1", "peer_1", "asst_1")).rejects.toThrow("concurrent updates");
    await expect(store.deleteRoutesForChannel("ch_1")).rejects.toThrow("concurrent updates");
    await expect(store.updateCursor("ch_1", () => ({ telegramOffset: 11, updatedAt: 2 }))).rejects.toThrow("concurrent updates");
    await expect(store.deleteSchedulePushesForChannel("ch_1")).rejects.toThrow("concurrent updates");
    await expect(
      store.recordScheduleTurnDelivery({ scheduleId: "sched_1", turnId: "turn_1", at: 2, status: "sent" }),
    ).rejects.toThrow("concurrent updates");
  });
});
