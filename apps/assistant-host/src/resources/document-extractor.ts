import {
  DEFAULT_DOCUMENT_MAX_CHARS,
  createUtf8DocumentExtractor,
  isOfficeDocumentMediaType,
  normalizeMediaType,
  type DocumentExtractor
} from "@wanex/runtime/resources";
import { readPdf } from "../workspace/document.js";
import { readSpreadsheet, readWord } from "../workspace/office-documents.js";

const MAX_BINARY_DOCUMENT_BYTES = 20 * 1024 * 1024;
const PDF_PAGE_LIMIT = 24;
const WORD_PARAGRAPH_LIMIT = 200;
const SPREADSHEET_ROW_LIMIT = 200;

const DOCX_MEDIA_TYPE =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const XLSX_MEDIA_TYPE =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

export function createHostDocumentExtractor(options: {
  readonly maxTextBytes?: number;
  readonly maxChars?: number;
} = {}): DocumentExtractor {
  const maxChars = options.maxChars ?? DEFAULT_DOCUMENT_MAX_CHARS;
  const utf8 = createUtf8DocumentExtractor({
    ...(options.maxTextBytes === undefined ? {} : { maxBytes: options.maxTextBytes }),
    maxChars,
  });

  return {
    supports(resource) {
      if (utf8.supports(resource)) return true;
      const mediaType = normalizeMediaType(resource.mediaType);
      return (
        mediaType === "application/pdf" ||
        isOfficeDocumentMediaType(mediaType)
      );
    },

    async extract(request) {
      if (utf8.supports(request.resource)) {
        return await utf8.extract(request);
      }
      if (request.signal?.aborted) {
        throw new Error("Document extraction cancelled");
      }
      if (request.bytes.byteLength > MAX_BINARY_DOCUMENT_BYTES) {
        throw new Error(
          `Document ${request.resource.resourceId} exceeds the ${MAX_BINARY_DOCUMENT_BYTES} byte extraction limit`,
        );
      }
      const mediaType = normalizeMediaType(request.resource.mediaType);
      if (mediaType === "application/pdf") {
        const result = await readPdf(
          request.bytes,
          { start: 1, count: PDF_PAGE_LIMIT },
          request.signal,
        );
        const lines = result.sections
          .filter((section) => section.text.length > 0)
          .map((section) => `[Page ${section.page}]\n${section.text}`);
        const joined = lines.join("\n\n");
        const truncated =
          result.next !== undefined ||
          result.sections.some((section) => section.truncated === true) ||
          joined.length > maxChars;
        return {
          text: joined.slice(0, maxChars),
          format: "pdf",
          summary: `PDF · ${result.totalPages} ${result.totalPages === 1 ? "page" : "pages"}`,
          ...(truncated ? { truncated: true } : {}),
        };
      }
      if (mediaType === DOCX_MEDIA_TYPE) {
        const result = await readWord(
          request.bytes,
          { start: 1, count: WORD_PARAGRAPH_LIMIT },
          request.signal,
        );
        const joined = result.sections
          .map((section) => (section.heading ? `# ${section.text}` : section.text))
          .join("\n\n");
        const truncated =
          result.next !== undefined ||
          result.sections.some((section) => section.truncated === true) ||
          joined.length > maxChars;
        return {
          text: joined.slice(0, maxChars),
          format: "docx",
          summary: `DOCX · ${result.totalParagraphs} paragraphs`,
          ...(truncated ? { truncated: true } : {}),
        };
      }
      if (mediaType === XLSX_MEDIA_TYPE) {
        const result = await readSpreadsheet(
          request.bytes,
          { start: 1, count: SPREADSHEET_ROW_LIMIT },
          request.signal,
        );
        const rows = result.sections.map((section) => {
          const cells = section.cells
            .map((cell) =>
              cell.formula
                ? `${cell.ref}=${cell.value} (${cell.formula})`
                : `${cell.ref}=${cell.value}`,
            )
            .join(" | ");
          return `Row ${section.row}: ${cells}`;
        });
        const joined = rows.join("\n");
        const sheetName = "sheet" in result ? result.sheet : undefined;
        const sheetCount = result.sheets.length;
        const truncated =
          ("next" in result && result.next !== undefined) ||
          ("truncated" in result && result.truncated === true) ||
          sheetCount > 1 ||
          joined.length > maxChars;
        return {
          text: joined.slice(0, maxChars),
          format: "xlsx",
          summary: sheetName
            ? `XLSX · sheet "${sheetName}" (${sheetCount} ${sheetCount === 1 ? "sheet" : "sheets"})`
            : `XLSX · ${sheetCount} sheets`,
          ...(truncated ? { truncated: true } : {}),
        };
      }
      throw new Error(
        `Unsupported document media type for extraction: ${mediaType ?? "unknown"}`,
      );
    },
  };
}
