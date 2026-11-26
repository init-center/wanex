import type {
  TeamConversationSummary,
  TeamMessageReadModel,
  TeamParticipantReadModel,
} from "@wanex/assistant/surface";
import type { ConversationHistoryRow } from "../../application/model.js";

export interface ConversationExportLabels {
  readonly untitled: string;
  readonly user: string;
  readonly assistant: string;
  readonly system: string;
}

export interface TeamConversationExportLabels extends ConversationExportLabels {
  readonly modeLabel?: string;
}

/** Formats visible conversation messages into portable GitHub-flavored Markdown. */
export function formatConversationMarkdown({
  title,
  rows,
  labels,
}: {
  readonly title?: string | undefined;
  readonly rows: readonly ConversationHistoryRow[];
  readonly labels: ConversationExportLabels;
}): string {
  const heading = (title ?? "").trim() || labels.untitled;
  const blocks: string[] = [`# ${heading}`];

  for (const row of rows) {
    if (row.superseded || row.role === "tool") continue;
    if (row.presentation === "goal_continuation") continue;
    const contentParts: string[] = [];
    for (const part of row.parts) {
      if (part.type === "text" && part.text.trim().length > 0) {
        contentParts.push(part.text.trim());
      } else if (part.type === "resource") {
        const label = part.label?.trim() || part.resourceId;
        contentParts.push(`> [${part.kind}] ${label}`);
      }
    }
    if (contentParts.length === 0) continue;
    const roleLabel =
      row.role === "user"
        ? labels.user
        : row.role === "assistant"
          ? labels.assistant
          : labels.system;
    const stamp =
      Number.isFinite(row.createdAt) && row.createdAt > 0
        ? ` · ${new Date(row.createdAt).toISOString().slice(0, 16).replace("T", " ")} UTC`
        : "";
    blocks.push(`## ${roleLabel}${stamp}\n\n${contentParts.join("\n\n")}`);
  }

  return `${blocks.join("\n\n---\n\n")}\n`;
}

/** Formats visible Team / Group conversation messages into portable GitHub-flavored Markdown. */
export function formatTeamConversationMarkdown({
  title,
  mode,
  participants,
  messages,
  labels,
}: {
  readonly title?: string | undefined;
  readonly mode?: TeamConversationSummary["mode"] | undefined;
  readonly participants: readonly TeamParticipantReadModel[];
  readonly messages: readonly TeamMessageReadModel[];
  readonly labels: TeamConversationExportLabels;
}): string {
  const heading = (title ?? "").trim() || labels.untitled;
  const participantMap = new Map(participants.map((member) => [member.participantId, member]));
  const activeMembers = participants
    .filter((member) => member.kind === "agent" && member.state === "active")
    .map((member) => member.displayName.trim())
    .filter((name) => name.length > 0);
  const metaParts: string[] = [];
  if (labels.modeLabel?.trim()) metaParts.push(labels.modeLabel.trim());
  else if (mode) metaParts.push(mode);
  if (activeMembers.length > 0) metaParts.push(activeMembers.join(", "));
  const blocks: string[] = [
    metaParts.length > 0 ? `# ${heading}\n\n_${metaParts.join(" · ")}_` : `# ${heading}`,
  ];

  for (const message of messages) {
    if (message.continuesDeliveryId !== undefined) continue;
    const contentParts: string[] = [];
    for (const part of message.content) {
      if (part.type === "text" && part.text.trim().length > 0) {
        contentParts.push(part.text.trim());
      } else if (part.type !== "text") {
        const detail = part.mediaType ? `${part.mediaType} (${part.resourceId})` : part.resourceId;
        contentParts.push(`> [${part.kind}] ${detail}`);
      }
    }
    if (contentParts.length === 0) continue;
    const participant = participantMap.get(message.authorParticipantId);
    const speaker =
      message.authorSnapshot?.name?.trim() ||
      participant?.displayName?.trim() ||
      (participant?.kind === "user"
        ? labels.user
        : participant?.kind === "agent" || message.authorSnapshot !== undefined
          ? labels.assistant
          : labels.system);
    const stamp =
      Number.isFinite(message.createdAt) && message.createdAt > 0
        ? ` · ${new Date(message.createdAt).toISOString().slice(0, 16).replace("T", " ")} UTC`
        : "";
    blocks.push(`## ${speaker}${stamp}\n\n${contentParts.join("\n\n")}`);
  }

  return `${blocks.join("\n\n---\n\n")}\n`;
}

function sanitizeFilenameStem(title: string | undefined, fallback: string): string {
  return (
    (title ?? "")
      .trim()
      .replace(/[/\\:*?"<>|\u0000-\u001f]+/gu, "_")
      .slice(0, 80) || fallback
  );
}

function triggerTextDownload(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Triggers a local UTF-8 Markdown file download without any network round-trip. */
export function downloadConversationMarkdown(title: string | undefined, markdown: string): void {
  const stem = sanitizeFilenameStem(title, "conversation");
  const filename = stem.endsWith(".md") ? stem : `${stem}.md`;
  triggerTextDownload(filename, markdown, "text/markdown;charset=utf-8");
}

/** Downloads a single assistant reply as a local UTF-8 Markdown file. */
export function downloadReplyMarkdown(title: string | undefined, markdown: string): void {
  const stem = sanitizeFilenameStem(title, "reply").replace(/\.md$/iu, "");
  const filename = stem === "reply" ? "reply.md" : `${stem}-reply.md`;
  const body = markdown.endsWith("\n") ? markdown : `${markdown}\n`;
  triggerTextDownload(filename, body, "text/markdown;charset=utf-8");
}

const CODE_FILENAMES: Readonly<Record<string, string>> = {
  dockerfile: "Dockerfile",
  docker: "Dockerfile",
  makefile: "Makefile",
  mermaid: "diagram.mmd",
};

const CODE_EXTENSIONS: Readonly<Record<string, string>> = {
  ts: "ts", typescript: "ts", mts: "mts", cts: "cts", tsx: "tsx",
  js: "js", javascript: "js", mjs: "mjs", cjs: "cjs", jsx: "jsx",
  py: "py", python: "py",
  rs: "rs", rust: "rs",
  go: "go",
  java: "java",
  c: "c", h: "h",
  cpp: "cpp", cc: "cpp", cxx: "cpp", hpp: "hpp",
  cs: "cs", csharp: "cs",
  rb: "rb", ruby: "rb",
  php: "php",
  swift: "swift",
  kt: "kt", kotlin: "kt",
  sh: "sh", bash: "sh", zsh: "sh", shell: "sh",
  sql: "sql",
  json: "json", jsonc: "json",
  yaml: "yaml", yml: "yaml",
  toml: "toml", ini: "ini",
  css: "css", scss: "scss",
  html: "html", htm: "html", xml: "xml", svg: "svg",
  md: "md", markdown: "md", mdx: "mdx",
  diff: "diff", patch: "patch",
  graphql: "graphql", gql: "graphql",
};

/** Infers a sensible filename for a fenced code block language tag. */
export function codeBlockFilename(language: string): string {
  const normalized = language.trim().toLowerCase();
  if (normalized in CODE_FILENAMES) return CODE_FILENAMES[normalized]!;
  const ext = CODE_EXTENSIONS[normalized] ?? "txt";
  return `snippet.${ext}`;
}

/** Downloads a single fenced code block as a local UTF-8 file. */
export function downloadCodeBlock(language: string, source: string): void {
  const body = source.endsWith("\n") ? source : `${source}\n`;
  triggerTextDownload(codeBlockFilename(language), body, "text/plain;charset=utf-8");
}
