import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import {
  AppLanguageProvider,
  ConversationRichText,
  appendAssistantPart,
  assistantStreamText,
  checkpointAssistantStream,
  formatVoiceDuration,
  reconnectAssistantStream,
  useVoiceInput,
  type AppLocale,
  type AssistantStream,
  type Client as AssistantClient,
  type ClientEvent,
} from "@wanex/assistant-ui/client";
import { MAX_CONVERSATION_ATTACHMENT_BYTES } from "@wanex/assistant-ui/client/contracts";
import type { Snapshot } from "@wanex/assistant-ui";
import {
  AlertCircle,
  ArrowUp,
  Check,
  ChevronDown,
  Copy,
  ExternalLink,
  LoaderCircle,
  Mic,
  Paperclip,
  RotateCcw,
  ScanEye,
  Square,
  X,
} from "@wanex/assistant-ui/icons";
import type {
  DesktopQuickAskPendingPayload,
  DesktopQuickAskRendererBridge,
  DesktopScreenCaptureResult,
} from "../../quick-ask/bridge.js";

interface QuickAskAttachmentItem {
  readonly id: string;
  readonly filename: string;
  readonly mediaType: string;
  readonly bytes: Uint8Array;
  readonly previewUrl?: string;
}

interface QuickAskCopy {
  readonly placeholder: string;
  readonly placeholderWithAttachment: string;
  readonly captureScreen: string;
  readonly attachFile: string;
  readonly openInWanex: string;
  readonly newQuestion: string;
  readonly close: string;
  readonly send: string;
  readonly stop: string;
  readonly copy: string;
  readonly copied: string;
  readonly thinking: string;
  readonly stopped: string;
  readonly failed: string;
  readonly done: string;
  readonly removeAttachment: string;
  readonly chooseModel: string;
  readonly openSystemSettings: string;
  readonly permissionDenied: string;
  readonly defaultImagePrompt: string;
  readonly attachmentTooLarge: string;
  readonly attachmentUnavailable: string;
  readonly voiceInput: string;
  readonly voiceCancel: string;
  readonly voiceFinish: string;
  readonly voiceTranscribing: string;
  readonly voicePermissionDenied: string;
  readonly voiceNoProvider: string;
  readonly voiceConfigure: string;
  readonly voiceEmpty: string;
  readonly voiceFailed: string;
}

function copyFor(locale: AppLocale): QuickAskCopy {
  if (locale === "zh-CN") {
    return {
      placeholder: "有什么想问的…",
      placeholderWithAttachment: "针对这张截图提问，或直接按 Enter 分析…",
      captureScreen: "区域截屏",
      attachFile: "添加文件",
      openInWanex: "在主窗口打开",
      newQuestion: "新提问",
      close: "关闭",
      send: "发送",
      stop: "停止",
      copy: "复制",
      copied: "已复制",
      thinking: "正在思考…",
      stopped: "已停止",
      failed: "回复失败",
      done: "已完成",
      removeAttachment: "移除附件",
      chooseModel: "选择模型",
      openSystemSettings: "前往系统设置",
      permissionDenied: "需要授予 macOS「屏幕录制」权限才能截屏。",
      defaultImagePrompt: "请分析这张截图。",
      attachmentTooLarge: "文件大小超过附件上限。",
      attachmentUnavailable: "当前模型暂不支持附件上传。",
      voiceInput: "语音输入",
      voiceCancel: "取消录音",
      voiceFinish: "结束并转写",
      voiceTranscribing: "正在转写…",
      voicePermissionDenied: "请在系统设置中允许麦克风权限",
      voiceNoProvider: "尚未配置语音输入",
      voiceConfigure: "前往配置",
      voiceEmpty: "未识别到语音",
      voiceFailed: "转写失败，请重试",
    };
  }
  return {
    placeholder: "Ask anything…",
    placeholderWithAttachment: "Ask about this screenshot, or press Enter to analyze…",
    captureScreen: "Capture screen",
    attachFile: "Attach file",
    openInWanex: "Open in Wanex",
    newQuestion: "New question",
    close: "Close",
    send: "Send",
    stop: "Stop",
    copy: "Copy",
    copied: "Copied",
    thinking: "Thinking…",
    stopped: "Stopped",
    failed: "Response failed",
    done: "Done",
    removeAttachment: "Remove attachment",
    chooseModel: "Choose model",
    openSystemSettings: "System Settings",
    permissionDenied: "Screen Recording permission is required to capture the screen.",
    defaultImagePrompt: "Please analyze this screenshot.",
    attachmentTooLarge: "File exceeds maximum attachment size.",
    attachmentUnavailable: "The active model cannot accept attachments right now.",
    voiceInput: "Voice input",
    voiceCancel: "Cancel recording",
    voiceFinish: "Finish and transcribe",
    voiceTranscribing: "Transcribing…",
    voicePermissionDenied: "Allow microphone access in System Settings.",
    voiceNoProvider: "Voice input isn’t configured.",
    voiceConfigure: "Set up",
    voiceEmpty: "No speech detected.",
    voiceFailed: "Transcription failed.",
  };
}

function createQuickAskSessionId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `quick-${crypto.randomUUID()}`;
  }
  return `quick-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
}

function extractLatestAssistantText(conversation: Snapshot["conversation"] | undefined): string {
  if (!conversation) return "";
  for (let i = conversation.historyRows.length - 1; i >= 0; i -= 1) {
    const row = conversation.historyRows[i];
    if (row && row.role === "assistant") {
      const text = row.parts
        .flatMap((part) => (part.type === "text" ? [part.text] : []))
        .join("\n\n");
      if (text.length > 0) return text;
    }
  }
  return "";
}

export function QuickAskView({
  quickAskBridge,
  createLocalAssistantClient,
  locale,
}: {
  readonly quickAskBridge: DesktopQuickAskRendererBridge;
  readonly createLocalAssistantClient: () => AssistantClient;
  readonly locale: AppLocale;
}): ReactNode {
  const copy = useMemo(() => copyFor(locale), [locale]);
  const client = useMemo(() => createLocalAssistantClient(), [createLocalAssistantClient]);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [snapshot, setSnapshot] = useState<Snapshot | undefined>(undefined);
  const [sessionId, setSessionId] = useState<string>(() => createQuickAskSessionId());
  const [hasSubmittedSession, setHasSubmittedSession] = useState(false);
  const [prompt, setPrompt] = useState("");
  const [attachments, setAttachments] = useState<readonly QuickAskAttachmentItem[]>([]);
  const [replyText, setReplyText] = useState("");
  const [runState, setRunState] = useState<
    "idle" | "submitting" | "running" | "completed" | "failed" | "cancelled"
  >("idle");
  const [activeOperationId, setActiveOperationId] = useState<string | undefined>(undefined);
  const [alertBanner, setAlertBanner] = useState<
    | {
        readonly kind: "permission_denied" | "voice_unconfigured" | "error";
        readonly message: string;
      }
    | undefined
  >(undefined);
  const [capturing, setCapturing] = useState(false);
  const [copied, setCopied] = useState(false);
  const [modelMenuOpen, setModelMenuOpen] = useState(false);
  const [modelHighlightIndex, setModelHighlightIndex] = useState(0);
  const modelTriggerRef = useRef<HTMLButtonElement>(null);
  const modelPanelRef = useRef<HTMLDivElement>(null);
  const modelMenuOpenRef = useRef(false);
  modelMenuOpenRef.current = modelMenuOpen;

  const voice = useVoiceInput({
    client,
    language: locale,
    onTranscript: (text) => {
      setPrompt((prev) => {
        const next = prev.trim().length > 0 ? `${prev.trimEnd()} ${text}` : text;
        return next;
      });
      requestAnimationFrame(() => {
        const el = inputRef.current;
        if (el) {
          el.style.height = "auto";
          el.style.height = `${Math.min(132, el.scrollHeight)}px`;
          el.focus();
        }
      });
    },
  });

  useEffect(() => {
    if (voice.error === undefined) return;
    if (voice.error.code === "no_provider") {
      setAlertBanner({ kind: "voice_unconfigured", message: copy.voiceNoProvider });
      return;
    }
    const msg =
      voice.error.code === "permission_denied"
        ? copy.voicePermissionDenied
        : voice.error.code === "empty"
          ? copy.voiceEmpty
          : voice.error.detail || copy.voiceFailed;
    setAlertBanner({ kind: "error", message: msg });
  }, [voice.error, copy]);

  const sessionIdRef = useRef(sessionId);
  sessionIdRef.current = sessionId;
  const activeOperationIdRef = useRef(activeOperationId);
  activeOperationIdRef.current = activeOperationId;
  const transientStreamRef = useRef<{ readonly operationId: string; readonly stream: AssistantStream } | undefined>(undefined);
  const attachmentsRef = useRef(attachments);
  attachmentsRef.current = attachments;

  useEffect(() => {
    return () => {
      for (const item of attachmentsRef.current) {
        if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
      }
    };
  }, []);

  const applyCapturePayload = useCallback(
    (payload: DesktopQuickAskPendingPayload | DesktopScreenCaptureResult) => {
      if (payload.kind === "cancelled") return;
      if (payload.kind === "permission_denied") {
        setAlertBanner({ kind: "permission_denied", message: copy.permissionDenied });
        return;
      }
      if (payload.kind === "failed") {
        setAlertBanner({ kind: "error", message: payload.message });
        return;
      }
      setAlertBanner(undefined);
      const blob = new Blob([new Uint8Array(payload.bytes)], { type: payload.mediaType });
      const previewUrl = URL.createObjectURL(blob);
      const id = `att-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
      setAttachments((prev) => [
        ...prev,
        {
          id,
          filename: payload.filename,
          mediaType: payload.mediaType,
          bytes: payload.bytes,
          previewUrl,
        },
      ]);
      requestAnimationFrame(() => inputRef.current?.focus());
    },
    [copy.permissionDenied],
  );

  useEffect(() => {
    let active = true;
    void (client.readInitialSnapshot ? client.readInitialSnapshot() : client.readSnapshot())
      .then((snap) => {
        if (active) setSnapshot(snap);
      })
      .catch(() => {});

    void quickAskBridge
      .consumePendingCapture()
      .then((pending) => {
        if (active && pending !== null) applyCapturePayload(pending);
      })
      .catch(() => {});

    const unsubscribeCapture = quickAskBridge.subscribePendingCapture((payload) => {
      applyCapturePayload(payload);
    });

    const refreshCurrentConversation = async (targetSessionId: string) => {
      if (!client.readConversation) return;
      try {
        const read = await client.readConversation({ sessionId: targetSessionId });
        if (!active || sessionIdRef.current !== targetSessionId) return;
        const latestText = extractLatestAssistantText(read.conversation);
        if (latestText.length > 0) setReplyText(latestText);
        const state = read.conversation.state;
        if (
          state === "running" ||
          state === "cancel_requested" ||
          state === "queued" ||
          state === "waiting"
        ) {
          setRunState("running");
        } else if (state === "succeeded") {
          transientStreamRef.current = undefined;
          setRunState("completed");
          setActiveOperationId(undefined);
        } else if (
          state === "failed" ||
          state === "rejected" ||
          state === "recovery_required" ||
          state === "interrupted"
        ) {
          transientStreamRef.current = undefined;
          setRunState("failed");
          setActiveOperationId(undefined);
        } else if (state === "cancelled") {
          transientStreamRef.current = undefined;
          setRunState("cancelled");
          setActiveOperationId(undefined);
        }
      } catch {
        // Ignore transient read errors while streaming.
      }
    };

    const unsubscribeEvents = client.subscribe?.((event: ClientEvent) => {
      if (!active) return;
      if (event.kind === "snapshot-updated") {
        setSnapshot(event.snapshot);
        if (event.snapshot.conversation.sessionId === sessionIdRef.current) {
          const latest = extractLatestAssistantText(event.snapshot.conversation);
          if (latest.length > 0) setReplyText(latest);
        }
        return;
      }
      if (event.kind === "assistant-part-delta") {
        if (event.sessionId === sessionIdRef.current) {
          const current = transientStreamRef.current;
          const nextStream = appendAssistantPart(
            current?.operationId === event.operationId ? current.stream : undefined,
            event,
          );
          transientStreamRef.current = { operationId: event.operationId, stream: nextStream };
          setRunState("running");
          const text = assistantStreamText(nextStream);
          if (text !== undefined && text.length > 0) {
            setReplyText(text);
          }
        }
        return;
      }
      if (event.kind === "snapshot-invalidated") {
        if (
          event.sessionId === sessionIdRef.current &&
          event.operationId !== undefined
        ) {
          const current = transientStreamRef.current;
          if (event.reconnect !== undefined) {
            const nextStream = reconnectAssistantStream(
              current?.operationId === event.operationId ? current.stream : undefined,
              event.reconnect,
              event.completedInvocationId,
              event.reconnect.sequence,
              event.reconnect.at,
            );
            transientStreamRef.current = { operationId: event.operationId, stream: nextStream };
          } else if (current?.operationId === event.operationId) {
            if (event.completedInvocationId === undefined) {
              transientStreamRef.current = undefined;
            } else {
              const checkpointed = checkpointAssistantStream(
                current.stream,
                event.completedInvocationId,
                current.stream.lastSequence,
                current.stream.updatedAt,
              );
              if (checkpointed !== undefined) {
                transientStreamRef.current = { operationId: event.operationId, stream: checkpointed };
              }
            }
          }
        }
        if (
          event.sessionId === sessionIdRef.current ||
          (activeOperationIdRef.current !== undefined &&
            event.operationId === activeOperationIdRef.current)
        ) {
          void refreshCurrentConversation(sessionIdRef.current);
        }
      }
    });

    return () => {
      active = false;
      unsubscribeCapture();
      unsubscribeEvents?.();
    };
  }, [client, quickAskBridge, applyCapturePayload]);

  const theme = snapshot?.view.theme ?? "system";
  const palette = snapshot?.view.palette ?? "moon";
  const motion = snapshot?.view.motion;
  const textSize = snapshot?.view.textSize;

  useLayoutEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.dataset.palette = palette;
    if (motion) document.documentElement.dataset.motion = motion;
    else delete document.documentElement.dataset.motion;
    if (textSize) document.documentElement.dataset.textSize = textSize;
    else delete document.documentElement.dataset.textSize;
  }, [theme, palette, motion, textSize]);

  useEffect(() => {
    const focusInput = () => {
      requestAnimationFrame(() => inputRef.current?.focus());
    };
    focusInput();
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        if (modelMenuOpenRef.current) {
          setModelMenuOpen(false);
          modelTriggerRef.current?.focus();
          return;
        }
        void quickAskBridge.hide();
      } else if ((event.metaKey || event.ctrlKey) && event.key === "Enter" && hasSubmittedSession) {
        event.preventDefault();
        void quickAskBridge.openInMainWindow(sessionIdRef.current);
      }
    };
    window.addEventListener("focus", focusInput);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("focus", focusInput);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [quickAskBridge, hasSubmittedSession]);

  // Measure the inner content wrapper so the floating window both expands AND shrinks cleanly.
  useEffect(() => {
    const node = contentRef.current;
    if (!node || typeof ResizeObserver === "undefined") return;
    let raf: number | undefined;
    const syncHeight = () => {
      if (raf !== undefined) cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        raf = undefined;
        const measured = Math.ceil(node.getBoundingClientRect().height);
        if (measured > 0) void quickAskBridge.resize(measured);
      });
    };
    syncHeight();
    const observer = new ResizeObserver(syncHeight);
    observer.observe(node);
    return () => {
      if (raf !== undefined) cancelAnimationFrame(raf);
      observer.disconnect();
    };
  }, [quickAskBridge]);

  const endpoints = snapshot?.view.settings.profile.endpoints ?? [];
  const activeEndpointId = snapshot?.view.settings.profile.activeModelEndpointId ?? "";
  const activeEndpoint = endpoints.find((ep) => ep.id === activeEndpointId);
  const modelLabel = activeEndpoint?.model.id ?? copy.chooseModel;
  const isRunning = runState === "submitting" || runState === "running";
  useEffect(() => {
    if (isRunning || endpoints.length === 0) setModelMenuOpen(false);
  }, [isRunning, endpoints.length]);
  useEffect(() => {
    if (!modelMenuOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (modelTriggerRef.current?.contains(target) || modelPanelRef.current?.contains(target)) return;
      setModelMenuOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, [modelMenuOpen]);
  const canSend =
    !isRunning &&
    (prompt.trim().length > 0 || attachments.length > 0) &&
    (snapshot?.view.providerRunGate.canSubmitConversation ?? true);

  async function handleSelectModel(endpointId: string): Promise<void> {
    if (!endpointId || endpointId === activeEndpointId) return;
    const result = await client.dispatchAction({
      type: "set-active-model-endpoint",
      input: { endpointId },
    });
    if (result.ok) setSnapshot(result.snapshot);
  }

  async function handleCaptureScreen(): Promise<void> {
    if (capturing) return;
    setCapturing(true);
    try {
      const result = await quickAskBridge.captureRegion();
      applyCapturePayload(result);
    } catch (error) {
      setAlertBanner({
        kind: "error",
        message: error instanceof Error ? error.message : String(error),
      });
    } finally {
      setCapturing(false);
    }
  }

  async function addLocalFiles(files: readonly File[]): Promise<void> {
    for (const file of files) {
      if (file.size > MAX_CONVERSATION_ATTACHMENT_BYTES) {
        setAlertBanner({ kind: "error", message: copy.attachmentTooLarge });
        continue;
      }
      const bytes = new Uint8Array(await file.arrayBuffer());
      const mediaType = file.type.length > 0 ? file.type : "application/octet-stream";
      const previewUrl = mediaType.startsWith("image/")
        ? URL.createObjectURL(new Blob([bytes], { type: mediaType }))
        : undefined;
      const id = `file-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
      setAttachments((prev) => [
        ...prev,
        {
          id,
          filename: file.name || "attachment",
          mediaType,
          bytes,
          ...(previewUrl === undefined ? {} : { previewUrl }),
        },
      ]);
      setAlertBanner(undefined);
    }
  }

  function removeAttachment(id: string): void {
    setAttachments((prev) => {
      const target = prev.find((item) => item.id === id);
      if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((item) => item.id !== id);
    });
  }

  function handlePaste(event: ClipboardEvent<HTMLTextAreaElement>): void {
    const items = event.clipboardData?.files;
    if (items && items.length > 0) {
      event.preventDefault();
      void addLocalFiles(Array.from(items));
    }
  }

  async function handleSubmit(): Promise<void> {
    if (!canSend) return;
    const text = prompt.trim().length > 0 ? prompt.trim() : copy.defaultImagePrompt;
    const currentSessionId = sessionIdRef.current;
    const pendingFiles = [...attachmentsRef.current];

    setAlertBanner(undefined);
    setRunState("submitting");
    transientStreamRef.current = undefined;
    setReplyText("");

    try {
      if (pendingFiles.length > 0) {
        if (!client.uploadAttachment || !(snapshot?.view.conversationAttachmentCanUpload ?? true)) {
          setAlertBanner({ kind: "error", message: copy.attachmentUnavailable });
          setRunState("idle");
          return;
        }
        for (const item of pendingFiles) {
          const uploaded = await client.uploadAttachment({
            content: item.bytes,
            mediaType: item.mediaType,
            label: item.filename,
            sessionId: currentSessionId,
          });
          setSnapshot(uploaded.snapshot);
        }
        for (const item of pendingFiles) {
          if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
        }
        setAttachments([]);
      }

      const result = await client.dispatchAction({
        type: "submit-conversation",
        input: { sessionId: currentSessionId, text },
      });
      if (!result.ok) {
        setAlertBanner({ kind: "error", message: result.message });
        setRunState("failed");
        return;
      }
      setSnapshot(result.snapshot);
      setHasSubmittedSession(true);
      setPrompt("");
      if (inputRef.current) inputRef.current.style.height = "auto";
      const opId = result.snapshot.conversation.operationId;
      setActiveOperationId(opId);
      const latest = extractLatestAssistantText(result.snapshot.conversation);
      if (latest.length > 0) setReplyText(latest);
      if (result.snapshot.conversation.state === "succeeded") {
        setRunState("completed");
      } else if (result.snapshot.conversation.state === "failed") {
        setRunState("failed");
      } else {
        setRunState("running");
      }
    } catch (error) {
      setAlertBanner({
        kind: "error",
        message: error instanceof Error ? error.message : String(error),
      });
      setRunState("failed");
    }
  }

  async function handleStop(): Promise<void> {
    if (!activeOperationId) return;
    await client.dispatchAction({
      type: "cancel-conversation",
      input: {
        sessionId: sessionIdRef.current,
        operationId: activeOperationId,
        reason: "user_cancelled",
      },
    });
  }

  function handleReset(): void {
    for (const item of attachmentsRef.current) {
      if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
    }
    setSessionId(createQuickAskSessionId());
    setHasSubmittedSession(false);
    setPrompt("");
    if (inputRef.current) inputRef.current.style.height = "auto";
    setAttachments([]);
    transientStreamRef.current = undefined;
    setReplyText("");
    setRunState("idle");
    setActiveOperationId(undefined);
    setAlertBanner(undefined);
    requestAnimationFrame(() => inputRef.current?.focus());
  }

  async function handleCopyReply(): Promise<void> {
    if (!replyText) return;
    try {
      await navigator.clipboard.writeText(replyText);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // Ignore unfocused clipboard errors.
    }
  }

  function handleInputKeyDown(event: KeyboardEvent<HTMLTextAreaElement>): void {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void handleSubmit();
    }
  }

  const showResponsePanel = runState !== "idle" || replyText.length > 0;

  return (
    <AppLanguageProvider locale={locale}>
      <div
        className="quick-ask-shell"
        data-ui-quick-ask
        data-ui-assistant-shell
        data-theme={theme}
        data-palette={palette}
        {...(motion ? { "data-motion": motion } : {})}
        {...(textSize ? { "data-text-size": textSize } : {})}
      >
        <div ref={contentRef} className="quick-ask-surface">
          <div className="quick-ask-composer-card">
            <input
              ref={fileInputRef}
              className="quick-ask-sr-only"
              type="file"
              multiple
              tabIndex={-1}
              aria-hidden="true"
              onChange={(event) => {
                const files = event.currentTarget.files;
                if (files && files.length > 0) void addLocalFiles(Array.from(files));
                event.currentTarget.value = "";
              }}
            />

            {attachments.length > 0 ? (
              <div className="quick-ask-attachments" data-ui-quick-ask-attachments>
                {attachments.map((item) => (
                  <span
                    key={item.id}
                    className="quick-ask-chip"
                    data-ui-quick-ask-attachment={item.filename}
                  >
                    {item.previewUrl ? (
                      <img className="quick-ask-thumb" src={item.previewUrl} alt={item.filename} />
                    ) : (
                      <Paperclip size={13} aria-hidden="true" />
                    )}
                    <span className="quick-ask-chip-name" title={item.filename}>
                      {item.filename}
                    </span>
                    <button
                      type="button"
                      className="quick-ask-chip-remove"
                      aria-label={copy.removeAttachment}
                      onClick={() => removeAttachment(item.id)}
                    >
                      <X size={12} aria-hidden="true" />
                    </button>
                  </span>
                ))}
              </div>
            ) : null}

            <textarea
              ref={inputRef}
              className="quick-ask-input"
              data-ui-quick-ask-input
              rows={1}
              value={prompt}
              placeholder={
                attachments.length > 0 ? copy.placeholderWithAttachment : copy.placeholder
              }
              onChange={(event) => {
                setPrompt(event.currentTarget.value);
                event.currentTarget.style.height = "auto";
                event.currentTarget.style.height = `${Math.min(132, event.currentTarget.scrollHeight)}px`;
              }}
              onKeyDown={handleInputKeyDown}
              onPaste={handlePaste}
            />

            {alertBanner ? (
              <div
                className="quick-ask-notice"
                role={alertBanner.kind === "voice_unconfigured" ? "status" : "alert"}
                data-ui-quick-ask-alert={alertBanner.kind}
              >
                <span className="quick-ask-notice-copy">
                  {alertBanner.kind === "voice_unconfigured" ? (
                    <Mic size={14} aria-hidden="true" />
                  ) : (
                    <AlertCircle size={14} aria-hidden="true" />
                  )}
                  <span>{alertBanner.message}</span>
                </span>
                <div className="quick-ask-notice-actions">
                  {alertBanner.kind === "permission_denied" ? (
                    <button
                      type="button"
                      className="quick-ask-notice-action"
                      data-ui-quick-ask-open-permission
                      onClick={() => void quickAskBridge.openScreenPermissionSettings()}
                    >
                      {copy.openSystemSettings}
                    </button>
                  ) : alertBanner.kind === "voice_unconfigured" ? (
                    <button
                      type="button"
                      className="quick-ask-notice-action"
                      data-ui-quick-ask-configure-voice
                      onClick={() => {
                        setAlertBanner(undefined);
                        void quickAskBridge.openInMainWindow();
                      }}
                    >
                      {copy.voiceConfigure}
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className="quick-ask-icon-btn"
                    aria-label={copy.close}
                    onClick={() => setAlertBanner(undefined)}
                  >
                    <X size={13} aria-hidden="true" />
                  </button>
                </div>
              </div>
            ) : null}

            <div className="quick-ask-controls">
              <div className="quick-ask-controls-left">
                <button
                  type="button"
                  className="quick-ask-icon-btn"
                  data-ui-quick-ask-capture
                  aria-label={copy.captureScreen}
                  title={copy.captureScreen}
                  disabled={capturing || isRunning}
                  onClick={() => void handleCaptureScreen()}
                >
                  <ScanEye size={16} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="quick-ask-icon-btn"
                  data-ui-quick-ask-attach
                  aria-label={copy.attachFile}
                  title={copy.attachFile}
                  disabled={isRunning}
                  onClick={() => fileInputRef.current?.click()}
                >
                  <Paperclip size={15} aria-hidden="true" />
                </button>
                {endpoints.length > 0 ? (
                  <div className="quick-ask-model-wrap" data-ui-quick-ask-model>
                    <button
                      ref={modelTriggerRef}
                      type="button"
                      className="quick-ask-model-btn"
                      aria-label={copy.chooseModel}
                      aria-haspopup="listbox"
                      aria-expanded={modelMenuOpen}
                      disabled={isRunning}
                      onClick={() => {
                        setModelMenuOpen((open) => {
                          if (!open) {
                            const selectedIndex = Math.max(
                              0,
                              endpoints.findIndex((ep) => ep.id === activeEndpointId),
                            );
                            setModelHighlightIndex(selectedIndex);
                          }
                          return !open;
                        });
                      }}
                      onKeyDown={(event) => {
                        if (!modelMenuOpen) {
                          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                            event.preventDefault();
                            const selectedIndex = Math.max(
                              0,
                              endpoints.findIndex((ep) => ep.id === activeEndpointId),
                            );
                            setModelHighlightIndex(selectedIndex);
                            setModelMenuOpen(true);
                          }
                          return;
                        }
                        if (event.key === "ArrowDown") {
                          event.preventDefault();
                          setModelHighlightIndex((idx) => (idx + 1) % endpoints.length);
                        } else if (event.key === "ArrowUp") {
                          event.preventDefault();
                          setModelHighlightIndex((idx) => (idx - 1 + endpoints.length) % endpoints.length);
                        } else if (event.key === "Home") {
                          event.preventDefault();
                          setModelHighlightIndex(0);
                        } else if (event.key === "End") {
                          event.preventDefault();
                          setModelHighlightIndex(endpoints.length - 1);
                        } else if (event.key === "Enter" || event.key === " ") {
                          event.preventDefault();
                          const chosen = endpoints[modelHighlightIndex];
                          setModelMenuOpen(false);
                          if (chosen) void handleSelectModel(chosen.id);
                        }
                      }}
                    >
                      <span className="quick-ask-model-label">{modelLabel}</span>
                      <ChevronDown
                        size={13}
                        className="quick-ask-model-chevron"
                        aria-hidden="true"
                      />
                    </button>
                  </div>
                ) : null}
              </div>

              <div className="quick-ask-drag-spacer" aria-hidden="true" />

              <div className="quick-ask-controls-right">
                {voice.supported ? (
                  voice.state === "recording" ? (
                    <div className="quick-ask-voice-pill" data-ui-quick-ask-voice-recording>
                      <span className="quick-ask-voice-dot" aria-hidden="true" />
                      <span className="quick-ask-voice-timer">
                        {formatVoiceDuration(voice.elapsedSeconds)}
                      </span>
                      <button
                        type="button"
                        className="quick-ask-icon-btn"
                        aria-label={copy.voiceCancel}
                        title={copy.voiceCancel}
                        onClick={voice.cancel}
                      >
                        <X size={13} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        className="quick-ask-voice-finish"
                        aria-label={copy.voiceFinish}
                        title={copy.voiceFinish}
                        onClick={voice.stop}
                      >
                        <Check size={13} aria-hidden="true" />
                      </button>
                    </div>
                  ) : voice.state === "requesting" || voice.state === "transcribing" ? (
                    <span className="quick-ask-voice-pill" data-ui-quick-ask-voice-transcribing>
                      <LoaderCircle className="spin" size={13} aria-hidden="true" />
                      <span className="quick-ask-voice-timer">{copy.voiceTranscribing}</span>
                    </span>
                  ) : (
                    <button
                      type="button"
                      className="quick-ask-icon-btn"
                      data-ui-quick-ask-voice
                      aria-label={copy.voiceInput}
                      title={copy.voiceInput}
                      disabled={isRunning}
                      onClick={() => {
                        setAlertBanner(undefined);
                        voice.clearError();
                        void voice.start();
                      }}
                    >
                      <Mic size={15} aria-hidden="true" />
                    </button>
                  )
                ) : null}
                {hasSubmittedSession ? (
                  <button
                    type="button"
                    className="quick-ask-icon-btn"
                    data-ui-quick-ask-reset
                    aria-label={copy.newQuestion}
                    title={copy.newQuestion}
                    onClick={handleReset}
                  >
                    <RotateCcw size={14} aria-hidden="true" />
                  </button>
                ) : null}
                <button
                  type="button"
                  className="quick-ask-icon-btn"
                  data-ui-quick-ask-open-main
                  aria-label={copy.openInWanex}
                  title={copy.openInWanex}
                  onClick={() => {
                    void quickAskBridge.openInMainWindow(
                      hasSubmittedSession ? sessionId : undefined,
                    );
                  }}
                >
                  <ExternalLink size={14} aria-hidden="true" />
                </button>
                {isRunning ? (
                  <button
                    type="button"
                    className="quick-ask-send-btn"
                    data-ui-quick-ask-stop
                    aria-label={copy.stop}
                    title={copy.stop}
                    onClick={() => void handleStop()}
                  >
                    <Square size={11} aria-hidden="true" />
                  </button>
                ) : (
                  <button
                    type="button"
                    className="quick-ask-send-btn"
                    data-ui-quick-ask-send
                    aria-label={copy.send}
                    title={copy.send}
                    disabled={!canSend}
                    onClick={() => void handleSubmit()}
                  >
                    <ArrowUp size={15} aria-hidden="true" />
                  </button>
                )}
              </div>
            </div>
            {modelMenuOpen && endpoints.length > 0 ? (
              <div
                ref={modelPanelRef}
                className="quick-ask-model-panel"
                role="listbox"
                aria-label={copy.chooseModel}
                data-ui-quick-ask-model-list
              >
                {endpoints.map((ep, idx) => {
                  const selected = ep.id === activeEndpointId;
                  const highlighted = idx === modelHighlightIndex;
                  return (
                    <button
                      key={ep.id}
                      type="button"
                      role="option"
                      aria-selected={selected}
                      data-highlighted={highlighted ? "true" : undefined}
                      className="quick-ask-model-option"
                      onMouseEnter={() => setModelHighlightIndex(idx)}
                      onClick={() => {
                        setModelMenuOpen(false);
                        modelTriggerRef.current?.focus();
                        void handleSelectModel(ep.id);
                      }}
                    >
                      <span className="quick-ask-model-option-label">{ep.model.id}</span>
                      {selected ? <Check size={14} aria-hidden="true" /> : null}
                    </button>
                  );
                })}
              </div>
            ) : null}
          </div>

          {showResponsePanel ? (
            <section className="quick-ask-response" data-ui-quick-ask-response aria-live="polite">
              <div className="quick-ask-response-body">
                {replyText.length > 0 ? (
                  <ConversationRichText source={replyText} streaming={isRunning} compact />
                ) : (
                  <span className="quick-ask-status">
                    <LoaderCircle className="spin" size={14} aria-hidden="true" />
                    <span>{copy.thinking}</span>
                  </span>
                )}
              </div>
              <footer className="quick-ask-footer">
                <span className="quick-ask-status">
                  {isRunning ? (
                    <>
                      <LoaderCircle className="spin" size={12} aria-hidden="true" />
                      <span>{copy.thinking}</span>
                    </>
                  ) : runState === "failed" ? (
                    copy.failed
                  ) : runState === "cancelled" ? (
                    copy.stopped
                  ) : (
                    copy.done
                  )}
                </span>
                <div className="quick-ask-footer-actions">
                  {replyText.length > 0 ? (
                    <button
                      type="button"
                      className="quick-ask-ghost-action"
                      data-ui-quick-ask-copy
                      onClick={() => void handleCopyReply()}
                    >
                      {copied ? (
                        <Check size={12} aria-hidden="true" />
                      ) : (
                        <Copy size={12} aria-hidden="true" />
                      )}
                      <span>{copied ? copy.copied : copy.copy}</span>
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className="quick-ask-open-btn"
                    data-ui-quick-ask-continue
                    onClick={() => {
                      void quickAskBridge.openInMainWindow(
                        hasSubmittedSession ? sessionId : undefined,
                      );
                    }}
                  >
                    <span>{copy.openInWanex}</span>
                    <ExternalLink size={12} aria-hidden="true" />
                  </button>
                </div>
              </footer>
            </section>
          ) : null}
        </div>
      </div>
    </AppLanguageProvider>
  );
}
