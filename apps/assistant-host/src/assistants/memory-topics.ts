import type { MemoryRecord } from "@wanex/assistant/memories";

const personalFields = [
  ["birth", /^(?:(?:用户|我|the user|i)\s*)?(?:[:：]\s*)?(?:\d{4}\s*年\s*出生|出生(?:于|年份)|(?:今年|年[龄齡][:：]?\s*)\s*\d{1,3}\s*[岁歲]|(?:was born|born) in \d{4}|(?:am |is )?\d{1,3} years old)/iu],
  ["name", /^(?:我叫|我的名字|用户名[字稱]|姓名[:：]|(?:my|the user.s) name is)/iu],
  ["location", /^(?:我(?:住在|常住|定居)|用户[：:\s]*(?:住在|常住|定居)|(?:i|the user) (?:live|lives|am based|is based) in)/iu],
  ["timezone", /^(?:(?:用户[：:\s]*)?(?:我的)?(?:时区|時區)|(?:my|the user.s) time ?zone)/iu],
  ["occupation", /^(?:我的职业|职业[:：]|用户[：:\s]*职业|我(?:是一名|的工作是|从事)|(?:my|the user.s) (?:job|occupation)|(?:i|the user) work(?:s)? as)/iu],
] as const;

const topicRules = [
  ["preferences", "Preferences and recurring ways of working", /偏好|习惯|習慣|喜欢|喜歡|默认|prefer|habit|going forward|by default/iu],
  ["software_delivery", "Releases, app updates, distribution and migrations", /发布|發佈|发版|部署|安装包|安裝包|热更新|熱更新|增量更新|迁移|遷移|releas|deploy|rollout|updat|install(?:er|ation)|migration/iu],
  ["software", "Code, tools, architecture and technical decisions", /代码|代碼|工具|接口|架构|架構|数据库|資料庫|提交|编译|編譯|代码审查|\b(?:code|api|sdk|sqlite|runtime|git|build)\b|[a-z]+_[a-z]+/iu],
  ["work", "Work, study, projects and decisions", /工作|职业|職業|项目|項目|学习|學習|决定|決定|计划|計劃|\b(?:work|study|project|career|decision|plan)\b/iu],
  ["places_travel", "Places, trips and transport", /出行|旅行|景点|景點|航班|酒店|地铁|步道|住在|\b(?:travel|trip|hotel|flight|train|live in)\b/iu],
  ["daily_life", "Food, exercise, hobbies and daily life", /饮食|飲食|食物|饮品|健身|运动|運動|徒步|兴趣|興趣|\b(?:food|drink|exercise|hobby|fitness)\b/iu],
] as const;

export const memoryTopics = [
  { id: "personal", label: "Personal facts such as name, age, location, timezone and occupation" },
  ...topicRules.map(([id, label]) => ({ id, label })),
  { id: "other", label: "Other saved notes" },
] as const;

export type MemoryTopic = (typeof memoryTopics)[number]["id"];

export function personalMemoryField(text: string) {
  const statement = text.normalize("NFKC").trim();
  return personalFields.find(([, pattern]) => pattern.test(statement))?.[0];
}

export function memoryTopicIds(record: MemoryRecord): MemoryTopic[] {
  const result: MemoryTopic[] = [];
  if (personalMemoryField(record.text)) result.push("personal");
  if (record.applicability === "general") result.push("preferences");
  const source = [record.text, record.source?.conversationTitle].filter(Boolean).join("\n").normalize("NFKC");
  for (const [id, , pattern] of topicRules) if (pattern.test(source) && !result.includes(id)) result.push(id);
  return result.length ? result : ["other"];
}

/** A later statement for the same field takes precedence before applying the size budget. */
export function personalMemoryContext(records: readonly MemoryRecord[]): MemoryRecord[] {
  const seen = new Set<string>();
  const profile: MemoryRecord[] = [];
  let remaining = 1024;
  for (const record of records) {
    if (record.scope.kind !== "user" || record.applicability === "general") continue;
    const field = personalMemoryField(record.text);
    if (!field || seen.has(field)) continue;
    seen.add(field);
    const size = Buffer.byteLength(JSON.stringify({ id: record.id, revision: record.revision, text: record.text }));
    if (size > remaining) continue;
    remaining -= size;
    profile.push(record);
  }
  return profile;
}
