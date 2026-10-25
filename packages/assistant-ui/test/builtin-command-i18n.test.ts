import { expect, it } from "vite-plus/test";
import type { CommandPaletteItem } from "../src/application/model.js";
import { createAppI18n } from "../src/i18n/instance.js";
import { commandTitle, commandCategory } from "../src/ui/commands/presentation.js";

it("localizes only the verified visible builtin, not matching plugin IDs or user titles", () => {
  const command = { id: "assistant.status", name: "status", title: "Status", category: "system", sourceKind: "builtin", sourceId: "assistant.backend", trust: "trusted", handlerRef: "wanex.assistant.backend.status" } as CommandPaletteItem;
  const t = createAppI18n("zh-CN").getFixedT("zh-CN", "commands");
  expect(commandTitle(command, t)).toBe("状态"); expect(commandCategory(command, t)).toBe("系统");
  for (const field of ["id", "sourceKind", "sourceId", "trust", "handlerRef"] as const) {
    const custom = { ...command, [field]: "custom", title: "User-authored Status" };
    expect(commandTitle(custom, t)).toBe("User-authored Status"); expect(commandCategory(custom, t)).toBe("system");
  }
  expect(commandTitle(command, createAppI18n("en").getFixedT("en", "commands"))).toBe("Status");
});
