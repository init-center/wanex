export const statisticsEn = {
  title: "Session statistics", performanceTitle: "Session statistics", usageTitle: "Token usage",
  counts: "{{turns}} turns {{steps}} steps",
  inputShort: "{{value}} in", outputShort: "{{value}} out",
  coverage: "{{reported}} / {{total}} calls reported usage", input: "Input", output: "Output", reasoning: "Reasoning", cacheRead: "Cache read", cacheWrite: "Cache write",
  total: "Total", cacheHit: "Input cache hit rate", cacheHitShort: "cache {{value}}%",
  duration: "Model request time", toolDuration: "Tool time", ttft: "Average time to first token", rate: "Average output rate", tokens: "{{value}} tok", perSecond: "{{value}} tok/s", seconds: "{{value}} s",
  contextTitle: "Context usage", contextShort: "Context {{value}}%", contextHeading: "Context used {{value}}%",
  contextCapacity: "~{{used}} / {{limit}}",
  systemPrompt: "System prompt", toolDefinitions: "Tool definitions", messages: "Messages", approximateTokens: "~{{value}} tok",
} as const;
export const statisticsZhCN = {
  title: "会话统计", performanceTitle: "会话统计", usageTitle: "Token 用量",
  counts: "{{turns}} 轮 {{steps}} 步",
  inputShort: "输入 {{value}}", outputShort: "输出 {{value}}",
  coverage: "{{reported}} / {{total}} 次调用已报告用量", input: "输入", output: "输出", reasoning: "思考", cacheRead: "缓存读取", cacheWrite: "缓存写入",
  total: "累计用量", cacheHit: "输入缓存命中率", cacheHitShort: "缓存命中 {{value}}%",
  duration: "模型用时", toolDuration: "工具调用用时", ttft: "首 token 平均（TTFT）", rate: "输出速度", tokens: "{{value}} tok", perSecond: "{{value}} tok/s", seconds: "{{value}} 秒",
  contextTitle: "上下文已用", contextShort: "上下文 {{value}}%", contextHeading: "上下文已用 {{value}}%",
  contextCapacity: "~{{used}} / {{limit}}",
  systemPrompt: "系统提示词", toolDefinitions: "工具定义", messages: "对话消息", approximateTokens: "~{{value}} tok",
} satisfies Record<keyof typeof statisticsEn, string>;
declare module "@wanex/assistant/localization" {
  interface TranslationNamespaces { statistics: typeof statisticsEn }
}
