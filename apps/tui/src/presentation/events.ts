import { createLineLocalization, type LineLocalization } from "../i18n/line.js"
import type {
  SurfaceClientEventsResult
} from "@wanex/assistant/surface"
import type {
  TuiRenderedEvents
} from "../model.js"

export function renderTuiEvents(options: {
  readonly result: SurfaceClientEventsResult
  readonly limit?: number
},
  localization: LineLocalization = createLineLocalization()): TuiRenderedEvents {
  if (!options.result.ok) {
    const lines = [
      localization.t("events_events", { ns: "terminalLine" }),
      localization.t("events_statusError", { ns: "terminalLine" }),
      localization.t("events_error", { ns: "terminalLine", message: options.result.error.message })
    ]
    return {
      kind: "tui.events",
      ok: false,
      eventCount: 0,
      ...(options.limit === undefined ? {} : { limit: options.limit }),
      lines,
      text: lines.join("\n")
    }
  }
  const lines = [
    localization.t("events_events", { ns: "terminalLine" }),
    localization.t("events_events2", { ns: "terminalLine", length: options.result.events.length }),
    ...options.result.events.map(
      (event) =>
        localization.t("events_command", { ns: "terminalLine", sequence: event.sequence, type: event.type, command: event.command })
    )
  ]
  return {
    kind: "tui.events",
    ok: true,
    eventCount: options.result.events.length,
    ...(options.limit === undefined ? {} : { limit: options.limit }),
    lines,
    text: lines.join("\n")
  }
}
