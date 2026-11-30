import {
  CombinedAutocompleteProvider,
  type SlashCommand,
} from "@earendil-works/pi-tui";

export type TuiSlashCommandId =
  | "new"
  | "sessions"
  | "model"
  | "commands"
  | "plan"
  | "goal"
  | "side"
  | "attachments"
  | "providers"
  | "sidebar"
  | "theme"
  | "lang"
  | "stop"
  | "quit";

export interface TuiSlashCommandDef {
  readonly id: TuiSlashCommandId;
  readonly name: string;
  readonly aliases?: readonly string[];
  readonly descriptionEn: string;
  readonly descriptionZh: string;
}

export const TUI_SLASH_COMMANDS: readonly TuiSlashCommandDef[] = [
  { id: "new", name: "new", descriptionEn: "Start a new conversation", descriptionZh: "新建对话" },
  { id: "sessions", name: "sessions", aliases: ["open"], descriptionEn: "Switch conversation or group (Ctrl+O)", descriptionZh: "切换会话或群聊 (Ctrl+O)" },
  { id: "model", name: "model", aliases: ["models"], descriptionEn: "Choose active model (F2)", descriptionZh: "切换当前模型 (F2)" },
  { id: "commands", name: "commands", aliases: ["cmd"], descriptionEn: "Open command palette (Ctrl+P)", descriptionZh: "打开命令面板 (Ctrl+P)" },
  { id: "plan", name: "plan", descriptionEn: "Open Plan workflow (F4)", descriptionZh: "打开计划工作流 (F4)" },
  { id: "goal", name: "goal", descriptionEn: "Open Goal workflow (F5)", descriptionZh: "打开目标工作流 (F5)" },
  { id: "side", name: "side", descriptionEn: "Ask an ephemeral Side Query (F6)", descriptionZh: "发起临时侧边提问 (F6)" },
  { id: "attachments", name: "attachments", aliases: ["attach"], descriptionEn: "Manage attachments (F3)", descriptionZh: "管理附件 (F3)" },
  { id: "providers", name: "providers", descriptionEn: "Manage model providers (F8)", descriptionZh: "管理模型提供商 (F8)" },
  { id: "sidebar", name: "sidebar", descriptionEn: "Toggle context sidebar (Ctrl+B)", descriptionZh: "开关右侧上下文栏 (Ctrl+B)" },
  { id: "theme", name: "theme", descriptionEn: "Toggle dark / light terminal theme", descriptionZh: "切换终端深浅主题" },
  { id: "lang", name: "lang", aliases: ["language"], descriptionEn: "Change display language (F9)", descriptionZh: "切换界面语言 (F9)" },
  { id: "stop", name: "stop", descriptionEn: "Stop active response (Ctrl+X)", descriptionZh: "停止当前生成 (Ctrl+X)" },
  { id: "quit", name: "quit", aliases: ["exit"], descriptionEn: "Exit Wanex TUI (Ctrl+Q)", descriptionZh: "退出 Wanex TUI (Ctrl+Q)" },
];

const COMMAND_LOOKUP = new Map<string, TuiSlashCommandId>();
for (const def of TUI_SLASH_COMMANDS) {
  COMMAND_LOOKUP.set(def.name, def.id);
  for (const alias of def.aliases ?? []) {
    COMMAND_LOOKUP.set(alias, def.id);
  }
}

export function matchTuiSlashCommand(input: string): TuiSlashCommandId | undefined {
  const trimmed = input.trim();
  if (!trimmed.startsWith("/") || trimmed.includes("\n") || trimmed.includes(" ")) {
    return undefined;
  }
  return COMMAND_LOOKUP.get(trimmed.slice(1).toLowerCase());
}

export function createTuiAutocompleteProvider(
  basePath: string,
  isChinese: () => boolean,
): CombinedAutocompleteProvider {
  const commands: SlashCommand[] = TUI_SLASH_COMMANDS.map((def) => ({
    name: def.name,
    get description() {
      return isChinese() ? def.descriptionZh : def.descriptionEn;
    },
  }));
  return new CombinedAutocompleteProvider(commands, basePath);
}
