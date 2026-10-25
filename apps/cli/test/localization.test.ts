import { describe, expect, it, vi } from "vite-plus/test"
import * as cliLocalization from "../src/i18n.js"
import { main } from "../src/main.js"
import { parseCommand } from "../src/args.js"
import { createCliLocalization, resolveCliLocale, cliEn, cliZhCN } from "../src/i18n.js"

describe("CLI human localization", () => {
  it("does not create a localization instance for successful default JSON help", async () => {
    const create = vi.spyOn(cliLocalization, "createCliLocalization")
    try {
      expect((await main(["help"], { LANG: "zh_CN.UTF-8" })).exitCode).toBe(0)
      expect(create).not.toHaveBeenCalled()
      expect((await main(["--human", "help"], { LANG: "zh_CN.UTF-8" })).stdout).toContain("Wanex 命令行")
      expect(create).toHaveBeenCalledTimes(1)
    } finally {
      create.mockRestore()
    }
  })
  it("localizes help without translating executable usage", async () => {
    const result = await main(["--human", "--language", "zh-CN", "help"], {})
    expect(result.exitCode).toBe(0)
    expect(result.stdout).toContain("Wanex 命令行\n用法")
    expect(result.stdout).toContain("wanex run <text>")
    expect(result.stdout).toContain("--model-endpoint <id>")
    expect(result.stderr).toBe("")
  })

  it("preserves default and explicit JSON help and error bytes across locales", async () => {
    for (const argv of [["help"], ["unknown-command"], ["run"], ["events", "--limit", "0"]]) {
      const en = await main(argv, { HOME: "/literal/user/path", LANG: "en_US.UTF-8" })
      const zh = await main(argv, { HOME: "/literal/user/path", LANG: "zh_CN.UTF-8" })
      const explicit = await main(["--json", "--language", "zh-CN", ...argv], { HOME: "/literal/user/path" })
      expect(zh).toEqual(en)
      expect(explicit).toEqual(en)
    }
  })

  it("translates semantic parser errors only in human output", async () => {
    const zh = await main(["--human", "missing-command"], { HOME: "/home", LANG: "zh_CN.UTF-8" })
    expect(zh.stderr).toBe("错误：未知命令：missing-command\n")
    expect(await main(["--human", "events", "--limit", "0"], { HOME: "/home", LANG: "zh_CN.UTF-8" }))
      .toMatchObject({ stderr: "错误：--limit 必须是正整数\n" })
    expect(() => parseCommand(["run"], { HOME: "/home" })).toThrow("run requires text")
  })

  it("owns independent instances and respects device precedence and explicit selection", () => {
    const en = createCliLocalization("en", { LANG: "zh_CN.UTF-8" })
    const zh = createCliLocalization("system", { LC_MESSAGES: "zh_CN.UTF-8", LANG: "en_US.UTF-8" })
    expect(en.t("helpUsage", { ns: "cli" })).toBe("Usage")
    expect(zh.t("helpUsage", { ns: "cli" })).toBe("用法")
    expect(createCliLocalization("system", { LC_ALL: "C.UTF-8", LANG: "zh_CN.UTF-8" }).language).toBe("en")
    expect(createCliLocalization("system", { LANG: "zh_TW.UTF-8" }).language).toBe("en")
    expect(resolveCliLocale("system", ["zh-SG"])).toBe("zh-CN")
    expect(resolveCliLocale("system", ["zh-Hant"])).toBe("en")
    expect(resolveCliLocale("system", ["invalid_locale", "zh-Hans"])).toBe("zh-CN")
    expect(resolveCliLocale("en", ["zh-Hans"])).toBe("en")
  })

  it("ships catalog and placeholder parity", () => {
    expect(Object.keys(cliZhCN).sort()).toEqual(Object.keys(cliEn).sort())
    const placeholders = (text: string) => [...text.matchAll(/{{([^}]+)}}/g)].map((match) => match[1]).sort()
    for (const key of Object.keys(cliEn) as Array<keyof typeof cliEn>) {
      expect(placeholders(cliZhCN[key]), key).toEqual(placeholders(cliEn[key]))
    }
  })
})
