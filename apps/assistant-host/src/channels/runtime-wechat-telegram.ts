import {
  answerTelegramCallbackQuery,
  DEFAULT_TELEGRAM_API_BASE_URL,
  downloadTelegramFile,
  editTelegramMessage,
  pollTelegramUpdates,
  sendTelegramChatAction,
  sendTelegramMedia,
  sendTelegramMessage,
  setTelegramBotCommands,
  TelegramAuthInvalidError,
  TelegramConflictError,
  type TelegramCallbackQuery,
  type TelegramInboundMessage,
} from "./adapters/telegram.js";
import {
  DEFAULT_WECHAT_ILINK_BASE_URL,
  downloadWechatCdnMedia,
  pollWechatUpdates,
  sendWechatMediaMessage,
  sendWechatTextMessage,
  WechatSessionExpiredError,
} from "./adapters/wechat-ilink.js";
import { formatApprovalPrompt, formatUnsentAttachmentsNotice } from "./bridge.js";
import type { ChannelInboundAttachment } from "./media.js";
import {
  escapeRegex,
  MAX_RETRY_MS,
  safeEqualText,
  sleepAbortable,
  TELEGRAM_BOT_COMMANDS,
  type ChannelRuntimeContext,
  type ChannelRuntimeState,
} from "./runtime-context.js";

export async function runWechatLoop(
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
    const token = await ctx.resolveRawSecret(record);
    if (!token) {
      rt.state = "error";
      rt.errorCode = "auth_invalid";
      rt.errorMessage = "WeChat credential is unavailable; scan the QR code again.";
      return;
    }
    try {
      const cursor = await ctx.store.readCursor(channelId);
      const currentBuf = cursor?.wechatBuf ?? "";
      const result = await pollWechatUpdates({
        baseUrl: record.baseUrl ?? DEFAULT_WECHAT_ILINK_BASE_URL,
        botToken: token,
        getUpdatesBuf: currentBuf,
        fetchImpl: ctx.fetchImpl,
        signal,
      });
      if (signal.aborted) return;

      retryDelay = ctx.initialRetryMs;
      rt.state = record.ownerUserId ? "online" : "pairing_owner";
      rt.errorCode = undefined;
      rt.errorMessage = undefined;

      if (result.nextBuf !== currentBuf || result.messages.length > 0) {
        await ctx.store.updateCursor(channelId, (prev) => {
          const nextTokens: Record<string, string> = { ...(prev?.wechatContextTokens ?? {}) };
          for (const msg of result.messages) {
            nextTokens[msg.fromUserId] = msg.contextToken;
          }
          return {
            ...prev,
            wechatBuf: result.nextBuf,
            ...(Object.keys(nextTokens).length > 0 ? { wechatContextTokens: nextTokens } : {}),
            updatedAt: ctx.now(),
          };
        });
      }

      for (const msg of result.messages) {
        if (signal.aborted) return;
        const latestRecord = (await ctx.store.getRecord(channelId)) ?? record;
        if (!ctx.isPeerAuthorized(latestRecord, msg.fromUserId)) continue;
        await ctx.touchLastActivity(channelId);
        const wechatBaseUrl = latestRecord.baseUrl ?? DEFAULT_WECHAT_ILINK_BASE_URL;
        const inboundAttachments: ChannelInboundAttachment[] = (msg.attachments ?? []).map(
          (att) => ({
            kind: att.kind,
            ...(att.filename === undefined ? {} : { filename: att.filename }),
            ...(att.preTranscribedText === undefined
              ? {}
              : { preTranscribedText: att.preTranscribedText }),
            ...(att.encryptQueryParam || att.fullUrl
              ? {
                  download: (dlSignal?: AbortSignal) =>
                    downloadWechatCdnMedia({
                      ...(ctx.wechatCdnBaseUrl === undefined
                        ? {}
                        : { cdnBaseUrl: ctx.wechatCdnBaseUrl }),
                      ...(att.encryptQueryParam === undefined
                        ? {}
                        : { encryptQueryParam: att.encryptQueryParam }),
                      ...(att.fullUrl === undefined ? {} : { fullUrl: att.fullUrl }),
                      ...(att.aesKey === undefined ? {} : { aesKey: att.aesKey }),
                      ...(att.filename === undefined ? {} : { filename: att.filename }),
                      fallbackKind: att.kind,
                      fetchImpl: ctx.fetchImpl,
                      signal: dlSignal ?? signal,
                    }),
                }
              : {}),
          }),
        );
        void ctx.bridge.enqueueInbound({
          channelId,
          channelLabel: latestRecord.label,
          platform: "wechat",
          peerId: msg.fromUserId,
          text: msg.text,
          ...(inboundAttachments.length > 0 ? { attachments: inboundAttachments } : {}),
          externalMessageId: msg.messageId,
          ...(latestRecord.assistantId === undefined
            ? {}
            : { assistantId: latestRecord.assistantId }),
          signal,
          onApprovalRequired: async (approval) => {
            await sendWechatTextMessage({
              baseUrl: wechatBaseUrl,
              botToken: token,
              toUserId: msg.fromUserId,
              contextToken: msg.contextToken,
              text: `${formatApprovalPrompt(approval)}\n\n请在 Wanex 桌面端确认是否允许此操作。`,
              fetchImpl: ctx.fetchImpl,
              signal,
            });
          },
          onReply: async (replyText, outboundAttachments) => {
            if (replyText.trim().length > 0) {
              await sendWechatTextMessage({
                baseUrl: wechatBaseUrl,
                botToken: token,
                toUserId: msg.fromUserId,
                contextToken: msg.contextToken,
                text: replyText,
                fetchImpl: ctx.fetchImpl,
                signal,
              });
            }
            if (outboundAttachments && outboundAttachments.length > 0) {
              const unsent: string[] = [];
              for (const att of outboundAttachments) {
                try {
                  await sendWechatMediaMessage({
                    baseUrl: wechatBaseUrl,
                    ...(ctx.wechatCdnBaseUrl === undefined
                      ? {}
                      : { cdnBaseUrl: ctx.wechatCdnBaseUrl }),
                    botToken: token,
                    toUserId: msg.fromUserId,
                    contextToken: msg.contextToken,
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
                await sendWechatTextMessage({
                  baseUrl: wechatBaseUrl,
                  botToken: token,
                  toUserId: msg.fromUserId,
                  contextToken: msg.contextToken,
                  text: formatUnsentAttachmentsNotice(unsent),
                  fetchImpl: ctx.fetchImpl,
                  signal,
                }).catch(() => {});
              }
            }
          },
        });
      }
    } catch (error) {
      if (signal.aborted) return;
      if (error instanceof WechatSessionExpiredError) {
        rt.state = "error";
        rt.errorCode = "session_expired";
        rt.errorMessage = error.message;
        return;
      }
      rt.state = "reconnecting";
      rt.errorCode = "network_error";
      rt.errorMessage = error instanceof Error ? error.message : "WeChat connection interrupted.";
      await sleepAbortable(retryDelay, signal);
      retryDelay = Math.min(retryDelay * 2, MAX_RETRY_MS);
    }
  }
}

export async function runTelegramLoop(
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
    const token = await ctx.resolveRawSecret(record);
    if (!token) {
      rt.state = "error";
      rt.errorCode = "auth_invalid";
      rt.errorMessage = "Telegram bot token is unavailable.";
      return;
    }
    try {
      if (!ctx.telegramCommandsSynced.has(channelId)) {
        ctx.telegramCommandsSynced.add(channelId);
        void setTelegramBotCommands({
          baseUrl: record.baseUrl ?? DEFAULT_TELEGRAM_API_BASE_URL,
          botToken: token,
          commands: TELEGRAM_BOT_COMMANDS,
          fetchImpl: ctx.fetchImpl,
          signal,
        }).catch(() => {});
      }
      const cursor = await ctx.store.readCursor(channelId);
      const result = await pollTelegramUpdates({
        baseUrl: record.baseUrl ?? DEFAULT_TELEGRAM_API_BASE_URL,
        botToken: token,
        ...(cursor?.telegramOffset === undefined ? {} : { offset: cursor.telegramOffset }),
        timeoutSeconds: ctx.telegramPollTimeoutSeconds,
        fetchImpl: ctx.fetchImpl,
        signal,
      });
      if (signal.aborted) return;

      retryDelay = ctx.initialRetryMs;
      rt.state = record.ownerUserId ? "online" : "pairing_owner";
      rt.errorCode = undefined;
      rt.errorMessage = undefined;

      if (result.nextOffset !== undefined) {
        const nextOffset = result.nextOffset;
        await ctx.store.updateCursor(channelId, (prev) => ({
          ...prev,
          telegramOffset: nextOffset,
          updatedAt: ctx.now(),
        }));
      }

      for (const event of result.events) {
        if (signal.aborted) return;
        if (event.kind === "callback_query") {
          await handleTelegramCallback(ctx, channelId, token, event, signal);
        } else {
          await handleTelegramMessage(ctx, channelId, token, event, rt, signal);
        }
      }
    } catch (error) {
      if (signal.aborted) return;
      if (error instanceof TelegramAuthInvalidError) {
        rt.state = "error";
        rt.errorCode = "auth_invalid";
        rt.errorMessage = error.message;
        return;
      }
      if (error instanceof TelegramConflictError) {
        rt.state = "error";
        rt.errorCode = "conflict";
        rt.errorMessage = error.message;
        return;
      }
      rt.state = "reconnecting";
      rt.errorCode = "network_error";
      rt.errorMessage =
        error instanceof Error ? error.message : "Telegram connection interrupted.";
      await sleepAbortable(retryDelay, signal);
      retryDelay = Math.min(retryDelay * 2, MAX_RETRY_MS);
    }
  }
}

async function handleTelegramCallback(
  ctx: ChannelRuntimeContext,
  channelId: string,
  botToken: string,
  query: TelegramCallbackQuery,
  signal: AbortSignal,
): Promise<void> {
  const record = await ctx.store.getRecord(channelId);
  if (!record || !ctx.isPeerAuthorized(record, query.fromUserId)) {
    await answerTelegramCallbackQuery({
      baseUrl: record?.baseUrl ?? DEFAULT_TELEGRAM_API_BASE_URL,
      botToken,
      callbackQueryId: query.callbackQueryId,
      text: "无权执行此操作",
      fetchImpl: ctx.fetchImpl,
      signal,
    }).catch(() => {});
    return;
  }

  const match = /^wanex_apr:(allow|deny):([A-Za-z0-9_-]{8,32})$/.exec(query.data);
  if (!match) {
    await answerTelegramCallbackQuery({
      baseUrl: record.baseUrl ?? DEFAULT_TELEGRAM_API_BASE_URL,
      botToken,
      callbackQueryId: query.callbackQueryId,
      fetchImpl: ctx.fetchImpl,
      signal,
    }).catch(() => {});
    return;
  }

  const decision = match[1] === "allow" ? "approve_once" : "deny";
  const token = match[2]!;
  const resolved = await ctx.bridge.resolveApprovalByToken({
    token,
    channelId,
    decision,
  });
  await answerTelegramCallbackQuery({
    baseUrl: record.baseUrl ?? DEFAULT_TELEGRAM_API_BASE_URL,
    botToken,
    callbackQueryId: query.callbackQueryId,
    text: resolved.message,
    fetchImpl: ctx.fetchImpl,
    signal,
  }).catch(() => {});
  if (query.messageId !== undefined && resolved.ok) {
    await editTelegramMessage({
      baseUrl: record.baseUrl ?? DEFAULT_TELEGRAM_API_BASE_URL,
      botToken,
      chatId: query.chatId,
      messageId: query.messageId,
      text: decision === "approve_once" ? "✓ 已允许该操作，正在继续执行…" : "✕ 已拒绝该操作。",
      clearInlineKeyboard: true,
      fetchImpl: ctx.fetchImpl,
      signal,
    }).catch(() => {});
  }
}

async function handleTelegramMessage(
  ctx: ChannelRuntimeContext,
  channelId: string,
  botToken: string,
  msg: TelegramInboundMessage,
  rt: ChannelRuntimeState,
  signal: AbortSignal,
): Promise<void> {
  const record = await ctx.store.getRecord(channelId);
  if (!record || !record.enabled) return;
  const baseUrl = record.baseUrl ?? DEFAULT_TELEGRAM_API_BASE_URL;

  if (!record.ownerUserId) {
    if (msg.chatType !== "private") return;
    const pairing = ctx.ownerPairingByChannel.get(channelId);
    if (!pairing || pairing.expiresAt <= ctx.now()) {
      ctx.ownerPairingByChannel.delete(channelId);
      return;
    }
    const startMatch = /^\/start(?:\s+(\S+))?$/i.exec(msg.text);
    const tokenCandidate = startMatch?.[1]?.trim();
    const normalizedCode = msg.text.replace(/\s+/g, "");
    let matched = false;
    if (tokenCandidate && safeEqualText(tokenCandidate, pairing.token)) {
      matched = true;
    } else if (/^\d{6}$/.test(normalizedCode)) {
      if (safeEqualText(normalizedCode, pairing.code)) {
        matched = true;
      } else {
        pairing.remainingCodeAttempts -= 1;
        if (pairing.remainingCodeAttempts <= 0) {
          ctx.ownerPairingByChannel.delete(channelId);
        }
      }
    }
    if (!matched) return;

    ctx.ownerPairingByChannel.delete(channelId);
    const at = ctx.now();
    await ctx.store.mutateRecords((records) =>
      records.map((item) =>
        item.channelId === channelId
          ? {
              ...item,
              ownerUserId: msg.fromUserId,
              ownerChatId: msg.chatId,
              ownerLabel: msg.fromLabel,
              updatedAt: at,
              lastActivityAt: at,
            }
          : item,
      ),
    );
    rt.state = "online";
    rt.errorCode = undefined;
    rt.errorMessage = undefined;
    ctx.notifyOwnerPairingWaiters(channelId);
    await sendTelegramMessage({
      baseUrl,
      botToken,
      chatId: msg.chatId,
      text: "绑定成功，现在可以直接在这里与 Wanex 对话。发送 /new 可开启新对话。",
      fetchImpl: ctx.fetchImpl,
      signal,
    }).catch(() => {});
    return;
  }

  if (!ctx.isPeerAuthorized(record, msg.fromUserId)) return;

  let promptText = msg.text;
  const hasMedia = (msg.attachments?.length ?? 0) > 0;
  if (msg.chatType !== "private") {
    if (!record.allowGroups || !record.botUsername) return;
    const mentionRegex = new RegExp(`@${escapeRegex(record.botUsername)}\\b`, "i");
    if (!mentionRegex.test(promptText)) return;
    promptText = promptText.replace(mentionRegex, "").trim();
    if (promptText.length === 0 && !hasMedia) return;
  } else if (!hasMedia && /^\/start(?:\s.*)?$/i.test(promptText)) {
    await sendTelegramMessage({
      baseUrl,
      botToken,
      chatId: msg.chatId,
      text: "Wanex 已就绪，直接发送文字、图片、语音或文件即可开始对话。发送 /new 可开启新对话，发送 /help 查看全部指令。",
      fetchImpl: ctx.fetchImpl,
      signal,
    }).catch(() => {});
    return;
  }

  await ctx.touchLastActivity(channelId);

  const inboundAttachments: ChannelInboundAttachment[] = (msg.attachments ?? []).map((att) => ({
    kind: att.kind,
    ...(att.filename === undefined ? {} : { filename: att.filename }),
    ...(att.mediaType === undefined ? {} : { mediaType: att.mediaType }),
    ...(att.sizeBytes === undefined ? {} : { sizeBytes: att.sizeBytes }),
    download: (dlSignal?: AbortSignal) =>
      downloadTelegramFile({
        baseUrl,
        botToken,
        fileId: att.fileId,
        ...(att.filename === undefined ? {} : { filename: att.filename }),
        ...(att.mediaType === undefined ? {} : { mediaType: att.mediaType }),
        fallbackKind: att.kind,
        fetchImpl: ctx.fetchImpl,
        signal: dlSignal ?? signal,
      }),
  }));

  let streamMessageId: number | undefined;
  let lastSentStreamText = "";

  void ctx.bridge.enqueueInbound({
    channelId,
    channelLabel: record.label,
    platform: "telegram",
    peerId: msg.chatId,
    text: promptText,
    ...(inboundAttachments.length > 0 ? { attachments: inboundAttachments } : {}),
    externalMessageId: String(msg.messageId || msg.updateId),
    ...(record.assistantId === undefined ? {} : { assistantId: record.assistantId }),
    signal,
    onTyping: async () => {
      await sendTelegramChatAction({
        baseUrl,
        botToken,
        chatId: msg.chatId,
        action: "typing",
        fetchImpl: ctx.fetchImpl,
        signal,
      }).catch(() => {});
    },
    onStreamText: async (text) => {
      const preview = text.trim();
      if (preview.length === 0 || preview === lastSentStreamText) return;
      lastSentStreamText = preview;
      if (streamMessageId === undefined) {
        const sent = await sendTelegramMessage({
          baseUrl,
          botToken,
          chatId: msg.chatId,
          text: preview,
          ...(msg.messageId ? { replyToMessageId: msg.messageId } : {}),
          fetchImpl: ctx.fetchImpl,
          signal,
        }).catch(() => undefined);
        if (sent?.messageId !== undefined) streamMessageId = sent.messageId;
      } else {
        await editTelegramMessage({
          baseUrl,
          botToken,
          chatId: msg.chatId,
          messageId: streamMessageId,
          text: preview,
          fetchImpl: ctx.fetchImpl,
          signal,
        }).catch(() => {});
      }
    },
    onApprovalRequired: async (approval) => {
      await sendTelegramMessage({
        baseUrl,
        botToken,
        chatId: msg.chatId,
        text: formatApprovalPrompt(approval),
        inlineKeyboard: [
          [
            { text: "允许一次", callback_data: `wanex_apr:allow:${approval.token}` },
            { text: "拒绝", callback_data: `wanex_apr:deny:${approval.token}` },
          ],
        ],
        fetchImpl: ctx.fetchImpl,
        signal,
      });
    },
    onReply: async (replyText, outboundAttachments) => {
      if (replyText.trim().length > 0) {
        if (streamMessageId !== undefined && replyText.length <= 4_000) {
          if (replyText !== lastSentStreamText) {
            await editTelegramMessage({
              baseUrl,
              botToken,
              chatId: msg.chatId,
              messageId: streamMessageId,
              text: replyText,
              fetchImpl: ctx.fetchImpl,
              signal,
            }).catch(async () => {
              await sendTelegramMessage({
                baseUrl,
                botToken,
                chatId: msg.chatId,
                text: replyText,
                fetchImpl: ctx.fetchImpl,
                signal,
              });
            });
          }
        } else {
          await sendTelegramMessage({
            baseUrl,
            botToken,
            chatId: msg.chatId,
            text: replyText,
            ...(msg.messageId ? { replyToMessageId: msg.messageId } : {}),
            fetchImpl: ctx.fetchImpl,
            signal,
          });
        }
      }
      if (outboundAttachments && outboundAttachments.length > 0) {
        const unsent: string[] = [];
        for (const att of outboundAttachments) {
          await sendTelegramChatAction({
            baseUrl,
            botToken,
            chatId: msg.chatId,
            action: att.kind === "image" ? "upload_photo" : "upload_document",
            fetchImpl: ctx.fetchImpl,
            signal,
          }).catch(() => {});
          try {
            await sendTelegramMedia({
              baseUrl,
              botToken,
              chatId: msg.chatId,
              kind: att.kind,
              content: att.content,
              mediaType: att.mediaType,
              filename: att.filename,
              ...(msg.messageId ? { replyToMessageId: msg.messageId } : {}),
              fetchImpl: ctx.fetchImpl,
              signal,
            });
          } catch {
            unsent.push(att.filename);
          }
        }
        if (unsent.length > 0) {
          await sendTelegramMessage({
            baseUrl,
            botToken,
            chatId: msg.chatId,
            text: formatUnsentAttachmentsNotice(unsent),
            fetchImpl: ctx.fetchImpl,
            signal,
          }).catch(() => {});
        }
      }
    },
  });
}
