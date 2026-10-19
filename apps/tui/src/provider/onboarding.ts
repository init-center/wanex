import { createLineLocalization, type LineLocalization } from "../i18n/line.js"
import type { Terminal } from "@earendil-works/pi-tui"
import {
  type ProviderSetupInput
} from "@wanex/assistant"
import { TuiTrustedTerminalReader } from "../host/terminal-reader.js"
import { readTuiProviderSetup } from "./input.js"

export async function collectTuiProviderSetup(options: {
  readonly terminal: Terminal
  readonly signal?: AbortSignal
  readonly localization?: LineLocalization
}): Promise<ProviderSetupInput & { readonly credential: string }> {
  const localization = options.localization ?? createLineLocalization()
  const reader = new TuiTrustedTerminalReader({
    ...options,
    cancellationMessage: "Provider onboarding was cancelled",
    cancellationMessageKey: "onboarding_providerOnboardingWasCancelled"
  })
  reader.start()
  try {
    options.terminal.clearScreen()
    options.terminal.setTitle(localization.t("onboarding_wanexProviderSetup", { ns: "terminalLine" }))
    options.terminal.write(localization.t("onboarding_wanexProviderSetup2", { ns: "terminalLine" }))
    const input = await readTuiProviderSetup(reader)
    options.terminal.write(localization.t("onboarding_savingProviderConfiguration", { ns: "terminalLine" }))
    return input
  } finally {
    await reader.stop()
  }
}
