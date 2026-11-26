import { posix } from "node:path";
import type { RuntimeAbortSignal } from "@wanex/protocol";
import type { SaxesTagNS } from "saxes";
import { wellFormedText } from "../resources/text.js";

const xmlLimit = 2 * 1024 * 1024;
const characterLimit = 12_000;
const namespaces = {
  word: /\/wordprocessingml\/(?:2006\/)?main$/u,
  spreadsheet: /\/spreadsheetml\/(?:2006\/)?main$/u,
};

export type DocumentRange = { readonly start: number; readonly count: number; readonly sheet?: string };

async function readOfficeXml(
  bytes: Uint8Array, names: ReadonlySet<string>, signal?: RuntimeAbortSignal,
) {
  const { fromBufferPromise } = await import("yauzl");
  const zip = await fromBufferPromise(
    Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength),
    { lazyEntries: true, autoClose: false, validateEntrySizes: true, strictFileNames: true },
  );
  const files = new Map<string, string>();
  try {
    if (zip.entryCount > 1024) throw new Error("Document has too many archive entries");
    for await (const entry of zip.eachEntry()) {
      active(signal);
      if (!names.has(entry.fileName)) continue;
      if (files.has(entry.fileName) || entry.uncompressedSize > xmlLimit)
        throw new Error("Document XML is duplicated or too large");
      const stream = await zip.openReadStreamPromise(entry);
      const decoder = new TextDecoder("utf-8", { fatal: true });
      let xml = "", size = 0;
      for await (const chunk of stream) {
        active(signal);
        size += chunk.byteLength;
        if (size > xmlLimit) throw new Error("Document XML is too large");
        xml += decoder.decode(chunk, { stream: true });
      }
      files.set(entry.fileName, xml + decoder.decode());
    }
  } finally {
    zip.close();
  }
  return files;
}

function required(files: ReadonlyMap<string, string>, name: string): string {
  const value = files.get(name);
  if (value === undefined) throw new Error("Document is missing a required XML part");
  return value;
}

function attribute(tag: SaxesTagNS, local: string, namespace?: RegExp): string | undefined {
  return Object.values(tag.attributes).find(attr =>
    attr.local === local && (namespace === undefined || namespace.test(attr.uri)),
  )?.value;
}

async function parseXml(xml: string, handlers: {
  open?: (tag: SaxesTagNS) => void;
  close?: (tag: SaxesTagNS) => void;
  text?: (value: string) => void;
}, signal?: RuntimeAbortSignal) {
  const { SaxesParser } = await import("saxes");
  const parser = new SaxesParser({ xmlns: true });
  let depth = 0;
  parser.on("doctype", () => { throw new Error("Document type declarations are not permitted"); });
  parser.on("opentag", tag => {
    if (++depth > 128) throw new Error("Document XML nesting is too deep");
    handlers.open?.(tag);
  });
  parser.on("closetag", tag => { handlers.close?.(tag); depth--; });
  parser.on("text", text => handlers.text?.(text));
  for (let offset = 0; offset < xml.length; offset += 16_384) {
    active(signal);
    parser.write(xml.slice(offset, offset + 16_384));
  }
  parser.close();
}

function active(signal?: RuntimeAbortSignal) {
  if (signal?.aborted) throw new Error("Document read cancelled");
}

export async function readWord(bytes: Uint8Array, range: DocumentRange, signal?: RuntimeAbortSignal) {
  const name = "word/document.xml";
  const files = await readOfficeXml(bytes, new Set([name]), signal);
  const sections: { paragraph: number; heading?: true; text: string; truncated?: true }[] = [];
  let paragraph = 0, cursor = 0, nesting = 0, inText = false, heading = false, text = "", clipped = false;
  let remaining = characterLimit;
  let next: number | undefined;
  await parseXml(required(files, name), {
    open(tag) {
      if (!namespaces.word.test(tag.uri)) return;
      if (tag.local === "p") {
        if (nesting++ !== 0) return;
        cursor = ++paragraph;
        text = "";
        heading = clipped = false;
      }
      if (nesting !== 1) return;
      if (tag.local === "pStyle") heading = /^(?:Title|Heading\s*\d+)$/iu.test(attribute(tag, "val") ?? "");
      if (tag.local === "t") inText = true;
      if (tag.local === "tab" || tag.local === "br") append(" ");
    },
    text(value) { if (inText && nesting === 1) append(value); },
    close(tag) {
      if (!namespaces.word.test(tag.uri)) return;
      if (tag.local === "t") inText = false;
      if (tag.local !== "p" || --nesting !== 0 || cursor < range.start) return;
      if (cursor >= range.start + range.count || remaining <= 0) { next ??= cursor; return; }
      const visible = wellFormedText(text.trim());
      if (!visible) return;
      remaining -= visible.length;
      sections.push({ paragraph: cursor, ...(heading ? { heading: true } : {}), text: visible, ...(clipped ? { truncated: true } : {}) });
    },
  }, signal);
  return { format: "docx", totalParagraphs: paragraph, sections, ...(next === undefined ? {} : { next }) };

  function append(value: string) {
    if (cursor < range.start || cursor >= range.start + range.count) return;
    const limit = Math.max(0, Math.min(remaining, 4_000));
    if (text.length + value.length > limit) clipped = true;
    if (text.length < limit) text += value.slice(0, limit - text.length);
  }
}

export async function readSpreadsheet(bytes: Uint8Array, range: DocumentRange, signal?: RuntimeAbortSignal) {
  const workbook = "xl/workbook.xml", relationPart = "xl/_rels/workbook.xml.rels";
  const stringsPart = "xl/sharedStrings.xml";
  const files = await readOfficeXml(bytes, new Set([workbook, relationPart, stringsPart]), signal);
  const sheets = new Map<string, string>();
  await parseXml(required(files, workbook), {
    open(tag) {
      if (tag.local !== "sheet" || !namespaces.spreadsheet.test(tag.uri)) return;
      const name = attribute(tag, "name"), id = attribute(tag, "id", /\/relationships$/u);
      if (name && id && sheets.size < 200) sheets.set(name, id);
    },
  }, signal);
  const sheet = range.sheet ?? sheets.keys().next().value;
  const id = sheet === undefined ? undefined : sheets.get(sheet);
  if (!id) return { format: "xlsx", sections: [], status: "sheet_not_found", sheets: [...sheets.keys()] };
  let sheetPart: string | undefined;
  await parseXml(required(files, relationPart), {
    open(tag) {
      if (tag.local !== "Relationship" || attribute(tag, "Id") !== id ||
          attribute(tag, "TargetMode")?.toLowerCase() === "external" ||
          !attribute(tag, "Type")?.endsWith("/worksheet")) return;
      const target = attribute(tag, "Target");
      if (target === undefined || target.includes("\\") || target.includes("%")) return;
      const name = target.startsWith("/") ? posix.normalize(target.slice(1)) : posix.join("xl", target);
      if (/^xl\/worksheets\/[^/]+\.xml$/u.test(name)) sheetPart = name;
    },
  }, signal);
  if (sheetPart === undefined) throw new Error("Spreadsheet sheet relationship is invalid");
  const shared: string[] = [];
  const xml = files.get(stringsPart);
  if (xml !== undefined) {
    let value = "", inText = false;
    await parseXml(xml, {
      open(tag) {
        if (!namespaces.spreadsheet.test(tag.uri)) return;
        if (tag.local === "si") value = "";
        if (tag.local === "t") inText = true;
      },
      text(text) { if (inText && value.length < 500) value += text.slice(0, 500 - value.length); },
      close(tag) {
        if (!namespaces.spreadsheet.test(tag.uri)) return;
        if (tag.local === "t") inText = false;
        if (tag.local === "si") shared.push(value);
      },
    }, signal);
  }
  const sheetFiles = await readOfficeXml(bytes, new Set([sheetPart]), signal);
  const sections: { row: number; cells: { ref: string; value: string; formula?: string }[] }[] = [];
  let row = 0, next: number | undefined, length = 0;
  let current: typeof sections[number] | undefined;
  let cell: { ref: string; raw: string; kind: string; formula: string } | undefined;
  let field: "raw" | "formula" | undefined;
  let truncated = false;
  await parseXml(required(sheetFiles, sheetPart), {
    open(tag) {
      if (!namespaces.spreadsheet.test(tag.uri)) return;
      if (tag.local === "row") {
        const number = Number(attribute(tag, "r") ?? row + 1);
        if (!Number.isSafeInteger(number) || number <= row || number > 1_048_576) throw new Error("Invalid spreadsheet row");
        row = number;
        if (row >= range.start + range.count || length >= characterLimit) { next ??= row; return; }
        if (row >= range.start) current = { row, cells: [] };
      }
      if (!current) return;
      if (tag.local === "c") {
        const ref = attribute(tag, "r");
        if (ref && /^[A-Z]{1,3}\d{1,7}$/u.test(ref))
          cell = { ref, raw: "", formula: "", kind: attribute(tag, "t") ?? "n" };
      }
      if (tag.local === "v" || tag.local === "t") field = "raw";
      if (tag.local === "f") field = "formula";
    },
    text(value) {
      if (cell && field) {
        if (cell[field].length + value.length > 500) truncated = true;
        cell[field] += value.slice(0, 500 - cell[field].length);
      }
    },
    close(tag) {
      if (!namespaces.spreadsheet.test(tag.uri)) return;
      if (tag.local === "row") {
        if (current?.cells.length) sections.push(current);
        current = undefined;
      }
      if (tag.local === "v" || tag.local === "t" || tag.local === "f") field = undefined;
      if (tag.local !== "c" || !cell || !current) return;
      const value = cell.kind === "s" && /^\d+$/u.test(cell.raw) ? shared[Number(cell.raw)] ?? ""
        : cell.kind === "b" ? cell.raw === "1" ? "TRUE" : "FALSE" : cell.raw;
      const cost = value.length + cell.formula.length + cell.ref.length + 32;
      if (length + cost > characterLimit || current.cells.length >= 80) truncated = true;
      else if (value || cell.formula) {
        current.cells.push({ ref: cell.ref, value: wellFormedText(value), ...(cell.formula ? { formula: wellFormedText(cell.formula) } : {}) });
        length += cost;
      }
      cell = undefined;
    },
  }, signal);
  return {
    format: "xlsx", sheet: sheet!, sheets: [...sheets.keys()], sections,
    ...(next === undefined ? {} : { next }), ...(truncated ? { truncated: true } : {}),
  };
}
