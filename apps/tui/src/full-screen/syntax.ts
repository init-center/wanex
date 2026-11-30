import type { TuiPalette } from "./theme";

const MAX_HIGHLIGHT_LINE_CHARS = 1024;

const KEYWORDS = new Set([
  "async", "await", "break", "case", "catch", "class", "const", "continue",
  "default", "def", "defer", "do", "elif", "else", "enum", "export", "extends",
  "false", "finally", "fn", "for", "from", "func", "function", "go", "if",
  "impl", "import", "in", "interface", "let", "loop", "match", "mod", "mut",
  "new", "nil", "none", "null", "package", "private", "protected", "pub",
  "public", "readonly", "return", "self", "static", "struct", "super", "switch",
  "this", "throw", "trait", "true", "try", "type", "typeof", "undefined",
  "unsafe", "use", "var", "void", "where", "while", "yield",
]);

function highlightDiffLine(line: string, theme: TuiPalette): string {
  if (line.startsWith("+++") || line.startsWith("---")) return theme.accentBold(line);
  if (line.startsWith("@@")) return theme.diffHunk(line);
  if (line.startsWith("+")) return theme.diffAdd(line);
  if (line.startsWith("-")) return theme.diffDel(line);
  return theme.codeBlock(line);
}

function highlightCodeLine(line: string, theme: TuiPalette): string {
  if (line.length === 0 || line.length > MAX_HIGHLIGHT_LINE_CHARS) {
    return theme.codeBlock(line);
  }
  const trimmed = line.trimStart();
  if (trimmed.startsWith("//") || trimmed.startsWith("#") || trimmed.startsWith("-- ")) {
    return theme.thinking(line);
  }

  let out = "";
  let i = 0;
  while (i < line.length) {
    const ch = line[i]!;
    // Inline // comment
    if (ch === "/" && line[i + 1] === "/") {
      out += theme.thinking(line.slice(i));
      break;
    }
    // Quoted strings
    if (ch === '"' || ch === "'" || ch === "`") {
      let j = i + 1;
      while (j < line.length) {
        if (line[j] === "\\") {
          j += 2;
          continue;
        }
        if (line[j] === ch) {
          j += 1;
          break;
        }
        j += 1;
      }
      out += theme.ok(line.slice(i, j));
      i = j;
      continue;
    }
    // Numbers
    if (ch >= "0" && ch <= "9" && (i === 0 || !/[A-Za-z0-9_$]/.test(line[i - 1]!))) {
      let j = i + 1;
      while (j < line.length && /[0-9a-fA-FxXoObB._]/.test(line[j]!)) j += 1;
      out += theme.warn(line.slice(i, j));
      i = j;
      continue;
    }
    // Identifiers / keywords / PascalCase types
    if ((ch >= "A" && ch <= "Z") || (ch >= "a" && ch <= "z") || ch === "_" || ch === "$") {
      let j = i + 1;
      while (j < line.length && /[A-Za-z0-9_$]/.test(line[j]!)) j += 1;
      const word = line.slice(i, j);
      if (KEYWORDS.has(word)) {
        out += theme.secondary(word);
      } else if (word[0]! >= "A" && word[0]! <= "Z" && word.length > 1 && /[a-z]/.test(word)) {
        out += theme.accent(word);
      } else {
        out += theme.codeBlock(word);
      }
      i = j;
      continue;
    }
    // Plain punctuation/whitespace batch
    let j = i + 1;
    while (
      j < line.length &&
      line[j] !== '"' &&
      line[j] !== "'" &&
      line[j] !== "`" &&
      !(line[j] === "/" && line[j + 1] === "/") &&
      !/[A-Za-z0-9_$]/.test(line[j]!)
    ) {
      j += 1;
    }
    out += theme.codeBlock(line.slice(i, j));
    i = j;
  }
  return out;
}

/** Zero-dependency terminal syntax & unified-diff highlighter for pi-tui Markdown. */
export function highlightTerminalCode(
  code: string,
  lang: string | undefined,
  theme: TuiPalette,
): string[] {
  const normalized = (lang ?? "").trim().toLowerCase();
  const lines = code.split("\n");
  if (normalized === "diff" || normalized === "patch") {
    return lines.map((line) => highlightDiffLine(line, theme));
  }
  if (normalized === "text" || normalized === "txt" || normalized === "plaintext") {
    return lines.map((line) => theme.codeBlock(line));
  }
  return lines.map((line) => highlightCodeLine(line, theme));
}
