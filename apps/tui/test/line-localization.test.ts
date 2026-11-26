import { describe, expect, it, vi } from "vite-plus/test"
import type { LanguagePreference } from "@wanex/assistant"
import type { SurfaceClient } from "@wanex/assistant/surface"
import { createLineLocalization, lineEn, lineZhCN, lineLocale, terminalClientLanguages } from "../src/i18n/line.js"
import { main } from "../src/cli/index.js"
import { parseTuiLineCommand } from "../src/line-session/parser/index.js"
import { runTuiLineSession } from "../src/line-session/session.js"
import { collectTuiCommandInput } from "../src/input/guided.js"
import { renderTuiWorkbench } from "../src/presentation/workbench.js"
import { renderTuiFrame } from "../src/presentation/frame.js"
import { okJson } from "../src/cli/result.js"
import type { TuiSurface, TuiSurfaceSnapshot } from "../src/model.js"
import { collectTuiProviderSetup } from "../src/provider/onboarding.js"
import { renderTerminalActivityMessage, renderTerminalActivityValue } from "../src/presentation/activity.js"
import { LinePresentationError } from "../src/i18n/line.js"
import { fail } from "../src/cli/result.js"
import { terminalCommandTitle } from "../src/presentation/builtin-command.js"
import { TuiVirtualTerminal } from "./full-screen/virtual-terminal.js"

function fixture(language?: LanguagePreference, failPreference = false) {
  const preferences = { language, theme: "system", density: "comfortable" }
  const snapshot = {
    kind: "tui.snapshot", generatedAt: 123,
    status: { ok: true, value: { state: { preferences } } },
    home: { ok: true, value: { providerReadiness: { status: "ready" } } },
    settings: { ok: true, value: { renderer: { mode: "chat", layout: "standard", preferences }, profile: { activeModelEndpointId: "literal-model" } } },
    descriptor: { ok: true, value: { commandCount: 0 } },
    commandCatalog: { ok: true, value: { commands: [], diagnostics: [] } },
    conversation: { ok: true, value: { kind: "assistant.conversation-operation.untracked" } },
    goal: { ok: true, value: { kind: "assistant.goal.no-session" } },
    events: { ok: true, events: [] }, diagnostics: []
  } as unknown as TuiSurfaceSnapshot
  const unsubscribe = vi.fn()
  const subscribe = vi.fn(() => unsubscribe)
  const updatePreferences = vi.fn(async (request: { preferences: { language: LanguagePreference } }) => {
    if (failPreference) throw new Error("literal preference failure")
    preferences.language = request.preferences.language
    return { ok: true, value: { preferences } }
  })
  const refresh = vi.fn(async () => snapshot)
  const surface: TuiSurface = {
    client: { subscribeSurfaceEvents: subscribe, updatePreferences } as unknown as SurfaceClient,
    snapshot: () => snapshot, refresh
  }
  return { surface, updatePreferences, subscribe, refresh, unsubscribe, preferences }
}

async function* lines(...values: string[]) { yield* values }

describe("line terminal localization", () => {
  it("adopts another client's persisted language on canonical refresh using the same instance and subscription", async () => {
    const f = fixture("en")
    const localization = createLineLocalization("en")
    let output = ""
    async function* input() {
      f.preferences.language = "zh-CN"
      yield "refresh"
      yield "ask"
      yield "quit"
    }
    await runTuiLineSession({ surface: f.surface, localization, input: input(), write: (text) => { output += text } })
    expect(localization.resolvedLanguage).toBe("zh-CN")
    expect(output).toContain("已刷新\n工作台")
    expect(output).toContain("错误：ask 需要文本")
    expect(f.refresh).toHaveBeenCalledTimes(1)
    expect(f.subscribe).toHaveBeenCalledTimes(1)
    expect(f.unsubscribe).toHaveBeenCalledTimes(1)
    expect(f.updatePreferences).not.toHaveBeenCalled()
  })

  it("keeps an explicit startup override on refresh until a successful local language choice", async () => {
    const f = fixture("zh-CN")
    let output = ""
    await runTuiLineSession({ surface: f.surface, language: "en", input: lines("refresh", "language zh-CN", "refresh", "quit"), write: (text) => { output += text } })
    expect(output).toContain("refreshed\nWorkbench")
    expect(output).toContain("已刷新\n工作台")
    expect(f.updatePreferences).toHaveBeenCalledExactlyOnceWith({ preferences: { language: "zh-CN" } })
    expect(f.subscribe).toHaveBeenCalledTimes(1)
  })
  it("switches display through the preference owner with no reads, replay, refresh, or resubscribe", async () => {
    const f = fixture()
    const output: string[] = []
    const result = await runTuiLineSession({ surface: f.surface, input: lines("language zh-CN", "help", "ask", "quit"), write: (text) => { output.push(text) } })
    expect(output.join("")).toContain("Type help for commands.")
    expect(output.join("")).toContain("语言：zh-CN\n")
    expect(output.join("")).toContain("命令：\n")
    expect(output.join("")).toContain("错误：ask 需要文本\n")
    expect(output.join("")).toContain("再见\n")
    expect(result.errorCount).toBe(1)
    expect(f.updatePreferences).toHaveBeenCalledExactlyOnceWith({ preferences: { language: "zh-CN" } })
    expect(f.refresh).not.toHaveBeenCalled()
    expect(f.subscribe).toHaveBeenCalledTimes(1)
    expect(f.unsubscribe).toHaveBeenCalledTimes(1)
  })

  it("restores persisted language, keeps failed preference changes in the old language, and isolates sessions", async () => {
    const zh = fixture("zh-CN", true)
    const en = fixture("en")
    const outputs = ["", ""]
    await Promise.all([zh, en].map(async (f, index) => {
      await runTuiLineSession({ surface: f.surface, clientLanguages: ["en-US"], input: lines("language en", "ask", "quit"), write: (text) => { outputs[index] += text } })
    }))
    expect(outputs[0]).toContain("输入 help 查看命令。")
    expect(outputs[0]).toContain("错误：literal preference failure")
    expect(outputs[0]).toContain("错误：ask 需要文本")
    expect(outputs[1]).toContain("error: ask requires text")
  })

  it("keeps parser routing, paths, user text, reasons, and JSON inputs identical", () => {
    for (const input of ["ask user English 中文 {{literal}}", "attach /literal/中文/file.ts", "approval-deny approval-1 literal reason", 'execute extension.command {"user":"English"}', 'goal-start {"objective":"literal","successCriteria":["literal"]}']) {
      expect(parseTuiLineCommand(input, createLineLocalization("zh-CN"))).toEqual(parseTuiLineCommand(input))
    }
    expect(parseTuiLineCommand("帮助", createLineLocalization("zh-CN"))).toEqual({ kind: "error", message: "未知命令：帮助" })
    expect(parseTuiLineCommand("language zh-CN")).toEqual({ kind: "command", name: "language", language: "zh-CN" })
  })

  it("localizes CLI help and guided validation without translating extension schema content", async () => {
    expect((await main(["--help"], { LANG: "zh_CN.UTF-8" })).stdout).toContain("Wanex 终端界面")
    const output: string[] = []
    const input = lines("[]", '{"literal":"English"}')[Symbol.asyncIterator]()
    expect(await collectTuiCommandInput({ command: { inputSchema: { type: "object" } } as Parameters<typeof collectTuiCommandInput>[0]["command"], readLine: async () => { const next = await input.next(); return next.done ? undefined : next.value }, write: (text) => { output.push(text) } }, createLineLocalization("zh-CN")))
      .toEqual({ kind: "completed", input: { literal: "English" } })
    expect(output.join("\n")).toContain("命令输入无效：值必须是 JSON 对象")
  })

  it("localizes only proven builtin command titles and field labels", async () => {
    const localization = createLineLocalization("zh-CN")
    const command = {
      id: "assistant.agent.submit", title: "Submit Agent Turn", sourceKind: "builtin", sourceId: "assistant.backend",
      name: "agent.submit", handlerRef: "literal-handler", sourceScope: "builtin", trust: "trusted", paletteVisibility: "hidden",
      inputSchema: { type: "object", properties: { text: { type: "string", title: "Message" } }, required: ["text"], additionalProperties: false }
    } satisfies Parameters<typeof collectTuiCommandInput>[0]["command"]
    expect(terminalCommandTitle(command, localization)).toBe("提交智能体回复")
    expect(terminalCommandTitle({ ...command, sourceKind: "plugin", title: "literal extension title" }, localization)).toBe("literal extension title")
    const output: string[] = []
    expect(await collectTuiCommandInput({ command, readLine: async () => "literal user English 中文", write: (text) => { output.push(text) } }, localization))
      .toEqual({ kind: "completed", input: { text: "literal user English 中文" } })
    expect(output).toEqual(["消息:"])
  })

  it("preserves default rendered JSON bytes and literal user/model content", () => {
    const f = fixture()
    const before = okJson(renderTuiFrame(f.surface.snapshot()))
    const zh = createLineLocalization("zh-CN")
    expect(renderTuiFrame(f.surface.snapshot(), zh).text).toContain("工作台")
    expect(okJson(renderTuiFrame(f.surface.snapshot()))).toEqual(before)
    const value = { kind: "assistant.workbench.failed", error: { message: "literal diagnostic {{text}}" } } as Parameters<typeof renderTuiWorkbench>[0]
    expect(renderTuiWorkbench(value, zh).text).toContain("literal diagnostic {{text}}")
  })

  it("uses device locale precedence and audits catalog placeholders", () => {
    expect(lineLocale("system", terminalClientLanguages({ LC_ALL: "C.UTF-8", LANG: "zh_CN.UTF-8" }))).toBe("en")
    expect(lineLocale("system", terminalClientLanguages({ LC_MESSAGES: "zh_CN.UTF-8" }))).toBe("zh-CN")
    expect(Object.keys(lineZhCN).sort()).toEqual(Object.keys(lineEn).sort())
    const placeholders = (text: string) => [...text.matchAll(/{{([^}]+)}}/g)].map((match) => match[1]).sort()
    for (const key of Object.keys(lineEn) as Array<keyof typeof lineEn>) expect(placeholders(lineZhCN[key]), key).toEqual(placeholders(lineEn[key]))
  })

  it("renders typed activity semantics, plural branches, and numbers without touching literal values", () => {
    const zh = createLineLocalization("zh-CN")
    expect(renderTerminalActivityMessage({ code: "read_file" }, zh)).toBe("读取文件")
    expect(renderTerminalActivityMessage({ code: "propose_memory" }, zh)).toBe("提出记忆建议")
    expect(renderTerminalActivityMessage({ code: "read_group_history" }, zh)).toBe("读取群组消息")
    expect(renderTerminalActivityMessage({ code: "propose_memory" })).toBe("Suggest a memory")
    expect(renderTerminalActivityMessage({ code: "read_group_history" })).toBe("Read group messages")
    expect(renderTerminalActivityMessage({ code: "render_ui_card" }, zh)).toBe("生成交互卡片")
    expect(renderTerminalActivityMessage({ code: "render_ui_card" })).toBe("Render interactive card")
    expect(renderTerminalActivityMessage({ code: "review_previous_operations" }, zh)).toBe("查看原操作")
    expect(renderTerminalActivityMessage({ code: "review_previous_operations" })).toBe("Review previous operations")
    expect(renderTerminalActivityMessage({ code: "already_matches" }, zh)).toBe("内容已符合要求，无需写入")
    expect(renderTerminalActivityMessage({ code: "already_matches" })).toBe("Already matches; no file write needed")
    expect(renderTerminalActivityMessage({ code: "more_entries", count: 2 }, zh)).toBe("另有 2 个条目未显示")
    expect(renderTerminalActivityMessage({ code: "more_entries", count: 1 })).toBe("1 more entry not shown")
    expect(renderTerminalActivityMessage({ code: "more_entries", count: 2 })).toBe("2 more entries not shown")
    expect(renderTerminalActivityMessage({ code: "roots_applied", completed: 1, total: 2 }, zh)).toBe("已应用 1/2 个目录的更改")
    expect(renderTerminalActivityValue({ type: "number", value: 1234 }, zh)).toBe("1,234")
    expect(renderTerminalActivityValue({ type: "text", text: "Read file /literal/中文.ts {{raw}}" }, zh)).toBe("Read file /literal/中文.ts {{raw}}")
  })

  it("retains semantic errors as English machine data while display follows the current session", async () => {
    const error = new LinePresentationError("onboarding_providerOnboardingWasCancelled")
    const localization = createLineLocalization("zh-CN")
    expect(error.display(localization)).toBe("已取消服务商设置")
    const before = fail(error)
    await localization.changeLanguage("en")
    expect(error.display(localization)).toBe("Provider onboarding was cancelled")
    expect(fail(error)).toEqual(before)
    expect(before.stderr).toBe('{"ok":false,"error":{"message":"Provider onboarding was cancelled"}}\n')
  })

  it("applies terminal escaping after interpolation without changing parser payloads", async () => {
    const f = fixture("zh-CN")
    let output = ""
    await runTuiLineSession({ surface: f.surface, input: lines("unknown\u001b[31m", "quit"), write: (text) => { output += text } })
    expect(output).not.toContain("\u001b")
    expect(output).toContain("未知命令：unknown")
    expect(parseTuiLineCommand("ask literal\u001b[31m", createLineLocalization("zh-CN"))).toMatchObject({ text: "literal\u001b[31m" })
  })

  it("renders Chinese onboarding in a narrow terminal and keeps credential/model bytes private and literal", async () => {
    const terminal = new TuiVirtualTerminal(40, 16)
    const collecting = collectTuiProviderSetup({ terminal, localization: createLineLocalization("zh-CN") })
    const wait = async (text: string) => {
      await vi.waitFor(() => expect(terminal.outputHistory()).toContain(text), { timeout: 5_000 })
    }
    await wait("服务商 [1-4]")
    terminal.sendInput("1\r")
    await wait("模型 ID：")
    terminal.sendInput("literal-model\r")
    await wait("API 密钥：")
    terminal.sendInput("literal-secret\r")
    expect(await collecting).toEqual({ presetId: "openai", conversationModelId: "literal-model", credential: "literal-secret" })
    expect(terminal.outputHistory()).not.toContain("literal-secret")
    expect(await terminal.text()).toContain("服务商")
    expect(terminal.lifecycle().active).toBe(false)
  })
})
