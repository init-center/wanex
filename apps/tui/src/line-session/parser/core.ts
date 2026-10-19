import { createLineLocalization, type LineLocalization } from "../../i18n/line.js"
export function splitFirstToken(line: string): readonly [string, string] {
  const trimmed = line.trim()
  if (trimmed.length === 0) {
    return ["", ""]
  }
  const firstSpace = trimmed.search(/\s/)
  if (firstSpace < 0) {
    return [trimmed, ""]
  }
  return [trimmed.slice(0, firstSpace), trimmed.slice(firstSpace).trim()]
}

export function parseOptionalPositiveInteger(
  value: string,
  context: string,
  localization: LineLocalization = createLineLocalization()
): number | undefined {
  const trimmed = value.trim()
  if (trimmed.length === 0) {
    return undefined
  }
  if (trimmed.includes(" ")) {
    throw new Error(localization.t("core_acceptsAtMostOneNumber", { ns: "terminalLine", argumentLabel: context }))
  }
  const parsed = Number(trimmed)
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(localization.t("core_mustBeAPositiveInteger", { ns: "terminalLine", argumentLabel: context }))
  }
  return parsed
}

export function parseSelectorJsonInput(options: {
  readonly commandName: string
  readonly rest: string
  readonly selectorLabel: string
},
  localization: LineLocalization = createLineLocalization()):
  | {
      readonly ok: true
      readonly selector?: string
      readonly input?: unknown
    }
  | {
      readonly ok: false
      readonly message: string
    } {
  if (options.rest.trim().length === 0) {
    return { ok: true }
  }
  const [selector, inputText] = splitFirstToken(options.rest)
  if (selector.length === 0) {
    return {
      ok: false,
      message: localization.t("core_requires", { ns: "terminalLine", commandName: options.commandName, selectorLabel: options.selectorLabel })
    }
  }
  if (inputText.length === 0) {
    return {
      ok: true,
      selector
    }
  }
  try {
    return {
      ok: true,
      selector,
      input: JSON.parse(inputText) as unknown
    }
  } catch {
    return {
      ok: false,
      message: localization.t("core_inputMustBeValidJSON", { ns: "terminalLine", commandName: options.commandName })
    }
  }
}
