export const shellEn = {
  attachmentGroup: "Attachment upload is unavailable in group conversations", attachmentConversation: "Attachment upload is unavailable in this conversation",
  message: "Message", stop: "Stop", stopResponse: "Stop response", queue: "Queue message", send: "Send message",
  closeConversations: "Close conversations", groupConversation: "Group conversation", conversation: "Conversation", dismissError: "Dismiss error",
  refreshFailed: "Action result received, but data could not refresh: {{message}}", requestFailed: "Request failed",
  ask: "Ask anything...", queuePlaceholder: "Send a follow-up...",
  webRequestFailed: "Web request failed",
} as const;
export const shellZhCN = {
  attachmentGroup: "群组对话暂不支持上传附件", attachmentConversation: "此对话暂不支持上传附件",
  message: "消息", stop: "停止", stopResponse: "停止回复", queue: "将消息加入队列", send: "发送消息",
  closeConversations: "关闭对话列表", groupConversation: "群组对话", conversation: "对话", dismissError: "关闭错误提示",
  refreshFailed: "已收到操作结果，但未能刷新数据：{{message}}", requestFailed: "请求失败",
  ask: "随时提问…", queuePlaceholder: "发送后续消息…",
  webRequestFailed: "网络请求失败",
} as const;
declare module "@wanex/assistant/localization" { interface TranslationNamespaces { shell: typeof shellEn } }
