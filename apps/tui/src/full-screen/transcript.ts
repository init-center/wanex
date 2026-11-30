import { basename } from "node:path";
import {
  type Component,
  Markdown,
  truncateToWidth,
  visibleWidth,
  wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import type {
  ConversationAttachmentsReadModel,
  ConversationHistoryReadModel,
  ConversationHistoryRow,
  ConversationOperationReadModel,
  ConversationSelection,
  HomeReadModel,
  TeamConversationPageReadModel,
} from "@wanex/assistant";
import {
  createScreenLocalization,
  screenStatus,
  type ScreenLocalization,
} from "../i18n/screen";
import { screenToolPresentation } from "./activity";
import { projectTuiTeamTimeline } from "./team/projection";
import { terminalMultilineText, terminalSingleLineText } from "./terminal-text";
import { getTuiTheme, getTuiThemeMode, tuiMarkdownTheme } from "./theme";

const SPINNER_FRAMES = ["◐", "◓", "◑", "◒"] as const;

function fitLine(text: string, width: number): string {
  const safeWidth = Math.max(1, width);
  return visibleWidth(text) > safeWidth ? truncateToWidth(text, safeWidth) : text;
}

function inlineMeta(value: string): string {
  return terminalSingleLineText(value, { maxWidth: 1024, fallback: "" });
}

export interface TuiHeaderState {
  readonly title: string;
  readonly sessionLabel: string;
  readonly status: string;
  readonly busy: boolean;
  readonly hasError: boolean;
  readonly ready: boolean;
  readonly workspaceName: string;
}

export class TuiHeaderBar implements Component {
  private state: TuiHeaderState;

  constructor(workspaceDir: string, screen: ScreenLocalization = createScreenLocalization()) {
    this.state = {
      title: "Wanex",
      sessionLabel: screen.t("newConversation"),
      status: screen.t("connecting"),
      busy: false,
      hasError: false,
      ready: false,
      workspaceName: basename(workspaceDir) || workspaceDir,
    };
  }

  update(next: Omit<TuiHeaderState, "workspaceName">): void {
    this.state = { ...this.state, ...next };
  }

  invalidate(): void {}

  render(width: number): string[] {
    const theme = getTuiTheme();
    const safeWidth = Math.max(1, width);
    const safeTitle = inlineMeta(this.state.title);
    const safeSession = inlineMeta(this.state.sessionLabel);
    const safeWorkspace = inlineMeta(this.state.workspaceName);
    const safeStatus = inlineMeta(this.state.status);
    const brandLeft = `${theme.brand(`◆ ${safeTitle}`)}  ${theme.bold(safeSession)}`;
    const rightTag = safeWidth >= 60 ? theme.muted(`⌂ ${safeWorkspace}`) : "";
    const leftFit = rightTag
      ? fitLine(brandLeft, Math.max(1, safeWidth - visibleWidth(rightTag) - 2))
      : fitLine(brandLeft, safeWidth);
    const gap = rightTag ? Math.max(1, safeWidth - visibleWidth(leftFit) - visibleWidth(rightTag)) : 0;
    const topLine = rightTag ? `${leftFit}${" ".repeat(gap)}${rightTag}` : leftFit;

    const dot = this.state.hasError
      ? theme.error("▲")
      : this.state.busy
        ? theme.warn("◐")
        : this.state.ready
          ? theme.ok("●")
          : theme.muted("○");
    const styledStatus = this.state.hasError
      ? theme.error(safeStatus)
      : this.state.ready
        ? theme.accent(safeStatus)
        : theme.muted(safeStatus);
    const statusLine = fitLine(`${dot} ${styledStatus}`, safeWidth);
    const divider = theme.border("─".repeat(safeWidth));
    return [topLine, statusLine, divider];
  }
}

export class TuiAttachmentBar implements Component {
  private summary: string | undefined;

  update(summary: string | undefined): void {
    this.summary = summary;
  }

  invalidate(): void {}

  render(width: number): string[] {
    if (this.summary === undefined || this.summary.length === 0) return [];
    const theme = getTuiTheme();
    const safeSummary = inlineMeta(this.summary);
    return [fitLine(`${theme.accent("📎")} ${theme.muted(safeSummary)}`, width)];
  }
}

export class TuiFooterBar implements Component {
  private footer = "";

  update(footer: string): void {
    this.footer = footer;
  }

  invalidate(): void {}

  render(width: number): string[] {
    const theme = getTuiTheme();
    const safeWidth = Math.max(1, width);
    const safeFooter = inlineMeta(this.footer);
    return [fitLine(theme.muted(safeFooter), safeWidth)];
  }
}

export interface TuiTranscriptInput {
  readonly selection: ConversationSelection | undefined;
  readonly transcript: ConversationHistoryReadModel | undefined;
  readonly operation: ConversationOperationReadModel | undefined;
  readonly team: TeamConversationPageReadModel | undefined;
  readonly transientAssistantText: string | undefined;
  readonly busy: boolean;
}

export class TuiTranscriptView implements Component {
  private input: TuiTranscriptInput = {
    selection: undefined,
    transcript: undefined,
    operation: undefined,
    team: undefined,
    transientAssistantText: undefined,
    busy: false,
  };
  private readonly markdownCache = new Map<string, { text: string; component: Markdown }>();
  private spinnerTick = 0;

  constructor(
    private readonly workspaceDir: string,
    private readonly screen: ScreenLocalization = createScreenLocalization(),
  ) {}

  update(next: TuiTranscriptInput): void {
    this.input = next;
    if (next.busy || next.transientAssistantText !== undefined) {
      this.spinnerTick = (this.spinnerTick + 1) % SPINNER_FRAMES.length;
    }
  }

  invalidate(): void {
    for (const entry of this.markdownCache.values()) {
      entry.component.invalidate();
    }
  }

  private renderMarkdownBlock(cacheKey: string, text: string, width: number, prefix: string): string[] {
    const safeText = terminalMultilineText(text);
    const innerWidth = Math.max(8, width - visibleWidth(prefix));
    let entry = this.markdownCache.get(cacheKey);
    if (entry === undefined) {
      entry = { text: safeText, component: new Markdown(safeText, 0, 0, tuiMarkdownTheme) };
      this.markdownCache.set(cacheKey, entry);
      if (this.markdownCache.size > 160) {
        const oldest = this.markdownCache.keys().next().value;
        if (oldest !== undefined) this.markdownCache.delete(oldest);
      }
    } else if (entry.text !== safeText) {
      entry.text = safeText;
      entry.component.setText(safeText);
    }
    const rendered = entry.component.render(innerWidth);
    return rendered.map((line) => fitLine(`${prefix}${line}`, width));
  }

  private renderWrappedLines(text: string, width: number, prefix: string, style?: (line: string) => string): string[] {
    const innerWidth = Math.max(8, width - visibleWidth(prefix));
    const lines = terminalMultilineText(text)
      .split("\n")
      .flatMap((line) => wrapTextWithAnsi(line, innerWidth));
    return lines.map((line) => fitLine(`${prefix}${style ? style(line) : line}`, width));
  }

  private renderRow(row: ConversationHistoryRow, width: number): string[] {
    const theme = getTuiTheme();
    const isUser = row.role === "user";
    const isAssistant = row.role === "assistant";
    const label = isUser ? this.screen.t("you") : isAssistant ? "Wanex" : row.role;
    const statusText = inlineMeta(screenStatus(row.status, this.screen));
    const bar = isUser ? theme.userBar("▎") : isAssistant ? theme.assistantBar("▎") : theme.muted("▎");
    const headerText = `${inlineMeta(label)} | ${statusText}`;
    const header = fitLine(
      `${bar} ${isUser ? theme.accentBold(headerText) : theme.bold(headerText)}`,
      width,
    );
    const lines: string[] = [header];
    const bodyPrefix = isUser ? `${theme.userBar("▎")} ` : "  ";

    if (row.parts.length === 0) {
      lines.push(fitLine(`${bodyPrefix}${theme.dim(this.screen.t("noVisibleContent"))}`, width));
      return lines;
    }

    row.parts.forEach((part, partIndex) => {
      if (part.type === "text") {
        if (isAssistant) {
          lines.push(...this.renderMarkdownBlock(`${row.id}:text:${partIndex}`, part.text, width, bodyPrefix));
        } else {
          lines.push(...this.renderWrappedLines(part.text, width, bodyPrefix));
        }
        return;
      }
      if (part.type === "reasoning") {
        const thinkingText = this.screen.t("thinking", { p0: part.text });
        lines.push(
          ...this.renderWrappedLines(thinkingText, width, `${theme.dim("┆")} `, theme.thinking),
        );
        return;
      }
      if (part.type === "context_compaction") {
        lines.push(
          fitLine(`  ${theme.dim("⋯")} ${theme.muted(this.screen.t("contextAutomaticallyCompacted"))}`, width),
        );
        return;
      }
      if (part.type === "tool") {
        const presentation = screenToolPresentation(
          part.presentation,
          part.activityMessages,
          this.screen,
        );
        const summary = presentation.summary ?? part.name;
        const toolHeader = this.screen.t("toolLabel", {
          p0: inlineMeta(summary),
          p1: screenStatus(part.state, this.screen),
        });
        const stateIcon =
          part.state === "succeeded"
            ? theme.ok("✓")
            : part.state === "failed" || part.state === "cancelled" || part.state === "needs_attention"
              ? theme.error("✕")
              : theme.toolBar("⚙");
        lines.push(fitLine(`  ${stateIcon} ${theme.bold(toolHeader)}`, width));
        for (const detail of presentation.details) {
          const val = inlineMeta(detail.value);
          const styledVal = val.startsWith("+")
            ? theme.diffAdd(val)
            : val.startsWith("-")
              ? theme.diffDel(val)
              : theme.muted(val);
          lines.push(
            fitLine(`    ${theme.dim(`${inlineMeta(detail.label)}:`)} ${styledVal}`, width),
          );
        }
        return;
      }
      const resourceLine = this.screen.t("resource", {
        p0: part.kind,
        p1: part.mediaType === undefined ? "" : ` | ${inlineMeta(part.mediaType)}`,
      });
      lines.push(fitLine(`  ${theme.accent("◇")} ${theme.muted(resourceLine)}`, width));
    });

    return lines;
  }

  private renderEmptyWelcome(width: number): string[] {
    const theme = getTuiTheme();
    const folder = basename(this.workspaceDir) || this.workspaceDir;
    const isZh = this.screen.locale === "zh-CN";
    const lines = [
      "",
      fitLine(`  ${theme.brand("◆ Wanex")}  ${theme.muted(folder)}`, width),
      fitLine(`  ${theme.text(this.screen.t("startWithAQuestionAFileOrATask"))}`, width),
      "",
      fitLine(
        `  ${theme.kbd("/model")} ${theme.muted(isZh ? "切换模型" : "model")}  ` +
          `${theme.kbd("/sessions")} ${theme.muted(isZh ? "会话" : "sessions")}  ` +
          `${theme.kbd("/plan")} ${theme.muted(isZh ? "计划" : "plan")}  ` +
          `${theme.kbd("@file")} ${theme.muted(isZh ? "引用文件" : "mention file")}`,
        width,
      ),
      fitLine(
        `  ${theme.kbd("/commands")} ${theme.muted(isZh ? "命令面板" : "commands")}  ` +
          `${theme.kbd("/theme")} ${theme.muted(isZh ? "深浅主题" : "theme")}  ` +
          `${theme.kbd("Ctrl+B")} ${theme.muted(isZh ? "侧边栏" : "sidebar")}`,
        width,
      ),
    ];
    return lines;
  }

  render(width: number): string[] {
    const safeWidth = Math.max(1, width);
    const theme = getTuiTheme();

    if (this.input.selection?.kind === "team") {
      const text = projectTuiTeamTimeline(this.input.team, this.screen);
      return terminalMultilineText(text)
        .split("\n")
        .flatMap((line) => wrapTextWithAnsi(line, safeWidth))
        .map((line) => fitLine(line, safeWidth));
    }

    const blocks: string[][] = [];
    for (const row of this.input.transcript?.rows ?? []) {
      blocks.push(this.renderRow(row, safeWidth));
    }
    if (this.input.transientAssistantText !== undefined) {
      const spinner = SPINNER_FRAMES[this.spinnerTick] ?? "◐";
      const header = fitLine(
        `${theme.assistantBar("▎")} ${theme.bold(this.screen.t("wanexStreaming"))} ${theme.warn(spinner)}`,
        safeWidth,
      );
      const body = this.renderMarkdownBlock(
        "__transient_stream__",
        this.input.transientAssistantText,
        safeWidth,
        "  ",
      );
      blocks.push([header, ...body]);
    }
    for (const pending of this.input.operation?.steering?.pending ?? []) {
      const line = this.screen.t("guidingCurrentResponsePending", { p0: pending.text });
      blocks.push(this.renderWrappedLines(line, safeWidth, `${theme.warn("↳")} `, theme.warn));
    }

    if (blocks.length === 0) {
      return this.renderEmptyWelcome(safeWidth);
    }

    const output: string[] = [];
    blocks.forEach((block, index) => {
      if (index > 0) output.push("");
      output.push(...block);
    });
    return output;
  }
}

export interface TuiSidebarState {
  readonly home: HomeReadModel | undefined;
  readonly selection: ConversationSelection | undefined;
  readonly attachments: ConversationAttachmentsReadModel | undefined;
  readonly operation: ConversationOperationReadModel | undefined;
  readonly sessionLabel: string;
  readonly workspaceDir: string;
}

export class TuiContextSidebar implements Component {
  private state: TuiSidebarState;

  constructor(
    workspaceDir: string,
    private readonly screen: ScreenLocalization = createScreenLocalization(),
  ) {
    this.state = {
      home: undefined,
      selection: undefined,
      attachments: undefined,
      operation: undefined,
      sessionLabel: screen.t("newConversation"),
      workspaceDir,
    };
  }

  update(next: Omit<TuiSidebarState, "workspaceDir">): void {
    this.state = { ...this.state, ...next };
  }

  invalidate(): void {}

  render(width: number): string[] {
    const theme = getTuiTheme();
    const safeWidth = Math.max(12, width);
    const innerWidth = Math.max(8, safeWidth - 2);
    const isZh = this.screen.locale === "zh-CN";
    const row = (content: string) =>
      `${theme.border("│")} ${fitLine(content, innerWidth)}`;

    const folder = inlineMeta(basename(this.state.workspaceDir) || this.state.workspaceDir);
    const modelId = inlineMeta(this.state.home?.providerReadiness.activeEndpoint?.model.id ?? "—");
    const safeSessionLabel = inlineMeta(this.state.sessionLabel);
    const ready = this.state.home?.providerReadiness.canRun === true;
    const attachmentCount = this.state.attachments?.attachments.length ?? 0;
    const opState = this.state.operation?.state;
    const themeLabel = getTuiThemeMode() === "dark" ? (isZh ? "深色" : "Dark") : (isZh ? "浅色" : "Light");

    const lines = [
      row(theme.accentBold(isZh ? "工作区" : "Workspace")),
      row(theme.text(folder)),
      row(""),
      row(theme.accentBold(isZh ? "当前会话" : "Session")),
      row(theme.muted(safeSessionLabel)),
      row(""),
      row(theme.accentBold(isZh ? "模型" : "Model")),
      row(`${ready ? theme.ok("●") : theme.warn("○")} ${theme.text(modelId)}`),
      row(""),
      row(theme.accentBold(isZh ? "状态" : "Status")),
      row(theme.muted(`${isZh ? "主题" : "Theme"}: ${themeLabel}`)),
      row(theme.muted(`${isZh ? "附件" : "Files"}: ${attachmentCount}`)),
      ...(opState ? [row(theme.muted(`${isZh ? "任务" : "Run"}: ${screenStatus(opState, this.screen)}`))] : []),
      row(""),
      row(theme.accentBold(isZh ? "快捷命令" : "Commands")),
      row(`${theme.kbd("/model")} ${theme.dim(isZh ? "模型" : "model")}`),
      row(`${theme.kbd("/sessions")} ${theme.dim(isZh ? "会话" : "sessions")}`),
      row(`${theme.kbd("/plan")} ${theme.dim(isZh ? "计划" : "plan")}`),
      row(`${theme.kbd("/goal")} ${theme.dim(isZh ? "目标" : "goal")}`),
      row(`${theme.kbd("/theme")} ${theme.dim(isZh ? "主题" : "theme")}`),
      row(`${theme.kbd("Ctrl+B")} ${theme.dim(isZh ? "隐藏" : "hide")}`),
    ];
    return lines;
  }
}
