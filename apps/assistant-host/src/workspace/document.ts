import { basename, extname } from "node:path";
import type { JsonValue, RuntimeAbortSignal } from "@wanex/protocol";
import type { ExecutionFileSystem } from "@wanex/runtime/execution";
import { wellFormedText } from "../resources/text.js";
import { readDeliveredFile } from "./present-files.js";
import { type DocumentRange, readSpreadsheet, readWord } from "./office-documents.js";

export const WORKSPACE_DOCUMENT = "workspace_read_document";
export const WORKSPACE_DOCUMENT_IMPLEMENTATION = "wanex.assistant.workspace.read-document";

export async function readWorkspaceDocument(
  fs: ExecutionFileSystem, path: string, input: Record<string, JsonValue>, signal?: RuntimeAbortSignal,
) {
  const format = extname(path).toLowerCase();
  if (format !== ".pdf" && format !== ".docx" && format !== ".xlsx")
    throw new Error("Choose a PDF, DOCX or XLSX file");
  const start = input.start ?? 1, count = input.count ?? 12, sheet = input.sheet;
  if (typeof start !== "number" || !Number.isInteger(start) || start < 1 || start > 1_048_576 ||
      typeof count !== "number" || !Number.isInteger(count) || count < 1 || count > 30 ||
      sheet !== undefined && (format !== ".xlsx" || typeof sheet !== "string" || !sheet || sheet.length > 100))
    throw new Error("Invalid document location or range");
  const range = { start, count, ...(typeof sheet === "string" ? { sheet } : {}) };
  if (signal?.aborted) throw new Error("Document read cancelled");
  const file = await readDeliveredFile(fs, path);
  const bytes = file.content;
  try {
    const result = format === ".pdf" ? await readPdf(bytes, range, signal)
      : format === ".docx" ? await readWord(bytes, range, signal)
        : await readSpreadsheet(bytes, range, signal);
    if (signal?.aborted) throw new Error("Document read cancelled");
    return { name: basename(path), ...result };
  } catch {
    throw new Error(signal?.aborted ? "Document read cancelled" : "Document could not be read. It may be malformed, encrypted or above the extraction limit.");
  }
}

export async function readPdf(bytes: Uint8Array, range: DocumentRange, signal?: RuntimeAbortSignal) {
  const { getDocument } = await import("unpdf/pdfjs");
  if (signal?.aborted) throw new Error("Document read cancelled");
  const loading = getDocument({
    data: Uint8Array.from(bytes), useWorkerFetch: false, disableFontFace: true, useSystemFonts: false,
    stopAtErrors: true, enableXfa: false, useWasm: false, verbosity: 0,
  });
  let closed: Promise<void> | undefined;
  const close = () => closed ??= loading.destroy();
  const abort = () => { void close().catch(() => undefined); };
  signal?.addEventListener("abort", abort, { once: true });
  if (signal?.aborted) abort();
  try {
    const document = await loading.promise;
    const sections: { page: number; text: string; truncated?: true }[] = [];
    let next = range.start;
    let remaining = 12_000;
    for (; next <= document.numPages && next < range.start + range.count && remaining > 0; next++) {
      if (signal?.aborted) throw new Error("Document read cancelled");
      const page = await document.getPage(next);
      const reader = page.streamTextContent().getReader();
      let text = "", truncated = false;
      const limit = Math.min(remaining, 4000);
      try {
        for (;;) {
          const value = await reader.read();
          if (value.done) break;
          for (const item of value.value.items) {
            if (!("str" in item)) continue;
            const piece = item.str + (item.hasEOL ? "\n" : " ");
            if (text.length + piece.length > limit) {
              text += piece.slice(0, limit - text.length);
              truncated = true;
              break;
            }
            text += piece;
          }
          if (truncated) break;
        }
      } finally {
        await reader.cancel();
        reader.releaseLock();
        page.cleanup();
      }
      text = wellFormedText(text.trim());
      remaining -= text.length;
      sections.push({ page: next, text, ...(truncated ? { truncated: true } : {}) });
    }
    return {
      format: "pdf", totalPages: document.numPages, sections,
      ...(sections.length > 0 && sections.every(page => !page.text) ? { status: "no_extractable_text" } : {}),
      ...(next <= document.numPages ? { next } : {}),
    };
  } finally {
    signal?.removeEventListener("abort", abort);
    await close();
  }
}
