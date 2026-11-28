import type {
  WorkspaceContentMatch,
  WorkspaceFilePreview,
  WorkspaceGitDiff,
  WorkspaceGitEntry,
} from "../../workbench/bridge.js";

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function statusBadge(entry: WorkspaceGitEntry): string {
  if (entry.untracked) return "?";
  const code = (entry.indexStatus !== " " ? entry.indexStatus : entry.workTreeStatus).trim();
  return code || "M";
}

export function formatAdoptedFile(preview: WorkspaceFilePreview): string {
  const fence = preview.content.includes("```") ? "~~~~" : "```";
  const body = preview.content.slice(0, 20_000);
  return `${preview.relativePath}\n${fence}${preview.language === "text" ? "" : preview.language}\n${body}\n${fence}`;
}

export function formatAdoptedDiff(diff: WorkspaceGitDiff): string {
  const fence = diff.diff.includes("```") ? "~~~~" : "```";
  const body = diff.diff.slice(0, 20_000);
  return `${diff.relativePath}${diff.staged ? " (staged)" : ""}\n${fence}diff\n${body}\n${fence}`;
}

export interface CodeSelectionSnippet {
  readonly startLine: number;
  readonly endLine: number;
  readonly text: string;
}

export function formatLineRangeLabel(startLine: number, endLine: number): string {
  return startLine === endLine ? `L${startLine}` : `L${startLine}-L${endLine}`;
}

export function resolveLineRangeInText(
  content: string,
  selectedText: string,
  charOffset?: number,
): CodeSelectionSnippet | undefined {
  const trimmed = selectedText.replace(/\r\n/gu, "\n");
  if (trimmed.trim().length === 0) return undefined;
  const normalizedContent = content.replace(/\r\n/gu, "\n");
  const startIndex =
    charOffset !== undefined && charOffset >= 0 && charOffset <= normalizedContent.length
      ? charOffset
      : normalizedContent.indexOf(trimmed);
  if (startIndex < 0) return undefined;
  let startLine = 1;
  for (let i = 0; i < startIndex; i += 1) {
    if (normalizedContent[i] === "\n") startLine += 1;
  }
  const withoutTrailingNewline = trimmed.endsWith("\n") ? trimmed.slice(0, -1) : trimmed;
  let lineBreaks = 0;
  for (let i = 0; i < withoutTrailingNewline.length; i += 1) {
    if (withoutTrailingNewline[i] === "\n") lineBreaks += 1;
  }
  return {
    startLine,
    endLine: startLine + lineBreaks,
    text: withoutTrailingNewline,
  };
}

export function formatLineRangeMention(
  preview: Pick<WorkspaceFilePreview, "relativePath" | "language">,
  snippet: CodeSelectionSnippet,
): string {
  const fence = snippet.text.includes("```") ? "~~~~" : "```";
  const lang = preview.language === "text" ? "" : preview.language;
  const ref = `@${preview.relativePath}#${formatLineRangeLabel(snippet.startLine, snippet.endLine)}`;
  return `${ref}\n${fence}${lang}\n${snippet.text.slice(0, 12_000)}\n${fence}`;
}

export function ancestorDirectories(relativePath: string): readonly string[] {
  const parts = relativePath.split("/").filter(Boolean);
  const dirs: string[] = [""];
  for (let i = 0; i < parts.length - 1; i += 1) {
    dirs.push(parts.slice(0, i + 1).join("/"));
  }
  return dirs;
}

export function formatGitActionPrompt(
  prompt: string,
  entries: readonly WorkspaceGitEntry[],
  activeDiff?: WorkspaceGitDiff,
): string {
  const list = entries
    .slice(0, 25)
    .map((entry) => `- ${statusBadge(entry)} @${entry.path}`)
    .join("\n");
  const overflow = entries.length > 25 ? `\n- … (+${entries.length - 25} more)` : "";
  const sections = [prompt];
  if (list.length > 0) sections.push(`${list}${overflow}`);
  if (activeDiff && !activeDiff.empty) sections.push(formatAdoptedDiff(activeDiff));
  return sections.join("\n\n");
}

export function formatContentMatchMention(match: WorkspaceContentMatch): string {
  const fence = match.preview.includes("```") ? "~~~~" : "```";
  return `@${match.path}#L${match.line}\n${fence}\n${match.preview}\n${fence}`;
}
