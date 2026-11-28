import {
  DEFAULT_DINGTALK_API_BASE_URL,
  DingTalkAuthInvalidError,
  sendDingTalkProactiveMessage,
} from "./adapters/dingtalk.js";
import {
  FeishuAuthInvalidError,
  resolveFeishuBaseUrl,
  sendFeishuTextMessage,
} from "./adapters/feishu.js";
import {
  DEFAULT_TELEGRAM_API_BASE_URL,
  sendTelegramMessage,
  TelegramAuthInvalidError,
} from "./adapters/telegram.js";
import {
  DEFAULT_WECHAT_ILINK_BASE_URL,
  sendWechatTextMessage,
  WechatSessionExpiredError,
} from "./adapters/wechat-ilink.js";
import { decodeLocalScheduleOccurrenceEntry } from "../schedule/codec.js";
import { isLocalScheduleId, localScheduleOccurrencePrefix } from "../schedule/identity.js";
import {
  LocalChannelError,
  type ChannelTestResult,
  type ScheduleChannelPushBinding,
  type ScheduleTurnTerminalNotice,
} from "./model.js";
import type { ChannelRuntimeContext } from "./runtime-context.js";

export async function deliverProactiveText(
  ctx: ChannelRuntimeContext,
  channelId: string,
  text: string,
  isTest = false,
): Promise<ChannelTestResult> {
  const record = await ctx.store.getRecord(channelId);
  if (!record) {
    throw new LocalChannelError(404, "channel_not_found", "Channel not found.");
  }

  if (record.platform === "telegram") {
    const token = await ctx.resolveRawSecret(record);
    if (!token) throw new LocalChannelError(400, "auth_invalid", "Saved channel credential is missing.");
    const chatId = record.ownerChatId ?? record.ownerUserId;
    if (!chatId) {
      throw new LocalChannelError(
        400,
        "owner_not_bound",
        "Scan the binding QR code in Telegram first to link your account.",
      );
    }
    try {
      await sendTelegramMessage({
        baseUrl: record.baseUrl ?? DEFAULT_TELEGRAM_API_BASE_URL,
        botToken: token,
        chatId,
        text,
        fetchImpl: ctx.fetchImpl,
      });
    } catch (error) {
      throw new LocalChannelError(
        502,
        error instanceof TelegramAuthInvalidError ? "auth_invalid" : "network_error",
        error instanceof Error ? error.message : "Could not send message.",
      );
    }
    return {
      ok: true,
      delivered: true,
      message: isTest ? "测试消息已发送到你的 Telegram。" : "已推送到你的 Telegram。",
    };
  }

  if (record.platform === "wechat") {
    const token = await ctx.resolveRawSecret(record);
    if (!token) throw new LocalChannelError(400, "auth_invalid", "Saved channel credential is missing.");
    const cursor = await ctx.store.readCursor(record.channelId);
    const targetUserId = record.ownerUserId;
    const contextToken =
      targetUserId !== undefined ? cursor?.wechatContextTokens?.[targetUserId] : undefined;
    if (!targetUserId || !contextToken) {
      return {
        ok: true,
        delivered: false,
        message: "请先在微信中向机器人发送一条任意消息，即可开始双向对话。",
      };
    }
    try {
      await sendWechatTextMessage({
        baseUrl: record.baseUrl ?? DEFAULT_WECHAT_ILINK_BASE_URL,
        botToken: token,
        toUserId: targetUserId,
        contextToken,
        text,
        fetchImpl: ctx.fetchImpl,
      });
    } catch (error) {
      if (error instanceof WechatSessionExpiredError) {
        const rt = ctx.runtimeFor(record.channelId, record.enabled, true);
        rt.state = "error";
        rt.errorCode = "session_expired";
        rt.errorMessage = error.message;
        throw new LocalChannelError(400, "session_expired", error.message);
      }
      throw new LocalChannelError(
        502,
        "network_error",
        error instanceof Error ? error.message : "Could not send WeChat message.",
      );
    }
    return {
      ok: true,
      delivered: true,
      message: isTest ? "测试消息已发送到你的微信。" : "已推送到你的微信。",
    };
  }

  if (record.platform === "feishu") {
    const creds = await ctx.resolvePairSecret(record);
    if (!creds) throw new LocalChannelError(400, "auth_invalid", "Saved Feishu credentials are missing.");
    const targetId = record.ownerChatId ?? record.ownerUserId;
    if (!targetId) {
      throw new LocalChannelError(400, "owner_not_bound", "请先向飞书机器人发送配对码完成绑定。");
    }
    try {
      const token = await ctx.getFeishuToken(record, creds);
      await sendFeishuTextMessage({
        baseUrl: resolveFeishuBaseUrl(record.domain, record.baseUrl),
        tenantAccessToken: token,
        receiveIdType: record.ownerChatId ? "chat_id" : "open_id",
        receiveId: targetId,
        text,
        fetchImpl: ctx.fetchImpl,
      });
    } catch (error) {
      throw new LocalChannelError(
        502,
        error instanceof FeishuAuthInvalidError ? "auth_invalid" : "network_error",
        error instanceof Error ? error.message : "Could not send Feishu message.",
      );
    }
    return {
      ok: true,
      delivered: true,
      message: isTest ? "测试消息已发送到你的飞书。" : "已推送到你的飞书。",
    };
  }

  if (record.platform === "wecom") {
    const chatId = record.ownerChatId ?? record.ownerUserId;
    if (!chatId) {
      throw new LocalChannelError(400, "owner_not_bound", "请先向企业微信机器人发送配对码完成绑定。");
    }
    const live = ctx.wecomLiveHandles.get(record.channelId);
    if (!live) {
      throw new LocalChannelError(503, "network_error", "企业微信长连接尚未就绪，请稍后重试。");
    }
    live.sendProactiveMarkdown(chatId, text);
    return {
      ok: true,
      delivered: true,
      message: isTest ? "测试消息已发送到你的企业微信。" : "已推送到你的企业微信。",
    };
  }

  if (record.platform === "dingtalk") {
    const creds = await ctx.resolvePairSecret(record);
    if (!creds) throw new LocalChannelError(400, "auth_invalid", "Saved DingTalk credentials are missing.");
    if (!record.ownerUserId) {
      throw new LocalChannelError(400, "owner_not_bound", "请先向钉钉机器人发送配对码完成绑定。");
    }
    if (!record.robotCode) {
      return {
        ok: true,
        delivered: false,
        message: "请直接在钉钉中向机器人发送任意消息测试双向对话。",
      };
    }
    try {
      await sendDingTalkProactiveMessage({
        baseUrl: record.baseUrl ?? DEFAULT_DINGTALK_API_BASE_URL,
        clientId: creds.id,
        clientSecret: creds.secret,
        robotCode: record.robotCode,
        userId: record.ownerUserId,
        text,
        fetchImpl: ctx.fetchImpl,
      });
    } catch (error) {
      throw new LocalChannelError(
        502,
        error instanceof DingTalkAuthInvalidError ? "auth_invalid" : "network_error",
        error instanceof Error ? error.message : "Could not send DingTalk message.",
      );
    }
    return {
      ok: true,
      delivered: true,
      message: isTest ? "测试消息已发送到你的钉钉。" : "已推送到你的钉钉。",
    };
  }

  // QQ Official Bot relies primarily on passive msg_id replies.
  return {
    ok: true,
    delivered: false,
    message: "QQ 机器人采用被动回复机制，请直接在 QQ 中向机器人发送一条消息测试。",
  };
}

export async function findMatchedScheduleBinding(
  ctx: ChannelRuntimeContext,
  bindings: readonly ScheduleChannelPushBinding[],
  notice: ScheduleTurnTerminalNotice,
): Promise<{ readonly scheduleId: string; readonly title?: string } | undefined> {
  if (ctx.storage.listConfigEntries) {
    for (const binding of bindings) {
      if (!isLocalScheduleId(binding.scheduleId)) continue;
      try {
        const prefix = localScheduleOccurrencePrefix(binding.scheduleId);
        let afterKey: string | undefined;
        for (let page = 0; page < 20; page += 1) {
          const entries = await ctx.storage.listConfigEntries({
            prefix,
            ...(afterKey === undefined ? {} : { afterKey }),
            limit: 200,
          });
          for (const entry of entries) {
            try {
              const occ = decodeLocalScheduleOccurrenceEntry(entry);
              if (occ.record.execution.turnId === notice.turnId) {
                return {
                  scheduleId: binding.scheduleId,
                  ...(occ.record.definition.title === undefined
                    ? {}
                    : { title: occ.record.definition.title }),
                };
              }
            } catch {
              // Ignore malformed occurrence entries.
            }
          }
          if (entries.length < 200) break;
          afterKey = entries.at(-1)?.key;
          if (afterKey === undefined) break;
        }
      } catch {
        // Ignore storage read failure for a single schedule and continue scanning.
      }
    }
  }
  return undefined;
}

export async function readScheduledTurnReply(
  ctx: ChannelRuntimeContext,
  sessionId: string,
  turnId: string,
): Promise<string> {
  if (!ctx.storage.listSessionMessages) return "";
  try {
    const messages = await ctx.storage.listSessionMessages({
      sessionId,
      turnIds: [turnId],
      limit: 20,
    });
    const assistantMessages = messages.filter(
      (msg) => msg.role === "assistant" && msg.turnId === turnId,
    );
    const finalAnswers = assistantMessages.filter((msg) => msg.outputPhase === "final_answer");
    const selected = finalAnswers.length > 0 ? finalAnswers : assistantMessages;
    const chunks: string[] = [];
    for (const msg of selected) {
      const partTexts: string[] = [];
      for (const part of msg.content) {
        if (
          part.type === "text" &&
          part.visibility !== "internal" &&
          part.visibility !== "provider_replay_only" &&
          part.text.trim().length > 0
        ) {
          partTexts.push(part.text.trim());
        }
      }
      if (partTexts.length > 0) {
        chunks.push(partTexts.join("\n\n"));
      }
    }
    return chunks.join("\n\n").trim();
  } catch {
    return "";
  }
}
