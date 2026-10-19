import { CliPresentationError } from "./i18n.js"
export function requireOption(
  options: Readonly<Record<string, string>>,
  name: string
): string {
  const value = options[name]
  if (value === undefined || value.length === 0) {
    throw new CliPresentationError("error_missing", { name: name })
  }
  return value
}

export function requireValue(
  args: readonly string[],
  index: number,
  option: string
): string {
  const value = args[index]
  if (value === undefined || value.startsWith("--")) {
    throw new CliPresentationError("error_requiresAValue", { option: option })
  }
  return value
}

export function parsePositiveInteger(raw: string, option: string): number {
  const value = Number(raw)
  if (!Number.isInteger(value) || value <= 0) {
    throw new CliPresentationError("error_mustBeAPositiveInteger", { option: option })
  }
  return value
}

export function splitCsv(value: string): readonly string[] {
  return value.split(",").map((item) => item.trim()).filter(Boolean)
}

export function ensureNoPositionals(
  positionals: readonly string[],
  command: string
): void {
  if (positionals.length > 0) {
    throw new CliPresentationError("error_doesNotAcceptPositionalArguments", { command: command })
  }
}
