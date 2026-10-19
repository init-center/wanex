import { renderTuiFrame } from "../presentation/frame.js"
import { createLineLocalization, lineLocale, synchronizeLineLocalization } from "../i18n/line.js"
import {
  createTuiLineSessionState,
  tuiLineSessionResult
} from "./state.js"
import { writeLine } from "./output.js"
import { parseTuiLineCommand } from "./parser/index.js"
import {
  executeTuiLineCommand,
  reconcileTuiConversationInvalidation,
  reconcileTuiGoalInvalidation,
  reconcileTuiPlanInvalidation,
  reconcileTuiSideQueryInvalidation
} from "./handlers/index.js"
import { safeErrorMessage } from "./text.js"
import type {
  TuiLineSessionOptions,
  TuiLineSessionResult
} from "../model.js"

export async function runTuiLineSession(
  inputOptions: TuiLineSessionOptions
): Promise<TuiLineSessionResult> {
  const preferences = inputOptions.surface.snapshot().settings
  const localization = inputOptions.localization ?? createLineLocalization(lineLocale(
    inputOptions.language ?? (preferences.ok ? preferences.value.renderer.preferences.language : undefined),
    inputOptions.clientLanguages
  ))
  const languageSelection = { override: inputOptions.language }
  const options: TuiLineSessionOptions = {
    ...inputOptions, localization, languageSelection,
    surface: {
      client: inputOptions.surface.client,
      snapshot: () => inputOptions.surface.snapshot(),
      async refresh(homeOptions) {
        const snapshot = await inputOptions.surface.refresh(homeOptions)
        await synchronizeLineLocalization(options, snapshot)
        return snapshot
      }
    }
  }
  const state = createTuiLineSessionState(options.surface)
  const iterator = options.input[Symbol.asyncIterator]()
  let notificationTail = Promise.resolve()
  const unsubscribe = options.surface.client.subscribeSurfaceEvents((event) => {
    const notification =
      event.type === "assistant.surface.conversation.operation-invalidated" &&
      event.conversation?.kind ===
        "assistant.conversation.operation-invalidated"
        ? async () =>
            await reconcileTuiConversationInvalidation({
              sessionOptions: options,
              state,
              operationId: event.conversation!.operationId,
              sessionId: event.conversation!.sessionId
            })
        : event.type === "assistant.surface.side-query.invalidated" &&
      event.sideQuery !== undefined
        ? async () =>
            await reconcileTuiSideQueryInvalidation({
              sessionOptions: options,
              state,
              queryId: event.sideQuery!.queryId
            })
        : event.type === "assistant.surface.plan.invalidated" &&
            event.plan !== undefined
          ? async () =>
              await reconcileTuiPlanInvalidation({
                sessionOptions: options,
                state,
                ...(event.plan!.operationId === undefined
                  ? {}
                  : { operationId: event.plan!.operationId }),
                ...(event.plan!.proposalId === undefined
                  ? {}
                  : { proposalId: event.plan!.proposalId })
              })
          : event.type === "assistant.surface.goal.invalidated" &&
              event.goal !== undefined
            ? async () =>
                await reconcileTuiGoalInvalidation({
                  sessionOptions: options,
                  state,
                  goalId: event.goal!.goalId,
                  sessionId: event.goal!.sessionId
                })
            : event.type ===
                "assistant.surface.command-catalog.invalidated"
              ? async () => {
                  await options.surface.refresh()
                }
              : undefined
    if (notification === undefined) return
    notificationTail = notificationTail
      .then(notification)
      .catch(async (error) => {
        state.errorCount += 1
        await writeLine(options, localization.t("lineError", { ns: "terminalLine", message: safeErrorMessage(error, localization) }))
      })
  })

  try {
    await writeLine(
      options,
      renderTuiFrame(
        options.surface.snapshot(), localization
      ).text
    )
    await writeLine(options, localization.t("linePrompt", { ns: "terminalLine" }))

    for (;;) {
      const next = await iterator.next()
      if (next.done) break
      const rawLine = next.value
      const line = rawLine.trim()
      if (line.length === 0) {
        continue
      }
      state.handledLineCount += 1
      const parsed = parseTuiLineCommand(line, localization)
      if (parsed.kind === "error") {
        state.errorCount += 1
        await writeLine(options, localization.t("lineError", { ns: "terminalLine", message: parsed.message }))
        continue
      }
      state.commandCount += 1
      try {
        await executeTuiLineCommand({
          sessionOptions: options,
          state,
          command: parsed,
          readLine: async () => {
            const nextInput = await iterator.next()
            return nextInput.done ? undefined : nextInput.value
          }
        })
        if (state.quit) break
      } catch (error) {
        state.errorCount += 1
        await writeLine(options, localization.t("lineError", { ns: "terminalLine", message: safeErrorMessage(error, localization) }))
      }
    }
  } finally {
    unsubscribe()
    await notificationTail
  }

  return tuiLineSessionResult(state)
}
