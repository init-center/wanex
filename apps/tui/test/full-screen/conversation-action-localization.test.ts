import { expect, it, vi } from "vite-plus/test"
import { submitTuiConversationText, type TuiConversationActionContext } from "../../src/application/conversation-actions.js"
import { screenConversationActionMessage } from "../../src/full-screen/activity.js"
import { createScreenLocalization } from "../../src/i18n/screen.js"

it("classifies local conversation rejections without any execution and translates by source code", async () => {
  const invoke = vi.fn()
  const client = { submitConversationOperation: invoke, queueGuidedFollowUp: invoke, steerTrackedConversationOperation: invoke, cancelTrackedConversationOperation: invoke } as unknown as TuiConversationActionContext["client"]
  const en = createScreenLocalization("en"), zh = createScreenLocalization("zh-CN")
  const empty = await submitTuiConversationText({ client }, "submit", " ")
  expect(empty.message).toBe("Message must not be empty")
  expect(screenConversationActionMessage(empty, en)).toBe("Message must not be empty")
  expect(screenConversationActionMessage(empty, zh)).toBe("消息不能为空")
  for (const mode of ["queue", "guide"] as const) {
    const result = await submitTuiConversationText({ client }, mode, "real text")
    expect(screenConversationActionMessage(result, en)).toBe(mode === "queue" ? "Queue after current requires active work" : "Guide current requires active steerable work")
    expect(screenConversationActionMessage(result, zh)).toBe(mode === "queue" ? "当前有任务运行时才能排队" : "当前有可引导的任务运行时才能引导")
  }
  expect(invoke).not.toHaveBeenCalled()
})

it("keeps canonical stop status and raw Host diagnostics separate from localized text", () => {
  const zh = createScreenLocalization("zh-CN")
  expect(screenConversationActionMessage({ mode: "submit", accepted: false, message: "Conversation is already terminal", messageCode: "conversationState", messageState: "already_terminal" }, zh)).toBe("对话状态：已结束")
  expect(screenConversationActionMessage({ mode: "submit", accepted: false, message: "Original Host diagnostic" }, zh)).toBe("Original Host diagnostic")
})
