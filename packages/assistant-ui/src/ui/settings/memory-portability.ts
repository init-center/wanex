import type { MemoryRecord } from "@wanex/assistant/memories";
import type { SkillDetail } from "@wanex/assistant/skills";

export const MEMORY_EXPORT_KIND = "wanex.memory-export" as const;
export const MEMORY_EXPORT_VERSION = 1 as const;
export const MAX_MEMORY_IMPORT_BYTES = 512 * 1024;
export const MAX_MEMORY_IMPORT_RECORDS = 200;
export const MAX_MEMORY_RECORD_CHARS = 2000;

export interface MemoryExportPayload {
  readonly kind: typeof MEMORY_EXPORT_KIND;
  readonly version: typeof MEMORY_EXPORT_VERSION;
  readonly exportedAt: string;
  readonly records: readonly {
    readonly text: string;
    readonly updatedAt?: number;
  }[];
}

export type MemoryImportParseResult =
  | {
      readonly ok: true;
      readonly items: readonly string[];
      readonly skippedDuplicates: number;
    }
  | {
      readonly ok: false;
      readonly error: "too_large" | "invalid_format" | "too_many_records" | "empty";
    };

/** Serializes active saved memories into a clean portable JSON payload without internal IDs or secrets. */
export function formatMemoryExportJson(
  records: readonly MemoryRecord[],
  now: Date = new Date(),
): string {
  const saved = records.filter((record) => record.state === "saved" && record.text.trim().length > 0);
  const payload: MemoryExportPayload = {
    kind: MEMORY_EXPORT_KIND,
    version: MEMORY_EXPORT_VERSION,
    exportedAt: now.toISOString(),
    records: saved.map((record) => ({
      text: record.text,
      ...(Number.isFinite(record.updatedAt) ? { updatedAt: record.updatedAt } : {}),
    })),
  };
  return `${JSON.stringify(payload, null, 2)}\n`;
}

/** Validates and deduplicates an imported memory JSON document against existing saved records. */
export function parseMemoryImportJson(
  rawText: string,
  existingRecords: readonly MemoryRecord[],
): MemoryImportParseResult {
  const byteLength = new TextEncoder().encode(rawText).byteLength;
  if (byteLength > MAX_MEMORY_IMPORT_BYTES) {
    return { ok: false, error: "too_large" };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return { ok: false, error: "invalid_format" };
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return { ok: false, error: "invalid_format" };
  }
  const obj = parsed as Record<string, unknown>;
  if (
    obj.kind !== MEMORY_EXPORT_KIND ||
    obj.version !== MEMORY_EXPORT_VERSION ||
    !Array.isArray(obj.records)
  ) {
    return { ok: false, error: "invalid_format" };
  }
  if (obj.records.length > MAX_MEMORY_IMPORT_RECORDS) {
    return { ok: false, error: "too_many_records" };
  }

  const known = new Set(
    existingRecords
      .filter((record) => record.state === "saved")
      .map((record) => normalizeMemoryKey(record.text)),
  );
  const items: string[] = [];
  let skippedDuplicates = 0;

  for (const entry of obj.records) {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
      return { ok: false, error: "invalid_format" };
    }
    const text = (entry as Record<string, unknown>).text;
    if (typeof text !== "string" || text.includes("\0")) {
      return { ok: false, error: "invalid_format" };
    }
    const trimmed = text.trim();
    if (trimmed.length === 0 || trimmed.length > MAX_MEMORY_RECORD_CHARS) {
      return { ok: false, error: "invalid_format" };
    }
    const key = normalizeMemoryKey(trimmed);
    if (known.has(key)) {
      skippedDuplicates += 1;
      continue;
    }
    known.add(key);
    items.push(trimmed);
  }

  if (obj.records.length === 0) {
    return { ok: false, error: "empty" };
  }
  return { ok: true, items, skippedDuplicates };
}

function normalizeMemoryKey(text: string): string {
  return text.trim().replace(/\s+/gu, " ").toLocaleLowerCase();
}

function triggerLocalDownload(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Downloads active saved memories as a portable UTF-8 JSON file. */
export function downloadMemoryExport(
  records: readonly MemoryRecord[],
  now: Date = new Date(),
): void {
  const dateStamp = now.toISOString().slice(0, 10);
  triggerLocalDownload(
    `wanex-memories-${dateStamp}.json`,
    formatMemoryExportJson(records, now),
    "application/json;charset=utf-8",
  );
}

/** Downloads a skill's canonical SKILL.md document locally. */
export function downloadSkillMarkdown(
  skill: Pick<SkillDetail, "name" | "instructions">,
): void {
  const stem =
    skill.name
      .trim()
      .replace(/[/\\:*?"<>|\u0000-\u001f]+/gu, "_")
      .slice(0, 64) || "skill";
  const body = skill.instructions.endsWith("\n")
    ? skill.instructions
    : `${skill.instructions}\n`;
  triggerLocalDownload(`${stem}.SKILL.md`, body, "text/markdown;charset=utf-8");
}
