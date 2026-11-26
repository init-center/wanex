import { createHash } from "node:crypto";
import { request } from "node:http";
import type { RuntimeAbortSignal } from "@wanex/protocol";
import type { MemoryRecord } from "@wanex/assistant/memories";
import { wellFormedText } from "../resources/text.js";
import { memoryQuery, relevantMemories } from "./memory-retrieval.js";

const CACHE_LIMIT = 4096;
const BATCH_LIMIT = 12;
const RESPONSE_LIMIT = 2 * 1024 * 1024;
const EMBEDDING_MIN_SCORE = 0.45;
// Calibrated jointly for the default Qwen3 embedding and BGE reranker.
const RERANK_MIN_EMBEDDING_SCORE = 0.30;
const RERANK_MIN_SCORE = 0.002;
const PASSIVE_EMBEDDING_SCORE = 0.40;
const PASSIVE_RERANK_SCORE = 0.04;
const RERANK_LIMIT = 10;
const DEADLINE_MS = 1250;

export interface LocalMemoryEmbeddingOptions {
  readonly url: string;
  readonly model: string;
  readonly rerankUrl?: string;
}

export interface LocalMemoryRanker {
  score(query: string, records: readonly MemoryRecord[], signal?: RuntimeAbortSignal): Promise<ReadonlyMap<MemoryRecord, number> | undefined>;
  rerank?(query: string, records: readonly MemoryRecord[], signal?: RuntimeAbortSignal): Promise<ReadonlyMap<MemoryRecord, number> | undefined>;
  close(): void;
}

export function createLocalMemoryRanker(options: LocalMemoryEmbeddingOptions): LocalMemoryRanker {
  const url = loopbackUrl(options.url, "/v1/embeddings");
  const rerankUrl = options.rerankUrl === undefined ? undefined : loopbackUrl(options.rerankUrl, "/v1/rerank");
  const model = options.model.trim();
  if (!model || model.length > 200) throw new Error("Invalid memory embedding model");
  const lifetime = new AbortController();
  const cache = new Map<string, Float32Array>();
  // One local batch at a time keeps concurrent group members from queuing behind inference.
  let active = false;
  let retryAfter = 0;
  let rerankActive = false;
  let rerankRetryAfter = 0;
  return {
    close() {
      lifetime.abort();
      cache.clear();
    },
    async score(query, records, signal) {
      if (active || lifetime.signal.aborted || signal?.aborted || Date.now() < retryAfter) return;
      const inputs = records.map(record => ({
        record,
        key: createHash("sha256").update(JSON.stringify([
          record.scope.kind, record.scope.id, record.id, record.revision, record.text,
        ])).digest("hex"),
      }));
      const missing = inputs.filter(({ key }) => !cache.has(key)).slice(0, BATCH_LIMIT);
      const queryText = /qwen3.embedding/iu.test(model)
        ? `Instruct: Retrieve saved personal facts or preferences that help answer this query.\nQuery: ${query}`
        : query;
      active = true;
      try {
        const input = [queryText, ...missing.map(({ record }) => record.text)];
        const output = await localInference(url, { model, input, encoding_format: "float" }, lifetime.signal, signal);
        const vectors = parseVectors(output, input.length);
        const queryVector = vectors[0]!;
        for (const [index, row] of missing.entries()) {
          cache.set(row.key, vectors[index + 1]!);
          if (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value!);
        }
        const scores = new Map<MemoryRecord, number>();
        for (const { key, record } of inputs) {
          const vector = cache.get(key);
          if (!vector) continue;
          if (vector.length !== queryVector.length) {
            cache.delete(key);
            continue;
          }
          let score = 0;
          for (let i = 0; i < vector.length; i++) score += vector[i]! * queryVector[i]!;
          scores.set(record, score);
        }
        return scores;
      } catch {
        if (!signal?.aborted) retryAfter = Date.now() + 5000;
      } finally {
        active = false;
      }
    },
    ...(rerankUrl === undefined ? {} : {
      async rerank(query: string, records: readonly MemoryRecord[], signal?: RuntimeAbortSignal) {
        if (rerankActive || lifetime.signal.aborted || signal?.aborted || Date.now() < rerankRetryAfter) return;
        rerankActive = true;
        try {
          const documents = records.map(record => record.text);
          const output = await localInference(rerankUrl, { query, documents }, lifetime.signal, signal);
          return parseReranking(output, records);
        } catch {
          if (!signal?.aborted) rerankRetryAfter = Date.now() + 5000;
        } finally {
          rerankActive = false;
        }
      },
    }),
  };
}

function loopbackUrl(value: string, path: string): URL {
  const url = new URL(value);
  if (url.protocol !== "http:" || !["127.0.0.1", "[::1]"].includes(url.hostname) ||
      url.username || url.password || url.search || url.hash || url.pathname !== path)
    throw new Error(`Memory inference requires a literal HTTP loopback ${path} URL`);
  return url;
}

async function localInference(
  url: URL, input: unknown, lifetime: AbortSignal, upstream?: RuntimeAbortSignal,
): Promise<unknown> {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  upstream?.addEventListener("abort", cancel, { once: true });
  if (upstream?.aborted) cancel();
  const signal = AbortSignal.any([lifetime, controller.signal, AbortSignal.timeout(DEADLINE_MS)]);
  try {
    return await requestJson(url, JSON.stringify(input), signal);
  } finally {
    upstream?.removeEventListener("abort", cancel);
  }
}

function requestJson(url: URL, body: string, signal: AbortSignal): Promise<unknown> {
  return new Promise((resolve, reject) => {
    // A direct connection to the validated literal address also avoids process proxies.
    const call = request(url, { method: "POST", agent: false, signal, headers: {
      "content-type": "application/json", accept: "application/json",
    } }, response => {
      if (response.statusCode !== 200) {
        response.destroy();
        reject(new Error("Local memory inference rejected the request"));
        return;
      }
      const chunks: Buffer[] = [];
      let bytes = 0;
      response.on("data", (chunk: Buffer) => {
        bytes += chunk.length;
        if (bytes <= RESPONSE_LIMIT) chunks.push(chunk);
        else response.destroy(new Error("Local memory inference response is too large"));
      });
      response.on("error", reject);
      response.on("end", () => {
        try {
          resolve(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks))));
        } catch (error) { reject(error); }
      });
    });
    call.on("error", reject);
    call.end(body);
  });
}

function parseVectors(value: unknown, count: number): Float32Array[] {
  const data = (value as { data?: unknown } | null)?.data;
  if (!Array.isArray(data) || data.length !== count) throw new Error("Invalid local embeddings");
  const vectors = new Map<number, Float32Array>();
  let dimensions: number | undefined;
  for (const item of data) {
    const { index, embedding } = item ?? {};
    if (!Number.isSafeInteger(index) || index < 0 || index >= count || vectors.has(index) ||
        !Array.isArray(embedding) || embedding.length < 1 || embedding.length > 4096 ||
        !embedding.every(entry => typeof entry === "number" && Number.isFinite(entry)))
      throw new Error("Invalid local embedding row");
    dimensions ??= embedding.length;
    if (embedding.length !== dimensions) throw new Error("Local embedding dimensions differ");
    const norm = Math.sqrt(embedding.reduce((sum: number, component: number) => sum + component * component, 0));
    if (!Number.isFinite(norm) || norm === 0) throw new Error("Invalid local embedding norm");
    vectors.set(index, Float32Array.from(embedding, (component: number) => component / norm));
  }
  return Array.from({ length: count }, (_, index) => vectors.get(index)!);
}

function parseReranking(value: unknown, records: readonly MemoryRecord[]): Map<MemoryRecord, number> {
  const results = (value as { results?: unknown } | null)?.results;
  if (!Array.isArray(results) || results.length !== records.length) throw new Error("Invalid memory reranking results");
  const scores = new Map<MemoryRecord, number>();
  for (const row of results) {
    const { index, relevance_score: score } = row ?? {};
    const record = Number.isSafeInteger(index) ? records[index] : undefined;
    if (!record || scores.has(record) || typeof score !== "number" || !Number.isFinite(score))
      throw new Error("Invalid memory reranking row");
    scores.set(record, score);
  }
  // Older llama.cpp returns logits; current versions return normalized scores.
  if ([...scores.values()].some(score => score < 0 || score > 1)) {
    for (const [record, score] of scores) scores.set(record, 1 / (1 + Math.exp(-score)));
  }
  return scores;
}

export async function rankMemories(
  records: readonly MemoryRecord[],
  text: string,
  ranker?: LocalMemoryRanker,
  options: { readonly signal?: RuntimeAbortSignal | undefined; readonly explicit?: boolean } = {},
): Promise<MemoryRecord[]> {
  const query = memoryQuery(text);
  const lexical = relevantMemories(records, query);
  const topical = records.filter(record => record.applicability !== "general");
  if (!ranker || !/[\p{L}\p{N}]/u.test(query) || topical.length === 0) return lexical;
  const exact = lexical.filter(record => record.applicability !== "general");
  const candidates = [...new Set([...exact, ...topical])];
  const inferenceQuery = wellFormedText(query.slice(0, 1024));
  const scores = await ranker.score(inferenceQuery, candidates, options.signal);
  if (!scores?.size) return lexical;
  const lexicalRanks = new Map(exact.map((record, index) => [record, index]));
  const semantic = [...scores.keys()].sort((a, b) => scores.get(b)! - scores.get(a)!);
  const semanticRanks = new Map(semantic.map((record, index) => [record, index]));
  const fused = (record: MemoryRecord) =>
    2 / (8 + (semanticRanks.get(record) ?? Infinity)) + 1 / (8 + (lexicalRanks.get(record) ?? Infinity));
  const shortlist = [...new Set([...exact, ...semantic])]
    .sort((a, b) => fused(b) - fused(a) || b.updatedAt - a.updatedAt || a.id.localeCompare(b.id));
  const verified = await ranker.rerank?.(inferenceQuery, shortlist.slice(0, RERANK_LIMIT), options.signal);
  const general = lexical.filter(record => record.applicability === "general");
  if (verified) {
    const selected = [...verified.entries()]
      .filter(([record, reviewScore]) => {
        if (hasExactIdentifier(record.text, query)) return true;
        const similarity = scores.get(record) ?? 0;
        if (reviewScore < RERANK_MIN_SCORE || (similarity < RERANK_MIN_EMBEDDING_SCORE && !lexicalRanks.has(record))) return false;
        // Passive personalization requires stronger evidence than a requested lookup.
        return options.explicit || similarity >= PASSIVE_EMBEDDING_SCORE || reviewScore >= PASSIVE_RERANK_SCORE;
      })
      .sort((a, b) => b[1] - a[1]).map(([record]) => record);
    return [...general, ...selected];
  }
  return [...general, ...shortlist.filter(record => {
    const score = scores.get(record);
    return score === undefined ? lexicalRanks.has(record)
      : score >= EMBEDDING_MIN_SCORE || hasExactIdentifier(record.text, query);
  })];
}

function hasExactIdentifier(text: string, query: string): boolean {
  const identifiers = query.match(/[a-z0-9]+(?:[-_./][a-z0-9]+)+/giu) ?? [];
  const tokens = new Set(text.toLowerCase().match(/[a-z0-9]+(?:[-_./][a-z0-9]+)+/giu));
  return identifiers.some(identifier => tokens.has(identifier.toLowerCase()));
}
