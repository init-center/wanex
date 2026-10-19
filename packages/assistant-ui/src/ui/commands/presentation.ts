import type { TFunction } from "i18next";
import type { CommandPaletteItem } from "../../application/model.js";

function builtinStatus(command: CommandPaletteItem): boolean {
  return command.id === "assistant.status" && command.sourceKind === "builtin" && command.sourceId === "assistant.backend" && command.trust === "trusted" && command.handlerRef === "wanex.assistant.backend.status";
}

export function commandTitle(command: CommandPaletteItem, t: TFunction<"commands">): string {
  return builtinStatus(command) ? t("builtinStatus") : command.title;
}

export function commandCategory(command: CommandPaletteItem, t: TFunction<"commands">): string | undefined {
  return builtinStatus(command) && command.category === "system" ? t("systemCategory") : command.category;
}
