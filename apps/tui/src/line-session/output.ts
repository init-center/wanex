import type {
  TuiLineSessionOptions
} from "../model.js"
import { terminalMultilineText } from "../full-screen/terminal-text.js"

export async function writeLine(
  options: TuiLineSessionOptions,
  text: string
): Promise<void> {
  await options.write(`${terminalMultilineText(text)}\n`)
}
