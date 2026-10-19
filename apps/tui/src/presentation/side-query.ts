import { terminalState } from "../i18n/line.js"
import { createLineLocalization, type LineLocalization } from "../i18n/line.js"
import type { SideQueryReadModel } from "@wanex/assistant/surface"
import { singleLine } from "../line-session/text.js"
import type { TuiRenderedSideQuery } from "../model.js"

export function renderTuiSideQuery(
  query: SideQueryReadModel,
  localization: LineLocalization = createLineLocalization()
): TuiRenderedSideQuery {
  const lines = [
    localization.t("sideQuery_sideQuery", { ns: "terminalLine" }),
    localization.t("sideQuery_stateSession", { ns: "terminalLine", state: terminalState(query.state, localization), sessionId: query.sessionId }),
    localization.t("sideQuery_query", { ns: "terminalLine", queryId: query.queryId }),
    "",
    localization.t("sideQuery_question", { ns: "terminalLine", question: singleLine(query.question) }),
    ...(query.answerText === undefined
      ? []
      : [
          localization.t("sideQuery_answer", { ns: "terminalLine", answerText: singleLine(query.answerText) }),
          ...(query.answerTruncated === true ? [localization.t("sideQuery_answerTruncated", { ns: "terminalLine" })] : [])
        ]),
    ...(query.error === undefined
      ? []
      : [localization.t("sideQuery_error", { ns: "terminalLine", message: singleLine(query.error.message) })])
  ]
  return {
    kind: "tui.side-query",
    state: query.state,
    queryId: query.queryId,
    sessionId: query.sessionId,
    lines,
    text: lines.join("\n")
  }
}
