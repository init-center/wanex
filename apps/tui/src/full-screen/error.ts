import { type ScreenNotice, ScreenMessageError } from "../i18n/screen.js"
export function safeErrorMessage(error: unknown): ScreenNotice {
  return error instanceof ScreenMessageError
    ? error.notice
    : error instanceof Error ? error.message : String(error)
}
