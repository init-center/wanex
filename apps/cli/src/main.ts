import { createStorageHandle } from "@wanex/storage"
import { createPluginStore } from "@wanex/storage/plugin"
import { parseCommand } from "./args.js"
import { diagnosticsValue } from "./commands/diagnostics.js"
import { doctorValue } from "./commands/doctor.js"
import { eventsValue } from "./commands/events.js"
import { helpValue, helpText } from "./commands/help.js"
import { CliPresentationError, createCliLocalization, type CliLocalization, type CliLanguagePreference } from "./i18n.js"
import { stripVTControlCharacters } from "node:util"
import { memorySweepValue } from "./commands/memory.js"
import {
  modelEndpointGetValue,
  modelEndpointSetValue
} from "./commands/model-endpoint.js"
import { runValue } from "./commands/run.js"
import { sideQueryValue } from "./commands/side-query.js"
import { supportBundleValue } from "./commands/support-bundle.js"
import { errorResult, ok } from "./output.js"
import type { CliEnvironment, CliResult } from "./types.js"
import {
  EnvSecretProvider,
  SecretResolver
} from "@wanex/runtime/secrets"

export async function main(
  argv: readonly string[],
  env: CliEnvironment,
  presentation: { readonly output?: "json" | "human"; readonly language?: CliLanguagePreference } = {}
): Promise<CliResult> {
  let human = presentation.output === "human"
  let language = presentation.language
  let localization: CliLocalization | undefined
  const getLocalization = () => localization ??= createCliLocalization(language, env)
  try {
    const args = [...argv]
    while (args[0] === "--human" || args[0] === "--json" || args[0] === "--language") {
      const option = args.shift()
      if (option === "--human") human = true
      else if (option === "--json") human = false
      else {
        const selectedLanguage = args.shift()
        if (selectedLanguage !== "system" && selectedLanguage !== "en" && selectedLanguage !== "zh-CN") {
          throw new CliPresentationError("invalidLanguage")
        }
        language = selectedLanguage
      }
    }
    const command = parseCommand(args, env)
    if (command.name === "help") {
      return human ? { exitCode: 0, stdout: `${helpText(getLocalization())}\n`, stderr: "" } : ok(helpValue())
    }
    const success = (value: unknown): CliResult => human
      ? { exitCode: 0, stdout: `${getLocalization().t("completed", { ns: "cli" })}\n${JSON.stringify(value, null, 2)}\n`, stderr: "" }
      : ok(value)

    const handle =
      command.options.store.kind === "local-system-service"
        ? createStorageHandle({
            kind: "local-system-service",
            mode: "oneshot",
            storeDir: command.options.store.storeDir,
            serviceBin: command.options.serviceBin
          })
        : createStorageHandle({
            kind: "local-profile",
            mode: "oneshot",
            rootDir: command.options.store.rootDir,
            profileId: command.options.store.profileId,
            serviceBin: command.options.serviceBin
          })

    const storage = Object.assign(
      {},
      handle.core,
      createPluginStore(handle.transport)
    )
    const secretResolver = new SecretResolver([new EnvSecretProvider(env)])
    try {
      if (command.name === "init") {
        return success(await doctorValue(storage, "init", command.options))
      }
      if (command.name === "doctor") {
        return success(await doctorValue(storage, "doctor", command.options))
      }
      if (command.name === "events") {
        return success(await eventsValue(storage, command))
      }
      if (command.name === "diagnostics") {
        return success(await diagnosticsValue(storage, command))
      }
      if (command.name === "support-bundle") {
        return success(await supportBundleValue(storage, command))
      }
      if (command.name === "model-endpoint-set") {
        return success(await modelEndpointSetValue(storage, command.modelEndpoint))
      }
      if (command.name === "model-endpoint-get") {
        return success(await modelEndpointGetValue(storage, command.endpointId))
      }
      if (command.name === "memory-sweep") {
        return success(await memorySweepValue(storage, command))
      }
      if (command.name === "side-query") {
        return success(await sideQueryValue(storage, command, secretResolver))
      }
      return success(await runValue(storage, command, secretResolver))
    } finally {
      await handle.dispose()
    }
  } catch (error) {
    if (human) {
      const message = error instanceof CliPresentationError
        ? error.display(getLocalization())
        : error instanceof Error ? error.message : String(error)
      const text = stripVTControlCharacters(getLocalization().t("error", { ns: "cli", message }))
        .replace(/[\p{Cc}\p{Cs}\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/gu, " ")
      return { exitCode: 1, stdout: "", stderr: `${text}\n` }
    }
    return errorResult(error)
  }
}
