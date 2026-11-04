import type { MemoryRecord } from "@wanex/assistant/memories";

const ignored = new Set([
  "a", "an", "and", "are", "as", "at", "be", "been", "but", "by", "can", "could",
  "do", "does", "for", "from", "had", "has", "have", "how", "i", "if", "in", "is",
  "it", "its", "me", "my", "of", "on", "or", "our", "please", "should", "so", "that",
  "the", "their", "them", "there", "these", "they", "this", "to", "us", "was", "we",
  "use", "using", "were", "what", "when", "where", "which", "will", "with", "would", "you", "your",
  "我们", "你们", "他们", "这个", "那个", "这些", "那些", "什么", "怎么", "如何",
  "可以", "是否", "一下", "请问", "帮我", "需要", "应该", "使用", "哪个", "怎样",
]);

/** A bounded lexical query, not semantic similarity or an instruction interpreter. */
export function memoryQuery(text: string): string {
  return text.slice(0, 8192).normalize("NFKC").toLowerCase();
}

function terms(text: string): Set<string> {
  const result = new Set<string>();
  for (const match of memoryQuery(text).matchAll(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+|[\p{L}\p{N}_]+/gu)) {
    const word = match[0];
    if (/^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+$/u.test(word)) {
      const characters = [...word];
      // Single ideographs produce too many accidental matches between unrelated facts.
      for (let index = 0; index + 1 < characters.length; index++) {
        const pair = characters[index]! + characters[index + 1]!;
        if (!ignored.has(pair)) result.add(pair);
      }
    } else if (!ignored.has(word)) result.add(word);
  }
  return result;
}

export function relevantMemories(records: readonly MemoryRecord[], query: string): MemoryRecord[] {
  const wanted = terms(query);
  if (wanted.size === 0) return [];
  const documents = records.map(record => ({ record, terms: terms(record.text) }));
  const frequencies = new Map<string, number>();
  for (const document of documents) for (const term of document.terms) {
    if (wanted.has(term)) frequencies.set(term, (frequencies.get(term) ?? 0) + 1);
  }
  const averageLength = documents.reduce((sum, document) => sum + document.terms.size, 0) / Math.max(1, documents.length);
  return documents.map(document => {
    let score = 0;
    for (const term of wanted) if (document.terms.has(term)) {
      const count = frequencies.get(term)!;
      const weight = Math.log(1 + (documents.length - count + 0.5) / (count + 0.5));
      score += weight / (0.25 + 0.75 * document.terms.size / Math.max(1, averageLength));
    }
    return { record: document.record, score };
  }).filter(item => item.score > 0)
    .sort((a, b) => b.score - a.score || b.record.updatedAt - a.record.updatedAt ||
      JSON.stringify([a.record.scope.kind, a.record.scope.id, a.record.id]).localeCompare(JSON.stringify([b.record.scope.kind, b.record.scope.id, b.record.id])))
    .map(item => item.record);
}
