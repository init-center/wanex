import type { MemoryRecord } from "@wanex/assistant/memories";

const ignored = new Set([
  "a", "an", "and", "are", "as", "at", "be", "been", "but", "by", "can", "could",
  "do", "does", "for", "from", "had", "has", "have", "how", "i", "if", "in", "is",
  "it", "its", "me", "my", "of", "on", "or", "our", "please", "should", "so", "that",
  "the", "their", "them", "there", "these", "they", "this", "to", "us", "was", "we",
  "use", "using", "were", "what", "when", "where", "which", "will", "with", "would", "you", "your",
  "我们", "你们", "他们", "这个", "那个", "这些", "那些", "什么", "怎么", "如何",
  "可以", "是否", "一下", "请问", "帮我", "需要", "应该", "使用", "哪个", "怎样", "要求",
]);

/** A bounded lexical query, not semantic similarity or an instruction interpreter. */
export function memoryQuery(text: string): string {
  return text.slice(0, 8192).normalize("NFKC").toLowerCase();
}

const chineseWords = new Intl.Segmenter("zh", { granularity: "word" });
const eastAsian = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;

function terms(text: string): Set<string> {
  const result = new Set<string>();
  for (const { segment, isWordLike } of chineseWords.segment(memoryQuery(text))) {
    if (!isWordLike || ignored.has(segment)) continue;
    if (eastAsian.test(segment) && [...segment].length < 2) continue;
    result.add(segment);
  }
  return result;
}

const followUp = /^(?:那(?:明天|后天|下周|这个|那个|第二个|最后一个)|(?:这|那)(?:个|种|项|样)|(?:第[一二三四五六七八九十0-9]+(?:个|项)|另一个)|what about|how about|and (?:tomorrow|that|the (?:first|second|other))|same (?:format|one))/iu;

export function isMemoryFollowUp(text: string): boolean {
  const query = text.trim();
  return query.length <= 80 && followUp.test(query);
}

export function memoryQueryWithContext(text: string, anchor: string | undefined): string {
  return memoryQuery(anchor && isMemoryFollowUp(text) ? text + "\n" + anchor.slice(0, 1024) : text);
}

export function generalMemoryPreference(text: string): "language" | "brevity" | "structure" | undefined {
  const statement = text.normalize("NFKC").trim()
    .replace(/^(?:在)?(?:这(?:个)?|我们|本|当前)群(?:组)?[里内中]?[，,:：\s]*/u, "")
    .replace(/^(?:以后|今后|往后|从现在起|from now on|going forward)[，,:：\s]*/iu, "")
    .replace(/[。.!！]+$/u, "");
  const language = /^(?:(?:你)?(?:回复|回答)(?:时)?(?:默认|一律)?用(?:简体中文|繁体中文|中文|英语|英文|日语|日文)|(?:你)?(?:默认|一律)?用(?:简体中文|繁体中文|中文|英语|英文|日语|日文)(?:回复|回答)|(?:always |by default[,]? )?(?:reply|respond|answer) in (?:chinese|english|japanese))$/iu;
  if (language.test(statement)) return "language";
  const brevity = /^(?:(?:你)?(?:每次)?(?:回复|回答)(?:都)?(?:尽量简短|保持简洁)|keep (?:your )?(?:replies|answers) (?:brief|concise))$/iu;
  if (brevity.test(statement)) return "brevity";
  if (/^(?:(?:你)?(?:每次)?(?:回复|回答)(?:都)?先给结论|lead with (?:the )?conclusion)$/iu.test(statement)) return "structure";
}

export function relevantMemories(records: readonly MemoryRecord[], query: string): MemoryRecord[] {
  const wanted = terms(query);
  // Keep the stable context small, with a separate budget from topical recall.
  const priority: Record<MemoryRecord["scope"]["kind"], number> = { group: 0, assistant: 0, user: 1, folder: 2 };
  const general = new Map<string, MemoryRecord>();
  let generalBytes = 0;
  const preferences = records.filter(record => record.applicability === "general")
    .sort((a, b) => priority[a.scope.kind] - priority[b.scope.kind] ||
      b.updatedAt - a.updatedAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  for (const record of preferences) {
    const kind = record.preferenceKind ?? generalMemoryPreference(record.text);
    const size = Buffer.byteLength(record.text);
    if (!kind || general.has(kind) || generalBytes + size > 2048) continue;
    general.set(kind, record);
    generalBytes += size;
  }
  if (wanted.size === 0) return [...general.values()];
  const documents = records.filter(record => record.applicability !== "general").map(record => ({ record, terms: terms(record.text) }));
  const frequencies = new Map<string, number>();
  for (const document of documents) for (const term of document.terms) {
    if (wanted.has(term)) frequencies.set(term, (frequencies.get(term) ?? 0) + 1);
  }
  const averageLength = documents.reduce((sum, document) => sum + document.terms.size, 0) / Math.max(1, documents.length);
  const topical = documents.map(document => {
    let score = 0;
    let exact = false;
    let shortMatches = 0;
    for (const term of wanted) if (document.terms.has(term)) {
      if (eastAsian.test(term) && [...term].length === 2) shortMatches++;
      else exact = true;
      const count = frequencies.get(term)!;
      const weight = Math.log(1 + (documents.length - count + 0.5) / (count + 0.5));
      score += weight / (0.25 + 0.75 * document.terms.size / Math.max(1, averageLength));
    }
    // A shared two-character word alone carries little evidence in longer queries.
    const confident = exact || shortMatches > 1 || wanted.size === 1;
    return { record: document.record, score: confident ? score : 0 };
  }).filter(item => item.score > 0)
    .sort((a, b) => {
      const scoreDiff = b.score - a.score || b.record.updatedAt - a.record.updatedAt;
      if (scoreDiff !== 0) return scoreDiff;
      const ak = JSON.stringify([a.record.scope.kind, a.record.scope.id, a.record.id]);
      const bk = JSON.stringify([b.record.scope.kind, b.record.scope.id, b.record.id]);
      return ak < bk ? -1 : ak > bk ? 1 : 0;
    })
    .map(item => item.record);
  return [...general.values(), ...topical];
}
