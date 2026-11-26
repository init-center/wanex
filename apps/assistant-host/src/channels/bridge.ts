import { randomBytes, randomUUID } from "node:crypto";
import type {
  ConversationApprovalDecision,
  ConversationApprovalItem,
  ConversationOperationReadModel,
  ConversationResourcePart,
  Shell,
} from "@wanex/assistant";
import {
  LocalAudioTranscriptionError,
  type LocalAudioTranscriptionPort,
} from "../provider/audio-transcription.js";
import {
  ChannelMediaLimitError,
  MAX_CHANNEL_INBOUND_ATTACHMENTS,
  MAX_CHANNEL_OUTBOUND_ATTACHMENTS,
  extractTextDocumentFallback,
  inferDefaultFilename,
  inferMediaType,
  inferResourceKindFromMediaType,
  readVerifiedResourceBytes,
  sanitizeFilename,
  type ChannelInboundAttachment,
  type ChannelOutboundAttachment,
} from "./media.js";
import type { ChannelPlatform } from "./model.js";
import type { LocalChannelStore } from "./store.js";

const DEFAULT_WAIT_TIMEOUT_MS = 10 * 60 * 1_000;
const TYPING_KEEPALIVE_INTERVAL_MS = 4_500;
const STREAM_THROTTLE_MS = 900;

const INTERNAL_CARD_MEDIA_TYPES = new Set([
  "application/vnd.a2ui+json",
  "application/vnd.wanex.mcp-app+json",
]);

export type ChannelBridgeShell = Pick<
  Shell,
  | "events"
  | "submitConversationOperation"
  | "readTrackedConversationOperation"
  | "resolveTrackedConversationApproval"
> &
  Partial<
    Pick<
      Shell,
      | "cancelTrackedConversationOperation"
      | "trustedResources"
      | "assistants"
      | "modelEndpoints"
    >
  >;

export type ChannelBridgeAudioPort = Pick<
  LocalAudioTranscriptionPort,
  "readConfig" | "transcribeAudio"
>;

export interface PendingChannelApproval {
  readonly token: string;
  readonly channelId: string;
  readonly peerId: string;
  readonly sessionId: string;
  readonly operationId: string;
  readonly approvalId: string;
  readonly approvalRevision: number;
  readonly toolTitle: string;
  readonly summary: string;
}

export interface HandleInboundTurnRequest {
  readonly channelId: string;
  readonly channelLabel?: string;
  readonly platform?: ChannelPlatform;
  readonly peerId: string;
  readonly text: string;
  readonly attachments?: readonly ChannelInboundAttachment[];
  readonly externalMessageId: string;
  readonly assistantId?: string;
  readonly signal: AbortSignal;
  readonly onTyping?: () => Promise<void> | void;
  readonly onStreamText?: (text: string) => Promise<void> | void;
  readonly onApprovalRequired?: (approval: PendingChannelApproval) => Promise<void> | void;
  readonly onReply: (
    text: string,
    attachments?: readonly ChannelOutboundAttachment[],
  ) => Promise<void>;
}

interface ActivePeerOperation {
  readonly sessionId: string;
  readonly operationId: string;
}

interface IngestedInboundResource {
  readonly resourceId: string;
  readonly kind: "image" | "audio" | "video" | "document" | "file";
  readonly mediaType: string;
  readonly filename: string;
  readonly textFallback?: string;
}

export class ChannelTurnBridge {
  readonly #shell: ChannelBridgeShell;
  readonly #store: LocalChannelStore;
  readonly #audioTranscription?: ChannelBridgeAudioPort;
  readonly #peerQueues = new Map<string, Promise<void>>();
  readonly #activeOperations = new Map<string, ActivePeerOperation>();
  readonly #pendingApprovals = new Map<string, PendingChannelApproval>();
  readonly #waitTimeoutMs: number;

  constructor(options: {
    readonly shell: ChannelBridgeShell;
    readonly store: LocalChannelStore;
    readonly audioTranscription?: ChannelBridgeAudioPort;
    readonly waitTimeoutMs?: number;
  }) {
    this.#shell = options.shell;
    this.#store = options.store;
    if (options.audioTranscription !== undefined) {
      this.#audioTranscription = options.audioTranscription;
    }
    this.#waitTimeoutMs = options.waitTimeoutMs ?? DEFAULT_WAIT_TIMEOUT_MS;
  }

  enqueueInbound(request: HandleInboundTurnRequest): Promise<void> {
    const trimmed = request.text.trim();
    const hasAttachments = (request.attachments?.length ?? 0) > 0;

    // Out-of-band immediate control commands bypass #peerQueues so /stop and /status
    // respond immediately even while a long-running turn is active.
    if (!hasAttachments && trimmed.length > 0) {
      if (/^\/help(?:@\S+)?$/i.test(trimmed)) {
        return request.onReply(formatChannelHelpText()).catch(() => {});
      }
      if (/^\/(?:stop|cancel)(?:@\S+)?$/i.test(trimmed)) {
        return this.#handleStopCommand(request).catch(() => {});
      }
      if (/^\/status(?:@\S+)?$/i.test(trimmed)) {
        return this.#handleStatusCommand(request).catch(() => {});
      }
      const assistantMatch = /^\/assistants?(?:@\S+)?(?:\s+([\s\S]+))?$/i.exec(trimmed);
      if (assistantMatch) {
        const arg = assistantMatch[1]?.trim() ?? "";
        return this.#handleAssistantCommand(request, arg).catch(() => {});
      }
    }

    const queueKey = `${request.channelId}:${request.peerId}`;
    const prev = this.#peerQueues.get(queueKey) ?? Promise.resolve();
    const next = prev
      .catch(() => {})
      .then(async () => {
        if (request.signal.aborted) return;
        await this.#executeTurn(request);
      })
      .finally(() => {
        if (this.#peerQueues.get(queueKey) === next) {
          this.#peerQueues.delete(queueKey);
        }
      });
    this.#peerQueues.set(queueKey, next);
    return next;
  }

  getPendingApproval(token: string): PendingChannelApproval | undefined {
    return this.#pendingApprovals.get(token);
  }

  async resolveApprovalByToken(options: {
    readonly token: string;
    readonly channelId: string;
    readonly decision: ConversationApprovalDecision;
  }): Promise<{ readonly ok: boolean; readonly message: string }> {
    const pending = this.#pendingApprovals.get(options.token);
    if (!pending || pending.channelId !== options.channelId) {
      return { ok: false, message: "该操作确认已过期或已处理。" };
    }
    this.#pendingApprovals.delete(options.token);
    const result = await this.#shell.resolveTrackedConversationApproval({
      sessionId: pending.sessionId,
      approvalId: pending.approvalId,
      expectedApprovalRevision: pending.approvalRevision,
      decision: options.decision,
      reason:
        options.decision === "approve_once"
          ? "Approved by bound channel owner."
          : "Denied by bound channel owner.",
      idempotencyKey: `ch-apr:${pending.approvalId}:${pending.approvalRevision}:${options.decision}`,
    });
    if (result.kind === "assistant.conversation-operation.rejected") {
      return { ok: false, message: result.message || "该操作确认已失效。" };
    }
    return {
      ok: true,
      message: options.decision === "approve_once" ? "已允许继续执行。" : "已拒绝该操作。",
    };
  }

  async resetPeerSession(channelId: string, peerId: string): Promise<void> {
    await this.#store.deleteRoute(channelId, peerId);
  }

  clearChannelApprovals(channelId: string): void {
    for (const [token, pending] of this.#pendingApprovals) {
      if (pending.channelId === channelId) {
        this.#pendingApprovals.delete(token);
      }
    }
    for (const key of this.#activeOperations.keys()) {
      if (key.startsWith(`${channelId}:`)) {
        this.#activeOperations.delete(key);
      }
    }
  }

  async #handleStopCommand(request: HandleInboundTurnRequest): Promise<void> {
    const queueKey = `${request.channelId}:${request.peerId}`;
    let target = this.#activeOperations.get(queueKey);
    if (!target) {
      const sessionId = await this.#store.readRoute(request.channelId, request.peerId);
      if (sessionId) {
        const tracked = await this.#shell
          .readTrackedConversationOperation({ sessionId })
          .catch(() => undefined);
        if (
          tracked?.kind === "assistant.conversation-operation.found" &&
          !tracked.operation.capabilities.terminal
        ) {
          target = {
            sessionId: tracked.operation.sessionId,
            operationId: tracked.operation.operationId,
          };
        }
      }
    }
    if (!target) {
      await request.onReply("当前没有正在进行的对话。");
      return;
    }
    if (!this.#shell.cancelTrackedConversationOperation) {
      await request.onReply("当前环境不支持远程取消操作。");
      return;
    }
    const cancelled = await this.#shell.cancelTrackedConversationOperation({
      sessionId: target.sessionId,
      operationId: target.operationId,
      reason: "Cancelled by user via IM channel /stop command.",
    });
    if (cancelled.status === "cancelled" || cancelled.status === "cancel_requested") {
      await request.onReply("已请求停止当前回复。");
      return;
    }
    await request.onReply("当前对话已结束或无法取消。");
  }

  async #handleStatusCommand(request: HandleInboundTurnRequest): Promise<void> {
    const queueKey = `${request.channelId}:${request.peerId}`;
    const route = await this.#store.readRouteRecord(request.channelId, request.peerId);
    const active = this.#activeOperations.get(queueKey);
    const effectiveAssistantId = route?.assistantId ?? request.assistantId;

    let assistantLabel = "默认助手";
    if (effectiveAssistantId && this.#shell.assistants) {
      const library = await this.#shell.assistants.list().catch(() => undefined);
      const found = library?.assistants.find((a) => a.id === effectiveAssistantId);
      assistantLabel = found ? found.name : effectiveAssistantId;
    } else if (effectiveAssistantId) {
      assistantLabel = effectiveAssistantId;
    }

    let modelLabel = "未配置";
    if (this.#shell.modelEndpoints) {
      const list = await this.#shell.modelEndpoints.listModelEndpoints().catch(() => undefined);
      const activeEndpoint = list?.endpoints.find(
        (item) => item.id === list.activeEndpointId && item.active,
      );
      if (activeEndpoint) {
        modelLabel = activeEndpoint.connection.providerId
          ? `${activeEndpoint.model.id} (${activeEndpoint.connection.providerId})`
          : activeEndpoint.model.id;
      }
    }

    let voiceLabel = "未配置";
    if (this.#audioTranscription) {
      const voiceSnap = await this.#audioTranscription.readConfig().catch(() => undefined);
      if (voiceSnap?.readiness.ready) {
        voiceLabel = voiceSnap.readiness.modelId
          ? `已就绪（${voiceSnap.readiness.modelId}）`
          : "已就绪";
      }
    }

    const sessionStatus = active
      ? "正在回复中（可发送 /stop 停止）"
      : route?.sessionId
        ? "会话进行中（可发送 /new 重置）"
        : "尚未开始对话";

    const lines = [
      `频道：${request.channelLabel ?? request.platform ?? request.channelId}`,
      `当前助手：${assistantLabel}`,
      `当前模型：${modelLabel}`,
      `语音转写：${voiceLabel}`,
      `对话状态：${sessionStatus}`,
    ];
    await request.onReply(lines.join("\n"));
  }

  async #handleAssistantCommand(
    request: HandleInboundTurnRequest,
    arg: string,
  ): Promise<void> {
    const library = this.#shell.assistants
      ? await this.#shell.assistants.list().catch(() => undefined)
      : undefined;
    const activeAssistants = (library?.assistants ?? []).filter((item) => !item.archived);
    const route = await this.#store.readRouteRecord(request.channelId, request.peerId);
    const currentAssistantId = route?.assistantId ?? request.assistantId;

    if (arg.length === 0) {
      const lines = ["可用助手列表："];
      lines.push(`0. 默认助手${currentAssistantId === undefined ? "（当前）" : ""}`);
      activeAssistants.forEach((assistant, index) => {
        const mark = assistant.id === currentAssistantId ? "（当前）" : "";
        const desc = assistant.description.trim();
        lines.push(`${index + 1}. ${assistant.name}${mark}${desc ? ` — ${desc}` : ""}`);
      });
      lines.push("");
      lines.push("发送「/assistant 编号或名称」切换助手，例如 /assistant 1 或 /assistant default。");
      await request.onReply(lines.join("\n"));
      return;
    }

    const lower = arg.toLowerCase();
    if (lower === "0" || lower === "default" || lower === "默认" || lower === "reset") {
      await this.#store.setPeerAssistant(request.channelId, request.peerId, undefined);
      await request.onReply("已恢复使用默认助手，接下来的对话将开启新会话并使用默认助手。");
      return;
    }

    let matched = activeAssistants.find((item) => item.id === arg);
    if (!matched && /^\d+$/.test(arg)) {
      const idx = Number(arg);
      if (idx >= 1 && idx <= activeAssistants.length) {
        matched = activeAssistants[idx - 1];
      }
    }
    if (!matched) {
      matched = activeAssistants.find((item) => item.name.toLowerCase() === lower);
    }
    if (!matched) {
      const partials = activeAssistants.filter((item) =>
        item.name.toLowerCase().includes(lower),
      );
      if (partials.length === 1) {
        matched = partials[0];
      }
    }
    if (!matched) {
      await request.onReply(`未找到助手「${arg}」，发送 /assistant 查看可用列表。`);
      return;
    }

    await this.#store.setPeerAssistant(request.channelId, request.peerId, matched.id);
    await request.onReply(
      `已切换助手为「${matched.name}」，接下来的对话将开启新会话并使用该助手。`,
    );
  }

  async #executeTurn(request: HandleInboundTurnRequest): Promise<void> {
    const trimmed = request.text.trim();
    const hasAttachments = (request.attachments?.length ?? 0) > 0;
    if (trimmed.length === 0 && !hasAttachments) return;

    const resetMatch = /^\/(?:new|reset)(?:@\S+)?(?:\s+([\s\S]+))?$/i.exec(trimmed);
    if (resetMatch) {
      await this.#store.deleteRoute(request.channelId, request.peerId);
      const trailingPrompt = resetMatch[1]?.trim() ?? "";
      if (trailingPrompt.length === 0 && !hasAttachments) {
        await request.onReply("已开启新对话，请直接发送你的问题、图片、语音或文件。");
        return;
      }
      await this.#runPrompt({ ...request, text: trailingPrompt });
      return;
    }

    await this.#runPrompt(request);
  }

  async #runPrompt(request: HandleInboundTurnRequest): Promise<void> {
    void Promise.resolve(request.onTyping?.()).catch(() => {});

    const prepared = await this.#prepareInboundPayload(request);
    if (request.signal.aborted) return;

    if (prepared.promptText.length === 0 && prepared.resources.length === 0) {
      if (prepared.notices.length > 0) {
        await request.onReply(prepared.notices.join("\n"));
      }
      return;
    }

    const route = await this.#store.readRouteRecord(request.channelId, request.peerId);
    let existingSessionId = route?.sessionId;
    const effectiveAssistantId = route?.assistantId ?? request.assistantId;
    const idempotencyKey = `ch:${request.channelId}:${request.externalMessageId}:${randomUUID().slice(0, 8)}`;
    const resourceIds = prepared.resources.map((item) => item.resourceId);

    const submitTurn = async (params: {
      readonly text: string;
      readonly sessionId?: string;
      readonly attachmentResourceIds?: readonly string[];
      readonly keySuffix?: string;
    }) => {
      return await this.#shell.submitConversationOperation({
        text: params.text,
        ...(params.sessionId === undefined
          ? { createNewSession: true }
          : { sessionId: params.sessionId }),
        preserveSelection: true,
        ...(params.sessionId === undefined && effectiveAssistantId !== undefined
          ? { assistantId: effectiveAssistantId }
          : {}),
        ...(params.attachmentResourceIds && params.attachmentResourceIds.length > 0
          ? { attachmentResourceIds: params.attachmentResourceIds }
          : {}),
        principalId: `channel:${request.channelId}:${request.peerId}`,
        idempotencyKey: params.keySuffix ? `${idempotencyKey}:${params.keySuffix}` : idempotencyKey,
      });
    };

    let activeText = prepared.promptText;
    let activeResourceIds = resourceIds;
    let submission = await submitTurn({
      text: activeText,
      ...(existingSessionId === undefined ? {} : { sessionId: existingSessionId }),
      ...(activeResourceIds.length > 0 ? { attachmentResourceIds: activeResourceIds } : {}),
    });

    if (
      submission.kind === "assistant.conversation-operation.rejected" &&
      existingSessionId !== undefined &&
      submission.reason === "no_session"
    ) {
      await this.#store.deleteRoute(request.channelId, request.peerId);
      existingSessionId = undefined;
      submission = await submitTurn({
        text: activeText,
        ...(activeResourceIds.length > 0 ? { attachmentResourceIds: activeResourceIds } : {}),
        keySuffix: "fresh",
      });
    }

    // If the active model doesn't declare document modality, gracefully inline bounded UTF-8 text files.
    if (
      submission.kind === "assistant.conversation-operation.rejected" &&
      submission.reason === "unsupported_attachment" &&
      prepared.resources.length > 0 &&
      prepared.resources.every((item) => item.textFallback !== undefined)
    ) {
      const inlinedBlocks = prepared.resources.map(
        (item) => `[附件：${item.filename}]\n\`\`\`\n${item.textFallback!}\n\`\`\``,
      );
      activeText = [activeText, ...inlinedBlocks].filter((part) => part.trim().length > 0).join("\n\n");
      activeResourceIds = [];
      submission = await submitTurn({
        text: activeText,
        ...(existingSessionId === undefined ? {} : { sessionId: existingSessionId }),
        keySuffix: "text-inline",
      });
    }

    if (submission.kind === "assistant.conversation-operation.rejected") {
      await request.onReply(formatRejectedMessage(submission.reason, submission.message));
      return;
    }

    const operation = submission.operation;
    await this.#store.saveRoute(request.channelId, request.peerId, operation.sessionId);

    const queueKey = `${request.channelId}:${request.peerId}`;
    this.#activeOperations.set(queueKey, {
      sessionId: operation.sessionId,
      operationId: operation.operationId,
    });

    let finalOperation: ConversationOperationReadModel;
    try {
      finalOperation = await this.#awaitOperationCompletion({
        channelId: request.channelId,
        peerId: request.peerId,
        initial: operation,
        signal: request.signal,
        ...(request.onTyping === undefined ? {} : { onTyping: request.onTyping }),
        ...(request.onStreamText === undefined ? {} : { onStreamText: request.onStreamText }),
        ...(request.onApprovalRequired === undefined
          ? {}
          : { onApprovalRequired: request.onApprovalRequired }),
      });
    } finally {
      const currentActive = this.#activeOperations.get(queueKey);
      if (currentActive?.operationId === operation.operationId) {
        this.#activeOperations.delete(queueKey);
      }
    }

    if (request.signal.aborted) return;

    const replyText = extractFinalReplyText(finalOperation);
    const outboundAttachments = await this.#loadOutboundAttachments(finalOperation, request.signal);
    const prefixNotice =
      prepared.notices.length > 0 ? `${prepared.notices.join("\n")}\n\n` : "";
    const finalReply = replyText.length > 0 ? `${prefixNotice}${replyText}` : prefixNotice.trim();

    if (finalReply.length > 0 || outboundAttachments.length > 0) {
      await request.onReply(
        finalReply,
        outboundAttachments.length > 0 ? outboundAttachments : undefined,
      );
    }
  }

  async #prepareInboundPayload(request: HandleInboundTurnRequest): Promise<{
    readonly promptText: string;
    readonly resources: readonly IngestedInboundResource[];
    readonly notices: readonly string[];
  }> {
    const rawAttachments = (request.attachments ?? []).slice(0, MAX_CHANNEL_INBOUND_ATTACHMENTS);
    const notices: string[] = [];
    if ((request.attachments?.length ?? 0) > MAX_CHANNEL_INBOUND_ATTACHMENTS) {
      notices.push(`单条消息最多处理 ${MAX_CHANNEL_INBOUND_ATTACHMENTS} 个附件，多余部分已跳过。`);
    }

    const voiceTranscripts: string[] = [];
    const resources: IngestedInboundResource[] = [];

    for (const att of rawAttachments) {
      if (request.signal.aborted) break;

      if (att.kind === "audio") {
        const preText = att.preTranscribedText?.trim();
        if (preText && preText.length > 0) {
          voiceTranscripts.push(preText);
          continue;
        }
        if (!att.download) {
          notices.push("收到语音消息，但该平台未提供可下载的音频文件。");
          continue;
        }
        try {
          const downloaded = await att.download(request.signal);
          const mediaType = inferMediaType({
            content: downloaded.content,
            declaredMediaType: downloaded.mediaType,
            ...(downloaded.filename === undefined ? {} : { filename: downloaded.filename }),
            fallbackKind: "audio",
          });
          const filename = sanitizeFilename(
            downloaded.filename ?? att.filename,
            inferDefaultFilename(mediaType, "voice"),
          );

          let transcribed = false;
          if (this.#audioTranscription) {
            try {
              const stt = await this.#audioTranscription.transcribeAudio({
                content: downloaded.content,
                mediaType,
                filename,
              });
              if (stt.text.trim().length > 0) {
                voiceTranscripts.push(stt.text.trim());
                transcribed = true;
              }
            } catch (error) {
              if (error instanceof LocalAudioTranscriptionError) {
                if (
                  error.code === "no_transcription_provider" ||
                  error.code === "missing_credential" ||
                  error.code === "invalid_configuration"
                ) {
                  // Fall back to direct audio modality if the active conversation model accepts audio.
                  const ingested = await this.#tryIngestAudioIfSupported(
                    downloaded.content,
                    mediaType,
                    filename,
                  );
                  if (ingested) {
                    resources.push(ingested);
                    transcribed = true;
                  } else {
                    notices.push(
                      "收到语音消息，但尚未配置语音转写服务。请先在桌面端「设置 → 模型 → 语音输入」中配置转写服务。",
                    );
                    continue;
                  }
                } else if (error.code === "invalid_audio") {
                  notices.push(
                    `收到语音消息，但当前音频格式（${mediaType}）暂不支持自动转写，建议改发文字或常见音频格式。`,
                  );
                  continue;
                } else {
                  notices.push(`语音转写失败：${error.message}`);
                  continue;
                }
              } else {
                notices.push("语音转写暂时失败，请稍后重试或改发文字。");
                continue;
              }
            }
          } else {
            const ingested = await this.#tryIngestAudioIfSupported(
              downloaded.content,
              mediaType,
              filename,
            );
            if (ingested) {
              resources.push(ingested);
              transcribed = true;
            } else {
              notices.push(
                "收到语音消息，但尚未配置语音转写服务。请先在桌面端「设置 → 模型 → 语音输入」中配置转写服务。",
              );
              continue;
            }
          }

          if (!transcribed && voiceTranscripts.length === 0) {
            notices.push("未能从这段语音中识别出有效文字，请重试。");
          }
        } catch (error) {
          notices.push(formatInboundDownloadError("语音", error));
        }
        continue;
      }

      if (!att.download) continue;
      try {
        const downloaded = await att.download(request.signal);
        const mediaType = inferMediaType({
          content: downloaded.content,
          declaredMediaType: downloaded.mediaType,
          ...(downloaded.filename ?? att.filename
            ? { filename: downloaded.filename ?? att.filename! }
            : {}),
          fallbackKind: att.kind,
        });
        const filename = sanitizeFilename(
          downloaded.filename ?? att.filename,
          inferDefaultFilename(mediaType, att.kind === "image" ? "image" : "file"),
        );
        const resourceKind = inferResourceKindFromMediaType(mediaType, att.kind);
        const textFallback =
          resourceKind === "image"
            ? undefined
            : extractTextDocumentFallback(downloaded.content, mediaType, filename);

        if (this.#shell.trustedResources?.ingestResource) {
          const ingested = await this.#shell.trustedResources.ingestResource({
            content: downloaded.content,
            mediaType,
            kind: resourceKind,
            origin: "user_upload",
            label: filename,
          });
          resources.push({
            resourceId: ingested.id,
            kind:
              resourceKind === "image" ||
              resourceKind === "audio" ||
              resourceKind === "video" ||
              resourceKind === "document"
                ? resourceKind
                : "file",
            mediaType,
            filename,
            ...(textFallback === undefined ? {} : { textFallback }),
          });
        } else if (textFallback !== undefined) {
          voiceTranscripts.push(`[附件：${filename}]\n\`\`\`\n${textFallback}\n\`\`\``);
        } else {
          notices.push(`收到附件「${filename}」，但当前主机未开启资源存储服务。`);
        }
      } catch (error) {
        notices.push(formatInboundDownloadError(att.filename ?? "附件", error));
      }
    }

    const textParts: string[] = [];
    if (request.text.trim().length > 0) {
      textParts.push(request.text.trim());
    }
    if (voiceTranscripts.length > 0) {
      textParts.push(voiceTranscripts.join("\n"));
    }
    let promptText = textParts.join("\n\n").trim();
    if (promptText.length === 0 && resources.length > 0) {
      const onlyImages = resources.every((item) => item.kind === "image");
      promptText = onlyImages ? "请查看并分析这张图片。" : "请查看并分析这份附件内容。";
    }
    return { promptText, resources, notices };
  }

  async #tryIngestAudioIfSupported(
    content: Uint8Array,
    mediaType: string,
    filename: string,
  ): Promise<IngestedInboundResource | undefined> {
    if (!this.#shell.trustedResources?.ingestResource || !this.#shell.modelEndpoints) {
      return undefined;
    }
    const list = await this.#shell.modelEndpoints.listModelEndpoints().catch(() => undefined);
    const active = list?.endpoints.find((ep) => ep.id === list.activeEndpointId && ep.active);
    if (!active?.model.inputModalities.includes("audio")) {
      return undefined;
    }
    const ingested = await this.#shell.trustedResources.ingestResource({
      content,
      mediaType,
      kind: "audio",
      origin: "user_upload",
      label: filename,
    });
    return {
      resourceId: ingested.id,
      kind: "audio",
      mediaType,
      filename,
    };
  }

  async #loadOutboundAttachments(
    operation: ConversationOperationReadModel,
    signal: AbortSignal,
  ): Promise<readonly ChannelOutboundAttachment[]> {
    if (!this.#shell.trustedResources) return [];
    const candidates = extractOutboundResourceParts(operation).slice(
      0,
      MAX_CHANNEL_OUTBOUND_ATTACHMENTS,
    );
    if (candidates.length === 0) return [];
    const loaded: ChannelOutboundAttachment[] = [];
    for (const part of candidates) {
      if (signal.aborted) break;
      const verified = await readVerifiedResourceBytes({
        resources: this.#shell.trustedResources,
        resourceId: part.resourceId,
        expectedSha256: part.sha256,
        signal,
      }).catch(() => undefined);
      if (!verified) continue;
      loaded.push({
        resourceId: part.resourceId,
        sha256: part.sha256,
        kind: verified.kind,
        mediaType: verified.mediaType,
        filename: verified.filename,
        content: verified.content,
      });
    }
    return loaded;
  }

  async #awaitOperationCompletion(options: {
    readonly channelId: string;
    readonly peerId: string;
    readonly initial: ConversationOperationReadModel;
    readonly signal: AbortSignal;
    readonly onTyping?: () => Promise<void> | void;
    readonly onStreamText?: (text: string) => Promise<void> | void;
    readonly onApprovalRequired?: (approval: PendingChannelApproval) => Promise<void> | void;
  }): Promise<ConversationOperationReadModel> {
    if (options.initial.capabilities.terminal) {
      return options.initial;
    }

    const { sessionId, operationId } = options.initial;
    const notifiedApprovalKeys = new Set<string>();
    let latest = options.initial;
    let accumulatedStream = "";
    let lastStreamFlush = 0;
    let streamTimer: ReturnType<typeof setTimeout> | undefined;

    const notifyApprovals = async (op: ConversationOperationReadModel): Promise<void> => {
      const items = op.approvals?.items ?? [];
      for (const item of items) {
        const key = `${item.approvalId}:${item.approvalRevision}`;
        if (notifiedApprovalKeys.has(key)) continue;
        notifiedApprovalKeys.add(key);
        const token = randomBytes(9).toString("base64url");
        const pending: PendingChannelApproval = {
          token,
          channelId: options.channelId,
          peerId: options.peerId,
          sessionId,
          operationId,
          approvalId: item.approvalId,
          approvalRevision: item.approvalRevision,
          toolTitle: item.tool.title || item.tool.name,
          summary: item.presentation.summary,
        };
        this.#pendingApprovals.set(token, pending);
        if (options.onApprovalRequired) {
          await Promise.resolve(options.onApprovalRequired(pending)).catch(() => {});
        }
      }
    };

    await notifyApprovals(latest);

    return await new Promise<ConversationOperationReadModel>((resolve) => {
      let settled = false;
      let checking = false;
      let recheck = false;

      const cleanup = () => {
        if (settled) return;
        settled = true;
        unsubscribe();
        if (typingTimer !== undefined) clearInterval(typingTimer);
        clearTimeout(timeoutTimer);
        if (streamTimer !== undefined) clearTimeout(streamTimer);
        options.signal.removeEventListener("abort", onAbort);
        for (const [token, pending] of this.#pendingApprovals) {
          if (pending.operationId === operationId) {
            this.#pendingApprovals.delete(token);
          }
        }
      };

      const finish = (op: ConversationOperationReadModel) => {
        cleanup();
        resolve(op);
      };

      const onAbort = () => finish(latest);
      options.signal.addEventListener("abort", onAbort, { once: true });

      const flushStream = () => {
        if (settled || !options.onStreamText || accumulatedStream.trim().length === 0) return;
        lastStreamFlush = Date.now();
        void Promise.resolve(options.onStreamText(accumulatedStream)).catch(() => {});
      };

      const checkState = async () => {
        if (settled) return;
        if (checking) {
          recheck = true;
          return;
        }
        checking = true;
        try {
          do {
            recheck = false;
            const res = await this.#shell.readTrackedConversationOperation({
              sessionId,
            });
            if (res.kind !== "assistant.conversation-operation.found") {
              finish(latest);
              return;
            }
            if (res.operation.operationId !== operationId) {
              finish(latest);
              return;
            }
            latest = res.operation;
            await notifyApprovals(latest);
            if (latest.capabilities.terminal) {
              finish(latest);
              return;
            }
          } while (recheck && !settled);
        } catch {
          // Keep waiting for the next conversation event.
        } finally {
          checking = false;
        }
      };

      const unsubscribe = this.#shell.events.subscribeConversationEvents((event) => {
        if (settled || event.sessionId !== sessionId || event.operationId !== operationId) {
          return;
        }
        if (event.kind === "assistant.conversation.assistant-part-delta") {
          if (event.partType === "text" && event.text.length > 0) {
            accumulatedStream += event.text;
            if (options.onStreamText) {
              const elapsed = Date.now() - lastStreamFlush;
              if (elapsed >= STREAM_THROTTLE_MS) {
                if (streamTimer !== undefined) {
                  clearTimeout(streamTimer);
                  streamTimer = undefined;
                }
                flushStream();
              } else if (streamTimer === undefined) {
                streamTimer = setTimeout(() => {
                  streamTimer = undefined;
                  flushStream();
                }, STREAM_THROTTLE_MS - elapsed);
              }
            }
          }
          return;
        }
        void checkState();
      });

      const typingTimer = options.onTyping
        ? setInterval(() => {
            if (!settled && !latest.approvals?.items.length) {
              void Promise.resolve(options.onTyping?.()).catch(() => {});
            }
          }, TYPING_KEEPALIVE_INTERVAL_MS)
        : undefined;

      const timeoutTimer = setTimeout(() => {
        finish(latest);
      }, this.#waitTimeoutMs);

      // Immediate re-check in case settlement happened before subscription registered.
      void checkState();
    });
  }
}

export function formatChannelHelpText(): string {
  return [
    "Wanex 频道指令说明：",
    "• /new（或 /reset）— 开启新对话（可后接问题直接发送）",
    "• /stop（或 /cancel）— 立即停止当前回复或任务",
    "• /status — 查看当前助手、模型、语音转写与会话状态",
    "• /assistant — 查看助手列表；/assistant <编号或名称> 切换助手",
    "• /help — 查看此帮助说明",
    "",
    "支持直接发送文字、图片、语音消息与常见文档附件。",
  ].join("\n");
}

export function formatUnsentAttachmentsNotice(names: readonly string[]): string {
  if (names.length === 0) return "";
  return `📎 已生成/产出文件（可在 Wanex 桌面端查看）：${names.join("、")}`;
}

export function formatApprovalPrompt(
  item: Pick<ConversationApprovalItem, "tool" | "presentation"> | PendingChannelApproval,
): string {
  const title = "toolTitle" in item ? item.toolTitle : item.tool.title || item.tool.name;
  const summary = "summary" in item ? item.summary : item.presentation.summary;
  const lines = [`需要确认操作：${title}`];
  if (summary.trim().length > 0) {
    lines.push(summary.trim());
  }
  return lines.join("\n");
}

function formatInboundDownloadError(label: string, error: unknown): string {
  if (error instanceof ChannelMediaLimitError) {
    return `${label}体积超过限制，未能处理。`;
  }
  return `下载${label}失败，请稍后重试。`;
}

function formatRejectedMessage(reason: string, fallback: string): string {
  if (reason === "provider_not_ready") {
    return "Wanex 尚未配置可用的对话模型，请先在桌面端「设置 → 模型」中连接服务商。";
  }
  if (reason === "unsupported_attachment") {
    return "当前对话模型暂不支持此类附件输入，请在桌面端「设置 → 模型」切换支持多模态的模型或配置图像理解模型。";
  }
  return fallback.trim().length > 0 ? fallback.trim() : "暂时无法处理这条消息，请稍后再试。";
}

function extractOutboundResourceParts(
  operation: ConversationOperationReadModel,
): readonly ConversationResourcePart[] {
  const seen = new Set<string>();
  const out: ConversationResourcePart[] = [];
  for (const row of operation.transcript.rows) {
    if (row.role !== "assistant" && row.role !== "tool") continue;
    for (const part of row.parts) {
      if (part.type !== "resource") continue;
      if (part.origin === "user_attachment") continue;
      if (seen.has(part.resourceId)) continue;
      const mediaType = part.mediaType?.split(";", 1)[0]?.trim().toLowerCase() ?? "";
      if (INTERNAL_CARD_MEDIA_TYPES.has(mediaType)) continue;
      if (part.kind === "artifact" && mediaType === "text/html") continue;
      seen.add(part.resourceId);
      out.push(part);
    }
  }
  return out;
}

function extractFinalReplyText(operation: ConversationOperationReadModel): string {
  const rows = operation.transcript.rows;
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    const row = rows[i]!;
    if (row.role !== "assistant") continue;
    const textParts: string[] = [];
    for (const part of row.parts) {
      if (part.type === "text" && part.text.trim().length > 0) {
        textParts.push(part.text.trim());
      }
    }
    if (textParts.length > 0) {
      return textParts.join("\n\n");
    }
  }
  if (operation.error?.message) {
    return `执行失败：${operation.error.message}`;
  }
  if (operation.state === "cancelled") {
    return "对话已取消。";
  }
  if (operation.state === "failed" || operation.state === "interrupted") {
    return "本次回复未能完成，请稍后重试。";
  }
  return "";
}
