import {
  DEFAULT_DINGTALK_API_BASE_URL,
  DingTalkAuthInvalidError,
  downloadDingTalkFile,
  openDingTalkStreamConnection,
  replyDingTalkSessionWebhook,
  runDingTalkWsSession,
  sendDingTalkMediaMessage,
  type DingTalkInboundMessage,
} from "./adapters/dingtalk.js";
import {
  downloadQqAttachment,
  fetchQqGatewayUrl,
  normalizeQqApiBaseUrl,
  QqAuthInvalidError,
  runQqGatewaySession,
  sendQqReplyMessage,
  type QqInboundMessage,
} from "./adapters/qq.js";
import { formatApprovalPrompt, formatUnsentAttachmentsNotice } from "./bridge.js";
import type { ChannelInboundAttachment } from "./media.js";
import {
  MAX_RETRY_MS,
  shortIdLabel,
  sleepAbortable,
  type ChannelPairSecret,
  type ChannelRuntimeContext,
  type ChannelRuntimeState,
} from "./runtime-context.js";

export async function runDingTalkLoop(
  ctx: ChannelRuntimeContext,
  channelId: string,
  rt: ChannelRuntimeState,
  signal: AbortSignal,
): Promise<void> {
  let retryDelay = ctx.initialRetryMs;
  while (!signal.aborted && !ctx.isClosed()) {
    const record = await ctx.store.getRecord(channelId);
    if (!record || !record.enabled) {
      rt.state = "paused";
      return;
    }
    const creds = await ctx.resolvePairSecret(record);
    if (!creds) {
      rt.state = "error";
      rt.errorCode = "auth_invalid";
      rt.errorMessage = "DingTalk Client ID or Client Secret is unavailable.";
      return;
    }
    try {
      const conn = await openDingTalkStreamConnection({
        baseUrl: record.baseUrl ?? DEFAULT_DINGTALK_API_BASE_URL,
        clientId: creds.id,
        clientSecret: creds.secret,
        fetchImpl: ctx.fetchImpl,
        signal,
      });
      await runDingTalkWsSession({
        endpoint: conn.endpoint,
        ticket: conn.ticket,
        signal,
        ...(ctx.wsFactory === undefined ? {} : { wsFactory: ctx.wsFactory }),
        onReady: () => {
          retryDelay = ctx.initialRetryMs;
          rt.state = record.ownerUserId ? "online" : "pairing_owner";
          rt.errorCode = undefined;
          rt.errorMessage = undefined;
        },
        onMessage: (msg) => {
          void handleDingTalkMessage(ctx, channelId, creds, msg, rt, signal);
        },
      });
    } catch (error) {
      if (signal.aborted) return;
      if (error instanceof DingTalkAuthInvalidError) {
        rt.state = "error";
        rt.errorCode = "auth_invalid";
        rt.errorMessage = error.message;
        return;
      }
      rt.state = "reconnecting";
      rt.errorCode = "network_error";
      rt.errorMessage =
        error instanceof Error ? error.message : "DingTalk connection interrupted.";
      await sleepAbortable(retryDelay, signal);
      retryDelay = Math.min(retryDelay * 2, MAX_RETRY_MS);
    }
  }
}

async function handleDingTalkMessage(
  ctx: ChannelRuntimeContext,
  channelId: string,
  creds: ChannelPairSecret,
  msg: DingTalkInboundMessage,
  rt: ChannelRuntimeState,
  signal: AbortSignal,
): Promise<void> {
  const record = await ctx.store.getRecord(channelId);
  if (!record || !record.enabled) return;

  if (!record.ownerUserId) {
    if (msg.chatType !== "dm") return;
    const claimed = await ctx.tryClaimOwnerByCode({
      channelId,
      senderId: msg.senderId,
      chatId: msg.conversationId,
      senderLabel: msg.senderLabel,
      text: msg.text,
      rt,
      ...(msg.robotCode === undefined ? {} : { robotCode: msg.robotCode }),
    });
    if (claimed) {
      await replyDingTalkSessionWebhook({
        sessionWebhook: msg.sessionWebhook,
        text: "绑定成功，现在可以直接在这里与 Wanex 对话。发送 /new 可开启新对话，发送 /help 查看全部指令。",
        fetchImpl: ctx.fetchImpl,
        signal,
      }).catch(() => {});
    }
    return;
  }

  if (!ctx.isPeerAuthorized(record, msg.senderId)) return;
  if (msg.chatType === "group" && !record.allowGroups) return;

  const effectiveRobotCode = msg.robotCode ?? record.robotCode;
  if (msg.robotCode && record.robotCode !== msg.robotCode) {
    const nextRobotCode = msg.robotCode;
    await ctx.store.mutateRecords((records) =>
      records.map((item) =>
        item.channelId === channelId ? { ...item, robotCode: nextRobotCode } : item,
      ),
    );
  }

  await ctx.touchLastActivity(channelId);
  const inboundAttachments: ChannelInboundAttachment[] = (msg.attachments ?? []).map((att) => ({
    kind: att.kind,
    ...(att.filename === undefined ? {} : { filename: att.filename }),
    ...(att.preTranscribedText === undefined
      ? {}
      : { preTranscribedText: att.preTranscribedText }),
    ...(att.downloadCode && effectiveRobotCode
      ? {
          download: async (dlSignal?: AbortSignal) => {
            const accessToken = await ctx.getDingTalkToken(record, creds, dlSignal ?? signal);
            return await downloadDingTalkFile({
              baseUrl: record.baseUrl ?? DEFAULT_DINGTALK_API_BASE_URL,
              accessToken,
              downloadCode: att.downloadCode!,
              robotCode: effectiveRobotCode,
              ...(att.filename === undefined ? {} : { filename: att.filename }),
              fallbackKind: att.kind,
              fetchImpl: ctx.fetchImpl,
              signal: dlSignal ?? signal,
            });
          },
        }
      : {}),
  }));
  void ctx.bridge.enqueueInbound({
    channelId,
    channelLabel: record.label,
    platform: "dingtalk",
    peerId: msg.conversationId,
    text: msg.text,
    ...(inboundAttachments.length > 0 ? { attachments: inboundAttachments } : {}),
    externalMessageId: msg.messageId,
    ...(record.assistantId === undefined ? {} : { assistantId: record.assistantId }),
    signal,
    onApprovalRequired: async (approval) => {
      await replyDingTalkSessionWebhook({
        sessionWebhook: msg.sessionWebhook,
        text: `${formatApprovalPrompt(approval)}\n\n请在 Wanex 桌面端确认是否允许此操作。`,
        fetchImpl: ctx.fetchImpl,
        signal,
      });
    },
    onReply: async (replyText, outboundAttachments) => {
      if (replyText.trim().length > 0) {
        await replyDingTalkSessionWebhook({
          sessionWebhook: msg.sessionWebhook,
          text: replyText,
          fetchImpl: ctx.fetchImpl,
          signal,
        });
      }
      if (outboundAttachments && outboundAttachments.length > 0) {
        const unsent: string[] = [];
        if (msg.chatType === "dm" && effectiveRobotCode) {
          let accessToken: string | undefined;
          try {
            accessToken = await ctx.getDingTalkToken(record, creds, signal);
          } catch {
            accessToken = undefined;
          }
          for (const att of outboundAttachments) {
            if (!accessToken) {
              unsent.push(att.filename);
              continue;
            }
            try {
              await sendDingTalkMediaMessage({
                baseUrl: record.baseUrl ?? DEFAULT_DINGTALK_API_BASE_URL,
                ...(ctx.dingtalkOapiBaseUrl === undefined
                  ? {}
                  : { oapiBaseUrl: ctx.dingtalkOapiBaseUrl }),
                accessToken,
                robotCode: effectiveRobotCode,
                userId: msg.senderId,
                kind: att.kind,
                content: att.content,
                mediaType: att.mediaType,
                filename: att.filename,
                fetchImpl: ctx.fetchImpl,
                signal,
              });
            } catch {
              unsent.push(att.filename);
            }
          }
        } else {
          for (const att of outboundAttachments) unsent.push(att.filename);
        }
        if (unsent.length > 0) {
          await replyDingTalkSessionWebhook({
            sessionWebhook: msg.sessionWebhook,
            text: formatUnsentAttachmentsNotice(unsent),
            fetchImpl: ctx.fetchImpl,
            signal,
          }).catch(() => {});
        }
      }
    },
  });
}

export async function runQqLoop(
  ctx: ChannelRuntimeContext,
  channelId: string,
  rt: ChannelRuntimeState,
  signal: AbortSignal,
): Promise<void> {
  let retryDelay = ctx.initialRetryMs;
  while (!signal.aborted && !ctx.isClosed()) {
    const record = await ctx.store.getRecord(channelId);
    if (!record || !record.enabled) {
      rt.state = "paused";
      return;
    }
    const creds = await ctx.resolvePairSecret(record);
    if (!creds) {
      rt.state = "error";
      rt.errorCode = "auth_invalid";
      rt.errorMessage = "QQ Bot AppID or AppSecret is unavailable.";
      return;
    }
    const apiBaseUrl = normalizeQqApiBaseUrl(record.baseUrl);
    try {
      const accessToken = await ctx.getQqToken(record, creds, signal);
      const gatewayUrl = await fetchQqGatewayUrl({
        apiBaseUrl,
        accessToken,
        fetchImpl: ctx.fetchImpl,
        signal,
      });
      await runQqGatewaySession({
        gatewayUrl,
        accessToken,
        signal,
        ...(ctx.wsFactory === undefined ? {} : { wsFactory: ctx.wsFactory }),
        onReady: () => {
          retryDelay = ctx.initialRetryMs;
          rt.state = record.ownerUserId ? "online" : "pairing_owner";
          rt.errorCode = undefined;
          rt.errorMessage = undefined;
        },
        onMessage: (msg) => {
          void handleQqMessage(ctx, channelId, creds, apiBaseUrl, msg, rt, signal);
        },
      });
    } catch (error) {
      if (signal.aborted) return;
      if (error instanceof QqAuthInvalidError) {
        ctx.qqTokenCache.delete(channelId);
        rt.state = "error";
        rt.errorCode = "auth_invalid";
        rt.errorMessage = error.message;
        return;
      }
      rt.state = "reconnecting";
      rt.errorCode = "network_error";
      rt.errorMessage = error instanceof Error ? error.message : "QQ connection interrupted.";
      await sleepAbortable(retryDelay, signal);
      retryDelay = Math.min(retryDelay * 2, MAX_RETRY_MS);
    }
  }
}

async function handleQqMessage(
  ctx: ChannelRuntimeContext,
  channelId: string,
  creds: ChannelPairSecret,
  apiBaseUrl: string,
  msg: QqInboundMessage,
  rt: ChannelRuntimeState,
  signal: AbortSignal,
): Promise<void> {
  const record = await ctx.store.getRecord(channelId);
  if (!record || !record.enabled) return;

  let msgSeq = 1;
  const replyViaQq = async (text: string): Promise<void> => {
    const token = await ctx.getQqToken(record, creds, signal);
    msgSeq = await sendQqReplyMessage({
      apiBaseUrl,
      accessToken: token,
      targetKind: msg.targetKind,
      targetId: msg.targetId,
      content: text,
      msgId: msg.messageId,
      msgSeqStart: msgSeq,
      fetchImpl: ctx.fetchImpl,
      signal,
    });
  };

  if (!record.ownerUserId) {
    if (msg.targetKind !== "c2c") return;
    const claimed = await ctx.tryClaimOwnerByCode({
      channelId,
      senderId: msg.senderOpenId,
      chatId: msg.targetId,
      senderLabel: shortIdLabel(msg.senderOpenId),
      text: msg.text,
      rt,
    });
    if (claimed) {
      await replyViaQq(
        "绑定成功，现在可以直接在这里与 Wanex 对话。发送 /new 可开启新对话。",
      ).catch(() => {});
    }
    return;
  }

  if (!ctx.isPeerAuthorized(record, msg.senderOpenId)) return;
  if (msg.targetKind === "group" && !record.allowGroups) return;

  await ctx.touchLastActivity(channelId);
  const inboundAttachments: ChannelInboundAttachment[] = (msg.attachments ?? []).map((att) => ({
    kind: att.kind,
    ...(att.filename === undefined ? {} : { filename: att.filename }),
    ...(att.mediaType === undefined ? {} : { mediaType: att.mediaType }),
    ...(att.sizeBytes === undefined ? {} : { sizeBytes: att.sizeBytes }),
    download: (dlSignal?: AbortSignal) =>
      downloadQqAttachment({
        url: att.url,
        ...(att.filename === undefined ? {} : { filename: att.filename }),
        ...(att.mediaType === undefined ? {} : { mediaType: att.mediaType }),
        fallbackKind: att.kind,
        fetchImpl: ctx.fetchImpl,
        signal: dlSignal ?? signal,
      }),
  }));
  void ctx.bridge.enqueueInbound({
    channelId,
    channelLabel: record.label,
    platform: "qq",
    peerId: `${msg.targetKind}:${msg.targetId}`,
    text: msg.text,
    ...(inboundAttachments.length > 0 ? { attachments: inboundAttachments } : {}),
    externalMessageId: msg.messageId,
    ...(record.assistantId === undefined ? {} : { assistantId: record.assistantId }),
    signal,
    onApprovalRequired: async (approval) => {
      await replyViaQq(
        `${formatApprovalPrompt(approval)}\n\n请在 Wanex 桌面端确认是否允许此操作。`,
      );
    },
    onReply: async (replyText, outboundAttachments) => {
      const unsent = (outboundAttachments ?? []).map((att) => att.filename);
      const suffix = unsent.length > 0 ? formatUnsentAttachmentsNotice(unsent) : "";
      const combined = [replyText.trim(), suffix].filter((p) => p.length > 0).join("\n\n");
      if (combined.length > 0) {
        await replyViaQq(combined);
      }
    },
  });
}
