import type { MemoryRecord } from "@wanex/assistant/memories";
import { memoryQuery } from "./memory-retrieval.js";
import { memoryTopicIds } from "./memory-topics.js";

const segmenter = new Intl.Segmenter("zh", { granularity: "word" });
const identifier = /[a-z0-9]+(?:[-_./][a-z0-9]+)+/gu;
const stopWords = new Set(["的", "了", "是", "我", "你", "在", "和", "the", "a", "an", "and", "or", "is", "for", "my", "you", "what", "how"]);

function tokenize(text: string) {
  const normalized = memoryQuery(text);
  const ids: string[] = [];
  // Encode the full identifier as a single SQLite token, preserving its separators.
  const prose = normalized.replace(identifier, value => {
    ids.push("identifier" + Buffer.from(value).toString("hex"));
    return " " + value.replace(/[-_./]/g, " ") + " ";
  });
  const words = Array.from(segmenter.segment(prose), ({ segment, isWordLike }) =>
    isWordLike && !stopWords.has(segment) ? segment : "").filter(Boolean);
  // ICU can segment a compound differently from the same name in isolation.
  // Character pairs preserve two-character Chinese lookups inside a compound.
  for (const [run] of prose.matchAll(/\p{Script=Han}+/gu)) {
    let previous: string | undefined;
    for (const character of run) {
      if (previous) words.push(previous + character);
      previous = character;
    }
  }
  return { ids, words };
}

export async function searchMemoryText(records: readonly MemoryRecord[], query: string, limit: number) {
  const { ids, words } = tokenize(query);
  const terms = [...new Set([...ids, ...words])].slice(0, 32);
  if (!terms.length || !records.length) return [];
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(":memory:");
  try {
    db.exec("CREATE VIRTUAL TABLE memory_search USING fts5(exact_id, title, body, tokenize='unicode61 remove_diacritics 2')");
    const insert = db.prepare("INSERT INTO memory_search(rowid, exact_id, title, body) VALUES (?, ?, ?, ?)");
    db.exec("BEGIN");
    for (const [index, record] of records.entries()) {
      const title = tokenize(record.source?.conversationTitle ?? "");
      const body = tokenize(record.text + "\n" + memoryTopicIds(record).join(" "));
      insert.run(index + 1, [...title.ids, ...body.ids].join(" "), title.words.join(" "), body.words.join(" "));
    }
    db.exec("COMMIT");
    const match = terms.map(term => '"' + term.replaceAll('"', '""') + '"').join(" OR ");
    const rows = db.prepare(`
      SELECT rowid FROM memory_search
      WHERE memory_search MATCH ?
      ORDER BY EXISTS (
        SELECT 1 FROM json_each(?) AS requested
        WHERE instr(' ' || exact_id || ' ', ' ' || requested.value || ' ') > 0
      ) DESC, bm25(memory_search, 12, 3, 1), rowid
      LIMIT ?
    `).all(match, JSON.stringify(ids.slice(0, 32)), limit);
    return rows.map(row => records[Number(row.rowid) - 1]!);
  } finally {
    db.close();
  }
}
