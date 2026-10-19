import { LinePresentationError } from "../../i18n/line.js"

export function expectSurfaceValue<T>(
  result:
    | { readonly ok: true; readonly value: T }
    | { readonly ok: false; readonly error: { readonly message: string } },
  command: string
): T {
  if (!result.ok) {
    throw new LinePresentationError("surfaceCommandFailed", { command, message: result.error.message })
  }
  return result.value
}

export function expectSurfaceOk(
  result: {
    readonly ok: boolean
    readonly error?: { readonly message: string }
  },
  command: string
): void {
  if (!result.ok) {
    throw result.error === undefined
      ? new LinePresentationError("surfaceUnknownCommandFailed", { command })
      : new LinePresentationError("surfaceCommandFailed", { command, message: result.error.message })
  }
}
