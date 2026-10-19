import { createInstance } from "i18next"

export type CliLanguagePreference = "system" | "en" | "zh-CN"
export type CliLocale = "en" | "zh-CN"

export const cliEn = {
"error_runRequiresText": "run requires text",
"error_runRequiresModelEndpoint": "run requires --model-endpoint",
"error_sideQueryRequiresText": "side-query requires text",
"error_sideQueryRequiresModelEndpoint": "side-query requires --model-endpoint",
"error_unknownCommand": "unknown command: {{command}}",
"error_unknownOption": "unknown option: {{arg}}",
"error_storeCannotBeCombinedWithStoreProfileOrStoreRoot": "--store cannot be combined with --store-profile or --store-root",
"error_cannotResolveStoreDirectoryWithoutHOMEOrUSERPROFILE": "cannot resolve store directory without HOME or USERPROFILE",
"error_instructionsCwdIsRequiredWhenInstructionOptionsAreUsed": "--instructions-cwd is required when instruction options are used",
"error_skillsCwdIsRequiredWhenSkillOptionsAreUsed": "--skills-cwd is required when skill options are used",
"error_skillActivationOptionsRequireActivateSkillTool": "skill activation options require --activate-skill-tool",
"error_missing": "missing --{{name}}",
"error_requiresAValue": "{{option}} requires a value",
"error_mustBeAPositiveInteger": "{{option}} must be a positive integer",
"error_doesNotAcceptPositionalArguments": "{{command}} does not accept positional arguments",
"error_modelEndpointRequiresActionSetOrGet": "model-endpoint requires action: set or get",
"error_modelEndpointRequiresEndpointId": "model-endpoint {{action}} requires endpoint id",
"error_modelEndpointSetRequiresBaseUrlForNonFakeProtocols": "model-endpoint set requires --base-url for non-fake protocols",
"error_modelEndpointSetRequiresSecretRefForNonFakeProtocols": "model-endpoint set requires --secret-ref for non-fake protocols",
"error_modelListMustNotBeEmpty": "model {{label}} list must not be empty",
"error_invalidModel": "invalid model {{label}}: {{value}}",
"error_modelListMustNotContainDuplicates": "model {{label}} list must not contain duplicates",
"error_memoryRequiresActionSweep": "memory requires action: sweep",
"error_principalMustNotBeEmpty": "--principal must not be empty",
  helpTitle: "Wanex CLI",
  helpUsage: "Usage",
  helpOutput: "Human output: --human [--language system|en|zh-CN]. JSON output is unchanged by language.",
  error: "error: {{message}}",
  completed: "Command completed.",
  invalidLanguage: "--language requires system, en, or zh-CN",
}

export const cliZhCN: { readonly [K in keyof typeof cliEn]: string } = {
"error_runRequiresText": "run 需要文本",
"error_runRequiresModelEndpoint": "run 需要 --model-endpoint",
"error_sideQueryRequiresText": "side-query 需要文本",
"error_sideQueryRequiresModelEndpoint": "side-query 需要 --model-endpoint",
"error_unknownCommand": "未知命令：{{command}}",
"error_unknownOption": "未知选项：{{arg}}",
"error_storeCannotBeCombinedWithStoreProfileOrStoreRoot": "--store 不能与 --store-profile 或 --store-root 同时使用",
"error_cannotResolveStoreDirectoryWithoutHOMEOrUSERPROFILE": "没有 HOME 或 USERPROFILE 时无法确定存储目录",
"error_instructionsCwdIsRequiredWhenInstructionOptionsAreUsed": "使用指令选项时必须提供 --instructions-cwd",
"error_skillsCwdIsRequiredWhenSkillOptionsAreUsed": "使用技能选项时必须提供 --skills-cwd",
"error_skillActivationOptionsRequireActivateSkillTool": "技能激活选项需要 --activate-skill-tool",
"error_missing": "缺少 --{{name}}",
"error_requiresAValue": "{{option}} 需要值",
"error_mustBeAPositiveInteger": "{{option}} 必须是正整数",
"error_doesNotAcceptPositionalArguments": "{{command}} 不接受位置参数",
"error_modelEndpointRequiresActionSetOrGet": "model-endpoint 需要操作：set 或 get",
"error_modelEndpointRequiresEndpointId": "model-endpoint {{action}} 需要端点 ID",
"error_modelEndpointSetRequiresBaseUrlForNonFakeProtocols": "非 fake 协议的 model-endpoint set 需要 --base-url",
"error_modelEndpointSetRequiresSecretRefForNonFakeProtocols": "非 fake 协议的 model-endpoint set 需要 --secret-ref",
"error_modelListMustNotBeEmpty": "模型 {{label}} 列表不得为空",
"error_invalidModel": "模型 {{label}} 无效：{{value}}",
"error_modelListMustNotContainDuplicates": "模型 {{label}} 列表不得包含重复项",
"error_memoryRequiresActionSweep": "memory 需要操作：sweep",
"error_principalMustNotBeEmpty": "--principal 不得为空",
  helpTitle: "Wanex 命令行",
  helpUsage: "用法",
  helpOutput: "人类可读输出：--human [--language system|en|zh-CN]。JSON 输出不受语言影响。",
  error: "错误：{{message}}",
  completed: "命令已完成。",
  invalidLanguage: "--language 需要 system、en 或 zh-CN",
}

export type CliMessageKey = keyof typeof cliEn
type CliTranslationOptions = { readonly ns?: "cli" } & Readonly<Record<string, unknown>>
type CliTranslate = (key: CliMessageKey, options?: CliTranslationOptions) => string

export interface CliLocalization {
  readonly language: CliLocale
  readonly t: CliTranslate
}

export function resolveCliLocale(preference: CliLanguagePreference | undefined, clientLanguages: readonly string[]): CliLocale {
  if (preference !== undefined && preference !== "system") return preference
  for (const candidate of clientLanguages) {
    try {
      const locale = new Intl.Locale(candidate)
      if (locale.language === "en") return "en"
      if (locale.language === "zh" && locale.maximize().script === "Hans") return "zh-CN"
    } catch { /* Invalid device candidates cannot select an unsupported locale. */ }
  }
  return "en"
}

export function createCliLocalization(language?: CliLanguagePreference, env: Readonly<Record<string, string | undefined>> = {}): CliLocalization {
  const languages = [env.LC_ALL, env.LC_MESSAGES, env.LANG]
    .filter((value): value is string => value !== undefined && value.length > 0)
    .map((value) => {
      const candidate = value.split(/[.@]/, 1)[0]!.replaceAll("_", "-")
      return candidate === "C" || candidate === "POSIX" ? "en" : candidate
    })
  const locale = resolveCliLocale(language, languages)
  const instance = createInstance()
  void instance.init({
    lng: locale, supportedLngs: ["en", "zh-CN"], fallbackLng: "en",
    load: "currentOnly", ns: ["cli"], defaultNS: "cli",
    resources: structuredClone({ en: { cli: cliEn }, "zh-CN": { cli: cliZhCN } }),
    initAsync: false, returnNull: false,
    interpolation: { escapeValue: false }
  })
  // Keep CLI keys local even when another application's i18next types are loaded.
  const translate = instance.t.bind(instance) as unknown as CliTranslate
  return { language: locale, t: (key, options) => translate(key, { ...options, ns: "cli" }) }
}

export class CliPresentationError extends Error {
  constructor(readonly messageKey: CliMessageKey, readonly values: Readonly<Record<string, string | number>> = {}) {
    super(createCliLocalization().t(messageKey, { ns: "cli", ...values }))
  }
  display(localization: CliLocalization): string {
    return localization.t(this.messageKey, { ns: "cli", ...this.values })
  }
}
