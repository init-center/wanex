import { randomUUID } from "node:crypto";
import {
  downloadFeishuMessageResource,
  FeishuAuthInvalidError,
  fetchFeishuWsEndpoint,
  resolveFeishuBaseUrl,
  runFeishuWsSession,
  sendFeishuMediaMessage,
  sendFeishuTextMessage,
  type FeishuInboundMessage,
} from "./adapters/feishu.js";
import {
  DEFAULT_WECOM_AIBOT_WS_URL,
  downloadWecomMedia,
  encodeWecomStreamImage,
  runWecomWsSession,
  WecomAuthInvalidError,
  type WecomInboundMessage,
  type WecomStreamImageItem,
  type WecomStreamResponder,
} from "./adapters/wecom.js";
import { formatApprovalPrompt, formatUnsentAttachmentsNotice } from "./bridge.js";
import type { ChannelInboundAttachment, ChannelOutboundAttachment } from "./media.js";
import {
  MAX_RETRY_MS,
  shortIdLabel,
  sleepAbortable,
  type ChannelPairSecret,
  type ChannelRuntimeContext,
  type ChannelRuntimeState,
} from "./runtime-context.js";

export async function runFeishuLoop(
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
      rt.errorMessage = "Feishu/Lark credentials are unavailable.";
      return;
    }
    const baseUrl = resolveFeishuBaseUrl(record.domain, record.baseUrl);
    try {
      const endpoint = await fetchFeishuWsEndpoint({
        baseUrl,
        appId: creds.id,
        appSecret: creds.secret,
        fetchImpl: ctx.fetchImpl,
        signal,
      });
      await runFeishuWsSession({
        url: endpoint.url,
        serviceId: endpoint.serviceId,
        pingIntervalSeconds: endpoint.pingIntervalSeconds,
        signal,
        ...(ctx.wsFactory === undefined ? {} : { wsFactory: ctx.wsFactory }),
        onReady: () => {
          retryDelay = ctx.initialRetryMs;
          rt.state = record.ownerUserId ? "online" : "pairing_owner";
          rt.errorCode = undefined;
          rt.errorMessage = undefined;
        },
        onMessage: (msg) => {
          void handleFeishuMessage(ctx, channelId, creds, baseUrl, msg, rt, signal);
        },
      });
    } catch (error) {
      if (signal.aborted) return;
      if (error instanceof FeishuAuthInvalidError) {
        rt.state = "error";
        rt.errorCode = "auth_invalid";
        rt.errorMessage = error.message;
        return;
      }
      rt.state = "reconnecting";
      rt.errorCode = "network_error";
      rt.errorMessage = error instanceof Error ? error.message : "Feishu connection interrupted.";
      await sleepAbortable(retryDelay, signal);
      retryDelay = Math.min(retryDelay * 2, MAX_RETRY_MS);
    }
  }
}

async function handleFeishuMessage(
  ctx: ChannelRuntimeContext,
  channelId: string,
  creds: ChannelPairSecret,
  baseUrl: string,
  msg: FeishuInboundMessage,
  rt: ChannelRuntimeState,
  signal: AbortSignal,
): Promise<void> {
  const record = await ctx.store.getRecord(channelId);
  if (!record || !record.enabled) return;

  const replyViaFeishu = async (
    text: string,
    outboundAttachments?: readonly ChannelOutboundAttachment[],
  ): Promise<void> => {
    const token = await ctx.getFeishuToken(record, creds, signal);
    if (text.trim().length > 0) {
      await sendFeishuTextMessage({
        baseUrl,
        tenantAccessToken: token,
        receiveIdType: "chat_id",
        receiveId: msg.chatId,
        text,
        fetchImpl: ctx.fetchImpl,
        signal,
      });
    }
    if (outboundAttachments && outboundAttachments.length > 0) {
      const unsent: string[] = [];
      for (const att of outboundAttachments) {
        try {
          await sendFeishuMediaMessage({
            baseUrl,
            tenantAccessToken: token,
            receiveIdType: "chat_id",
            receiveId: msg.chatId,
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
      if (unsent.length > 0) {
        await sendFeishuTextMessage({
          baseUrl,
          tenantAccessToken: token,
          receiveIdType: "chat_id",
          receiveId: msg.chatId,
          text: formatUnsentAttachmentsNotice(unsent),
          fetchImpl: ctx.fetchImpl,
          signal,
        }).catch(() => {});
      }
    }
  };

  if (!record.ownerUserId) {
    if (msg.chatType !== "p2p") return;
    const claimed = await ctx.tryClaimOwnerByCode({
      channelId,
      senderId: msg.senderOpenId,
      chatId: msg.chatId,
      senderLabel: shortIdLabel(msg.senderOpenId),
      text: msg.text,
      rt,
    });
    if (claimed) {
      await replyViaFeishu(
        "绑定成功，现在可以直接在这里与 Wanex 对话。发送 /new 可开启新对话，发送 /help 查看全部指令。",
      ).catch(() => {});
    }
    return;
  }

  if (!ctx.isPeerAuthorized(record, msg.senderOpenId)) return;
  if (msg.chatType === "group" && (!record.allowGroups || !msg.hasMentions)) return;

  await ctx.touchLastActivity(channelId);
  const inboundAttachments: ChannelInboundAttachment[] = (msg.attachments ?? []).map((att) => ({
    kind: att.kind,
    ...(att.filename === undefined ? {} : { filename: att.filename }),
    download: async (dlSignal?: AbortSignal) => {
      const token = await ctx.getFeishuToken(record, creds, dlSignal ?? signal);
      return await downloadFeishuMessageResource({
        baseUrl,
        tenantAccessToken: token,
        messageId: msg.messageId,
        fileKey: att.fileKey,
        resourceType: att.resourceType,
        ...(att.filename === undefined ? {} : { filename: att.filename }),
        fallbackKind: att.kind,
        fetchImpl: ctx.fetchImpl,
        signal: dlSignal ?? signal,
      });
    },
  }));
  void ctx.bridge.enqueueInbound({
    channelId,
    channelLabel: record.label,
    platform: "feishu",
    peerId: msg.chatId,
    text: msg.text,
    ...(inboundAttachments.length > 0 ? { attachments: inboundAttachments } : {}),
    externalMessageId: msg.messageId,
    ...(record.assistantId === undefined ? {} : { assistantId: record.assistantId }),
    signal,
    onApprovalRequired: async (approval) => {
      await replyViaFeishu(
        `${formatApprovalPrompt(approval)}\n\n请在 Wanex 桌面端确认是否允许此操作。`,
      );
    },
    onReply: replyViaFeishu,
  });
}

export async function runWecomLoop(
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
      rt.errorMessage = "WeCom Bot ID or Secret is unavailable.";
      return;
    }
    try {
      await runWecomWsSession({
        wsUrl: record.baseUrl ?? DEFAULT_WECOM_AIBOT_WS_URL,
        botId: creds.id,
        secret: creds.secret,
        signal,
        ...(ctx.wsFactory === undefined ? {} : { wsFactory: ctx.wsFactory }),
        ...(ctx.wecomPingIntervalMs === undefined
          ? {}
          : { pingIntervalMs: ctx.wecomPingIntervalMs }),
        onReady: (handle) => {
          retryDelay = ctx.initialRetryMs;
          ctx.wecomLiveHandles.set(channelId, handle);
          rt.state = record.ownerUserId ? "online" : "pairing_owner";
          rt.errorCode = undefined;
          rt.errorMessage = undefined;
        },
        onMessage: (msg, responder) => {
          void handleWecomMessage(ctx, channelId, msg, responder, rt, signal);
        },
      });
    } catch (error) {
      ctx.wecomLiveHandles.delete(channelId);
      if (signal.aborted) return;
      if (error instanceof WecomAuthInvalidError) {
        rt.state = "error";
        rt.errorCode = "auth_invalid";
        rt.errorMessage = error.message;
        return;
      }
      rt.state = "reconnecting";
      rt.errorCode = "network_error";
      rt.errorMessage = error instanceof Error ? error.message : "WeCom connection interrupted.";
      await sleepAbortable(retryDelay, signal);
      retryDelay = Math.min(retryDelay * 2, MAX_RETRY_MS);
    }
  }
}

async function handleWecomMessage(
  ctx: ChannelRuntimeContext,
  channelId: string,
  msg: WecomInboundMessage,
  responder: WecomStreamResponder,
  rt: ChannelRuntimeState,
  signal: AbortSignal,
): Promise<void> {
  const record = await ctx.store.getRecord(channelId);
  if (!record || !record.enabled) return;

  if (!record.ownerUserId) {
    if (msg.chatType !== "single") return;
    const claimed = await ctx.tryClaimOwnerByCode({
      channelId,
      senderId: msg.fromUserId,
      chatId: msg.chatId,
      senderLabel: msg.fromUserId,
      text: msg.text,
      rt,
    });
    if (claimed) {
      responder.sendStream(
        `stream_${randomUUID().slice(0, 12)}`,
        "绑定成功，现在可以直接在这里与 Wanex 对话。发送 /new 可开启新对话。",
        true,
      );
    }
    return;
  }

  if (!ctx.isPeerAuthorized(record, msg.fromUserId)) return;
  if (msg.chatType === "group" && !record.allowGroups) return;

  await ctx.touchLastActivity(channelId);
  const inboundAttachments: ChannelInboundAttachment[] = (msg.attachments ?? []).map((att) => ({
    kind: att.kind,
    ...(att.filename === undefined ? {} : { filename: att.filename }),
    ...(att.preTranscribedText === undefined
      ? {}
      : { preTranscribedText: att.preTranscribedText }),
    ...(att.url
      ? {
          download: (dlSignal?: AbortSignal) =>
            downloadWecomMedia({
              url: att.url!,
              ...(att.aesKey === undefined ? {} : { aesKey: att.aesKey }),
              ...(att.filename === undefined ? {} : { filename: att.filename }),
              fallbackKind: att.kind,
              fetchImpl: ctx.fetchImpl,
              signal: dlSignal ?? signal,
            }),
        }
      : {}),
  }));
  const streamId = `stream_${randomUUID().slice(0, 12)}`;
  void ctx.bridge.enqueueInbound({
    channelId,
    channelLabel: record.label,
    platform: "wecom",
    peerId: msg.chatId,
    text: msg.text,
    ...(inboundAttachments.length > 0 ? { attachments: inboundAttachments } : {}),
    externalMessageId: msg.msgId,
    ...(record.assistantId === undefined ? {} : { assistantId: record.assistantId }),
    signal,
    onStreamText: (text) => {
      responder.sendStream(streamId, text, false);
    },
    onApprovalRequired: (approval) => {
      responder.sendStream(
        streamId,
        `${formatApprovalPrompt(approval)}\n\n请在 Wanex 桌面端确认是否允许此操作。`,
        false,
      );
    },
    onReply: async (replyText, outboundAttachments) => {
      const inlineImages: WecomStreamImageItem[] = [];
      const unsent: string[] = [];
      for (const att of outboundAttachments ?? []) {
        if (att.kind === "image" && att.mediaType.startsWith("image/")) {
          const encoded = encodeWecomStreamImage(att.content);
          if (encoded) {
            inlineImages.push(encoded);
            continue;
          }
        }
        unsent.push(att.filename);
      }
      const suffix = unsent.length > 0 ? formatUnsentAttachmentsNotice(unsent) : "";
      const combined = [replyText.trim(), suffix].filter((p) => p.length > 0).join("\n\n");
      responder.sendStream(
        streamId,
        combined,
        true,
        inlineImages.length > 0 ? inlineImages : undefined,
      );
    },
  });
}
