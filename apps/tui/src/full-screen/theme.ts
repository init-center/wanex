import {
  type EditorTheme,
  getTerminalColorMode,
  type MarkdownTheme,
  type SelectListTheme,
  rgbColor,
  styleText,
  truncateToWidth,
  visibleWidth,
} from "@earendil-works/pi-tui";
import { highlightTerminalCode } from "./syntax";

export type TuiThemeMode = "dark" | "light";

export interface TuiPalette {
  readonly mode: TuiThemeMode;
  readonly brand: (text: string) => string;
  readonly accent: (text: string) => string;
  readonly accentBold: (text: string) => string;
  readonly secondary: (text: string) => string;
  readonly text: (text: string) => string;
  readonly bold: (text: string) => string;
  readonly muted: (text: string) => string;
  readonly dim: (text: string) => string;
  readonly border: (text: string) => string;
  readonly ok: (text: string) => string;
  readonly warn: (text: string) => string;
  readonly error: (text: string) => string;
  readonly userBar: (text: string) => string;
  readonly assistantBar: (text: string) => string;
  readonly toolBar: (text: string) => string;
  readonly thinking: (text: string) => string;
  readonly code: (text: string) => string;
  readonly codeBlock: (text: string) => string;
  readonly diffAdd: (text: string) => string;
  readonly diffDel: (text: string) => string;
  readonly diffHunk: (text: string) => string;
  readonly selectedBg: (text: string) => string;
  readonly pill: (text: string) => string;
  readonly kbd: (text: string) => string;
  readonly scrollbarTrack: (text: string) => string;
  readonly scrollbarThumb: (text: string) => string;
}

function colorMode() {
  return getTerminalColorMode();
}

function fg(r: number, g: number, b: number, extra?: { bold?: boolean; italic?: boolean; dim?: boolean; underline?: boolean; strikethrough?: boolean }) {
  const color = rgbColor(r, g, b);
  return (text: string) => styleText(text, { fg: color, ...extra }, colorMode());
}

function pillStyle(
  fgRgb: readonly [number, number, number],
  bgRgb: readonly [number, number, number],
  bold = false,
) {
  const f = rgbColor(fgRgb[0], fgRgb[1], fgRgb[2]);
  const b = rgbColor(bgRgb[0], bgRgb[1], bgRgb[2]);
  return (text: string) => styleText(text, { fg: f, bg: b, bold }, colorMode());
}

const DARK_PALETTE: TuiPalette = {
  mode: "dark",
  brand: fg(122, 162, 247, { bold: true }),       // Lunar Moon indigo-cyan
  accent: fg(122, 162, 247),
  accentBold: fg(122, 162, 247, { bold: true }),
  secondary: fg(187, 154, 247),                   // Soft lavender
  text: (text) => text,
  bold: (text) => styleText(text, { bold: true }, colorMode()),
  muted: fg(138, 146, 178),
  dim: fg(96, 104, 134),
  border: fg(65, 72, 104),
  ok: fg(158, 206, 106),                          // Emerald
  warn: fg(224, 175, 104),                        // Amber
  error: fg(247, 118, 142, { bold: true }),       // Coral red
  userBar: fg(122, 162, 247, { bold: true }),
  assistantBar: fg(187, 154, 247, { bold: true }),
  toolBar: fg(224, 175, 104),
  thinking: fg(128, 136, 168, { italic: true }),
  code: fg(125, 207, 255),
  codeBlock: fg(192, 202, 245),
  diffAdd: fg(158, 206, 106),
  diffDel: fg(247, 118, 142),
  diffHunk: fg(125, 207, 255, { bold: true }),
  selectedBg: pillStyle([230, 236, 255], [46, 56, 86], true),
  pill: pillStyle([220, 228, 252], [41, 46, 66], true),
  kbd: fg(169, 177, 214, { bold: true }),
  scrollbarTrack: fg(52, 58, 82),
  scrollbarThumb: fg(122, 162, 247),
};

const LIGHT_PALETTE: TuiPalette = {
  mode: "light",
  brand: fg(46, 88, 214, { bold: true }),         // Lunar Light indigo
  accent: fg(46, 88, 214),
  accentBold: fg(46, 88, 214, { bold: true }),
  secondary: fg(124, 58, 237),                    // Deep violet
  text: (text) => text,
  bold: (text) => styleText(text, { bold: true }, colorMode()),
  muted: fg(100, 116, 139),
  dim: fg(148, 163, 184),
  border: fg(203, 213, 225),
  ok: fg(22, 128, 60),
  warn: fg(180, 83, 9),
  error: fg(220, 38, 38, { bold: true }),
  userBar: fg(46, 88, 214, { bold: true }),
  assistantBar: fg(124, 58, 237, { bold: true }),
  toolBar: fg(180, 83, 9),
  thinking: fg(100, 116, 139, { italic: true }),
  code: fg(15, 118, 110),
  codeBlock: fg(30, 41, 59),
  diffAdd: fg(22, 128, 60),
  diffDel: fg(220, 38, 38),
  diffHunk: fg(3, 105, 161, { bold: true }),
  selectedBg: pillStyle([15, 23, 42], [219, 234, 254], true),
  pill: pillStyle([30, 41, 59], [226, 232, 240], true),
  kbd: fg(51, 65, 85, { bold: true }),
  scrollbarTrack: fg(226, 232, 240),
  scrollbarThumb: fg(46, 88, 214),
};

export function detectTuiThemeModeFromColorFgBg(
  colorFgBg: string | undefined,
): TuiThemeMode {
  if (typeof colorFgBg === "string") {
    const parts = colorFgBg.split(";");
    const bg = Number(parts.at(-1));
    if (Number.isFinite(bg) && bg >= 7 && bg !== 8) {
      return "light";
    }
  }
  return "dark";
}

let activeMode: TuiThemeMode = "dark";

export function getTuiThemeMode(): TuiThemeMode {
  return activeMode;
}

export function setTuiThemeMode(mode: TuiThemeMode): TuiPalette {
  activeMode = mode;
  return getTuiTheme();
}

export function toggleTuiThemeMode(): TuiPalette {
  return setTuiThemeMode(activeMode === "dark" ? "light" : "dark");
}

export function getTuiTheme(): TuiPalette {
  return activeMode === "light" ? LIGHT_PALETTE : DARK_PALETTE;
}

export const tuiSelectListTheme: SelectListTheme = {
  selectedPrefix: (text) => getTuiTheme().accentBold(text),
  selectedText: (text) => getTuiTheme().selectedBg(text),
  description: (text) => getTuiTheme().muted(text),
  scrollInfo: (text) => getTuiTheme().dim(text),
  noMatch: (text) => getTuiTheme().muted(text),
};

export const tuiEditorTheme: EditorTheme = {
  borderColor: (text) => getTuiTheme().border(text),
  selectList: tuiSelectListTheme,
};

export const tuiMarkdownTheme: MarkdownTheme = {
  heading: (text) => getTuiTheme().accentBold(text),
  link: (text) => styleText(text, { fg: activeMode === "light" ? rgbColor(46, 88, 214) : rgbColor(122, 162, 247), underline: true }, colorMode()),
  linkUrl: (text) => getTuiTheme().dim(text),
  code: (text) => getTuiTheme().code(text),
  codeBlock: (text) => getTuiTheme().codeBlock(text),
  codeBlockBorder: (text) => getTuiTheme().border(text),
  quote: (text) => getTuiTheme().thinking(text),
  quoteBorder: (text) => getTuiTheme().border(text),
  hr: (text) => getTuiTheme().border(text),
  listBullet: (text) => getTuiTheme().accent(text),
  bold: (text) => getTuiTheme().bold(text),
  italic: (text) => styleText(text, { italic: true }, colorMode()),
  strikethrough: (text) => styleText(text, { strikethrough: true }, colorMode()),
  underline: (text) => styleText(text, { underline: true }, colorMode()),
  highlightCode: (code, lang) => highlightTerminalCode(code, lang, getTuiTheme()),
  codeBlockIndent: "  ",
};

/** Render a crisp rounded Unicode bordered box for overlays and dialogs. */
export function renderBoxedOverlay(
  title: string,
  bodyLines: readonly string[],
  width: number,
  footer?: string,
): string[] {
  const theme = getTuiTheme();
  const safeWidth = Math.max(24, width);
  const innerWidth = Math.max(1, safeWidth - 4);
  const cleanTitle = truncateToWidth(title, Math.max(1, safeWidth - 6));
  const titleWidth = visibleWidth(cleanTitle);
  const topFill = Math.max(1, safeWidth - titleWidth - 5);
  const top = `${theme.border("╭─ ")}${theme.accentBold(cleanTitle)}${theme.border(` ${"─".repeat(topFill)}╮`)}`;
  const frameLine = (line: string) => {
    const fitted = visibleWidth(line) > innerWidth ? truncateToWidth(line, innerWidth) : line;
    const pad = Math.max(0, innerWidth - visibleWidth(fitted));
    return `${theme.border("│")} ${fitted}${" ".repeat(pad)} ${theme.border("│")}`;
  };
  const lines = [top, ...bodyLines.map(frameLine)];
  if (footer !== undefined && footer.length > 0) {
    lines.push(theme.border(`├${"─".repeat(safeWidth - 2)}┤`));
    lines.push(frameLine(theme.muted(footer)));
  }
  lines.push(theme.border(`╰${"─".repeat(safeWidth - 2)}╯`));
  return lines;
}
