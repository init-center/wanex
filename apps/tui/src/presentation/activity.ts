import type { ConversationActivityDisplayValue, ConversationActivityMessage } from "@wanex/assistant"
import { createLineLocalization, type LineLocalization } from "../i18n/line.js"

export function renderTerminalActivityMessage(message: ConversationActivityMessage, localization: LineLocalization = createLineLocalization()): string {
  const number = new Intl.NumberFormat(localization.resolvedLanguage ?? "en")
  if ("count" in message) return localization.t(`activity_${message.code}`, { ns: "terminalLine", count: message.count })
  if ("index" in message) return localization.t(`activity_${message.code}`, { ns: "terminalLine", index: number.format(message.index) })
  if ("completed" in message) return localization.t("activity_roots_applied", { ns: "terminalLine", completed: number.format(message.completed), total: number.format(message.total) })
  if ("duration" in message) return localization.t("activity_duration_ms", { ns: "terminalLine", duration: number.format(message.duration) })
  return localization.t(`activity_${message.code}`, { ns: "terminalLine" })
}

export function renderTerminalActivityValue(value: ConversationActivityDisplayValue, localization: LineLocalization): string {
  switch (value.type) {
    case "message": return renderTerminalActivityMessage(value.message, localization)
    case "text": return value.text
    case "number": return new Intl.NumberFormat(localization.resolvedLanguage ?? "en").format(value.value)
  }
}
