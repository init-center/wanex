export const statisticsEn = {
  title: "This turn", performanceTitle: "Model activity", usageTitle: "Token usage",
  calls_one: "{{count}} model call", calls_other: "{{count}} model calls",
  inputShort: "{{value}} in", outputShort: "{{value}} out",
  coverage: "{{reported}} / {{total}} calls reported usage", input: "Input", output: "Output", reasoning: "Reasoning", cacheRead: "Cache read", cacheWrite: "Cache write",
  total: "Total", cacheHit: "Input cache hit rate", cacheHitShort: "cache {{value}}%",
  duration: "Model request time", rate: "Average output rate", tokens: "{{value}} tok", perSecond: "{{value}} tok/s", seconds: "{{value}} s",
  timingNote: "Request time includes waiting. Average rate is not generation-only speed.",
  scopeNote: "This turn only. Categories follow provider reporting and are not a billing total.",
} as const;
export const statisticsZhCN = {
  title: "本轮统计", performanceTitle: "模型活动", usageTitle: "Token 用量",
  calls_one: "{{count}} 次模型调用", calls_other: "{{count}} 次模型调用",
  inputShort: "输入 {{value}}", outputShort: "输出 {{value}}",
  coverage: "{{reported}} / {{total}} 次调用已报告用量", input: "输入", output: "输出", reasoning: "思考", cacheRead: "缓存读取", cacheWrite: "缓存写入",
  total: "累计用量", cacheHit: "输入缓存命中率", cacheHitShort: "缓存命中 {{value}}%",
  duration: "模型请求耗时", rate: "平均输出速率", tokens: "{{value}} tok", perSecond: "{{value}} tok/s", seconds: "{{value}} 秒",
  timingNote: "请求耗时包含等待时间，平均速率不等于纯生成速度。",
  scopeNote: "仅统计本轮。各分类保留服务商报告口径，不代表计费总量。",
} satisfies Record<keyof typeof statisticsEn, string>;
declare module "@wanex/assistant/localization" {
  interface TranslationNamespaces { statistics: typeof statisticsEn }
}
