import { screenStatus } from "../i18n/screen.js";
import { screenToolPresentation } from "./activity.js";
import {
  createScreenLocalization,
  type ScreenLocalization,
  type ScreenNotice,
} from "../i18n/screen.js";
import type {
  ConversationApprovalItem,
  ConversationAttachmentsReadModel,
  ConversationHistoryReadModel,
  ConversationHistoryRow,
  ConversationOperationReadModel,
  ConversationSelection,
  HomeReadModel,
  TeamConversationPageReadModel,
} from "@wanex/assistant";
import {
  truncateToWidth,
  visibleWidth,
  wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import type { TuiComposerMode } from "../application/conversation-actions.js";
import { sessionIdFromSelection } from "../selection.js";
import {
  terminalMultilineText,
  terminalSingleLineText,
} from "./terminal-text.js";
import { projectTuiTeamTimeline } from "./team/projection.js";
import { teamComposerAvailability } from "./team/composer.js";

export interface TuiFullScreenProjection {
  readonly title: string;
  readonly status: string;
  readonly sessionLabel: string;
  readonly timeline: string;
  readonly attachmentSummary?: string;
  readonly footer: string;
  readonly approval?: ConversationApprovalItem;
}

export function projectTuiFullScreen(options: {
  readonly home: HomeReadModel | undefined;
  readonly selection: ConversationSelection | undefined;
  readonly transcript: ConversationHistoryReadModel | undefined;
  readonly attachments: ConversationAttachmentsReadModel | undefined;
  readonly operation: ConversationOperationReadModel | undefined;
  readonly team: TeamConversationPageReadModel | undefined;
  readonly transientAssistantText: string | undefined;
  readonly mode: TuiComposerMode;
  readonly busy: boolean;
  readonly statusMessage: ScreenNotice | undefined;
  readonly errorMessage: ScreenNotice | undefined;
},
  screen: ScreenLocalization = createScreenLocalization(),
): TuiFullScreenProjection {
  const selectedSessionId = sessionIdFromSelection(options.selection);
  const selected = options.home?.assistant.sessions.recent.find(
    (session) => session.sessionId === selectedSessionId,
  );
  const selectedTeam =
    options.selection?.kind === "team" ? options.team?.conversation : undefined;
  const readiness = options.home?.providerReadiness;
  const statusMessage =
    screen.text(options.errorMessage) ??
    screen.text(options.statusMessage) ??
    (options.selection?.kind === "team"
      ? teamStatus(options.team, readiness?.canRun === true, screen)
      : undefined) ??
    (readiness === undefined
      ? screen.t("connecting")
      : readiness.canRun
        ? screen.t("ready")
        : readiness.requiresCredential
          ? screen.t("providerCredentialRequired")
          : screen.t("selectAModelProvider"));
  const modelId = readiness?.activeEndpoint?.model.id;
  return {
    get title() {
      return "Wanex";
    },
    status:
      modelId === undefined ? statusMessage : `${statusMessage} | ${modelId}`,
    sessionLabel:
      selectedTeam?.title ??
      selected?.title ??
      (options.selection?.kind === "team"
        ? screen.t("group")
        : selectedSessionId === undefined
          ? screen.t("newConversation")
          : screen.t("conversation")),
    timeline:
      options.selection?.kind === "team"
        ? projectTuiTeamTimeline(options.team, screen)
        : timelineText({
          transcript: options.transcript,
          operation: options.operation,
          transientAssistantText: options.transientAssistantText,
        },
          screen,
        ),
    ...attachmentSummary(options.attachments, screen),
    footer: footerText(
      options.selection,
      options.mode,
      options.operation,
      options.busy,
      options.team,
      readiness?.canRun === true,
      screen,
    ),
    ...(options.operation?.approvals?.items[0] === undefined
      ? {}
      : { approval: options.operation.approvals.items[0] }),
  };
}

function teamStatus(
  team: TeamConversationPageReadModel | undefined,
  providerCanRun: boolean,
  screen: ScreenLocalization = createScreenLocalization(),
): string {
  const availability = teamComposerAvailability({
    page: team,
    providerCanRun,
  },
    screen,
  );
  return availability.message;
}

function attachmentSummary(
  value: ConversationAttachmentsReadModel | undefined,
  screen: ScreenLocalization = createScreenLocalization(),
): {
  readonly attachmentSummary?: string;
} {
  if (value === undefined || value.attachments.length === 0) return {};
  return {
    attachmentSummary: screen.t("attachmentsLabel", {
      p0: value.attachments.length,
      p1: value.attachments
        .map(
          (attachment) =>
            `${attachment.label ?? screen.t("unnamedLabel")} [${screenStatus(attachment.previewKind, screen)}]`,
        )
        .join(", "),
    }),
  };
}

export function boundedTuiLines(
  text: string,
  width: number,
  maxLines: number,
): readonly string[] {
  if (width <= 0 || maxLines <= 0) return [];
  const wrapped = terminalMultilineText(text)
    .split("\n")
    .flatMap((line) => wrapTextWithAnsi(line, width))
    .map((line) =>
      visibleWidth(line) > width ? truncateToWidth(line, width) : line,
    );
  return wrapped.slice(Math.max(0, wrapped.length - maxLines));
}

function timelineText(options: {
  readonly transcript: ConversationHistoryReadModel | undefined;
  readonly operation: ConversationOperationReadModel | undefined;
  readonly transientAssistantText: string | undefined;
},
  screen: ScreenLocalization = createScreenLocalization(),
): string {
  const sections = (options.transcript?.rows ?? []).map((row) =>
    renderHistoryRow(row, screen),
  );
  if (options.transientAssistantText !== undefined) {
    sections.push(
      screen.t("wanexStreaming", { p0: options.transientAssistantText }),
    );
  }
  for (const pending of options.operation?.steering?.pending ?? []) {
    sections.push(
      screen.t("guidingCurrentResponsePending", { p0: pending.text }),
    );
  }
  if (sections.length === 0) {
    return screen.t("startWithAQuestionAFileOrATask");
  }
  return sections.join("\n\n");
}

function renderHistoryRow(row: ConversationHistoryRow,
  screen: ScreenLocalization = createScreenLocalization(),
): string {
  const label =
    row.role === "user" ? screen.t("you")
      : row.role === "assistant" ? "Wanex" : row.role;
  const parts = row.parts.flatMap((part) => {
    if (part.type === "text") return [part.text];
    if (part.type === "reasoning") return [screen.t("thinking", { p0: part.text })];
    if (part.type === "context_compaction")
      return [screen.t("contextAutomaticallyCompacted")];
    if (part.type === "tool") {
      const presentation = screenToolPresentation(
        part.presentation,
        part.activityMessages,
        screen,
      );
      const summary = presentation.summary ?? part.name;
      return [
        screen.t("toolLabel", {
          p0: inlineTerminalMetadata(summary),
          p1: screenStatus(part.state, screen),
        }),
        ...presentation.details.map(
          (detail) =>
            `  ${inlineTerminalMetadata(detail.label)}: ${inlineTerminalMetadata(detail.value)}`,
        ),
      ];
    }
    return [
      screen.t("resource", {
        p0: part.kind,
        p1:
          part.mediaType === undefined
            ? ""
            : ` | ${inlineTerminalMetadata(part.mediaType)}`,
      }),
    ];
  });
  return `${label} | ${inlineTerminalMetadata(screenStatus(row.status, screen))}\n${parts.length === 0 ? screen.t("noVisibleContent") : parts.join("\n")
    }`;
}

function inlineTerminalMetadata(value: string): string {
  return terminalSingleLineText(value, { maxWidth: 1024, fallback: "" });
}

function footerText(
  selection: ConversationSelection | undefined,
  mode: TuiComposerMode,
  operation: ConversationOperationReadModel | undefined,
  busy: boolean,
  team: TeamConversationPageReadModel | undefined,
  providerCanRun: boolean,
  screen: ScreenLocalization = createScreenLocalization(),
): string {
  if (selection?.kind === "team") {
    const availability = teamComposerAvailability({ page: team, providerCanRun },
      screen,
    );
    return screen.t("enterSendF2ModelsF3GroupCtrlOConversationsCtrlQQuit", {
      p0: busy ? screen.t("working")
        : availability.canSubmit ? screen.t("send")
          : availability.message,
    });
  }
  const modeLabel =
    mode === "queue"
      ? screen.t("queueAfterCurrent")
      : mode === "guide"
        ? screen.t("guideCurrent")
        : screen.t("send");
  const controls = [
    screen.t("enterSubmit"),
    screen.t("shiftEnterNewline"),
    screen.t("ctrlOConversations"),
    screen.t("ctrlPCommands"),
    screen.t("f2Models"),
    screen.t("f3Attachments"),
    screen.t("f4Plan"),
    screen.t("f5Goal"),
    screen.t("f6SideQuery"),
    screen.t("f8Providers"),
    screen.t("ctrlQQuit"),
    screen.t("languageHint"),
  ];
  if ((operation?.recovery?.items.length ?? 0) > 0) {
    controls.unshift(screen.t("f7Recovery"));
  } else if (operation?.capabilities.regeneratable === true) {
    controls.unshift(screen.t("f7Regenerate"));
  }
  if (operation?.capabilities.cancellable) controls.unshift(screen.t("ctrlXStop"));
  if (operation !== undefined && !operation.capabilities.terminal) {
    controls.unshift(screen.t("ctrlGGuide"), screen.t("ctrlNQueue"));
  }
  return `${busy ? screen.t("working") : modeLabel} | ${controls.join(" | ")}`;
}
