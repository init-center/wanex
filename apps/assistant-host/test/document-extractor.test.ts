import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { EnvSecretProvider, SecretResolver } from "@wanex/runtime/secrets";
import { createHostDocumentExtractor } from "../src/resources/document-extractor.js";
import { startAssistantHost } from "../src/application/assistant.js";

const serviceBin = join(
  import.meta.dirname,
  `../../../target/debug/wanex-system-service${process.platform === "win32" ? ".exe" : ""}`,
);

const tempDirs: string[] = [];

afterEach(async () => {
  while (tempDirs.length > 0) {
    await rm(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function createMinimalPdf(text: string): Uint8Array {
  const escaped = text.replaceAll("\\", "\\\\").replaceAll("(", "\\(").replaceAll(")", "\\)");
  const stream = `BT /F1 12 Tf 72 720 Td (${escaped}) Tj ET`;
  const objects = [
    "1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj",
    "2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj",
    "3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj",
    `4 0 obj << /Length ${Buffer.byteLength(stream, "utf8")} >> stream\n${stream}\nendstream endobj`,
    "5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj",
  ];
  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, "utf8"));
    pdf += `${obj}\n`;
  }
  const xrefOffset = Buffer.byteLength(pdf, "utf8");
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i += 1) {
    pdf += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(pdf, "utf8");
}

function createStoredZip(entries: readonly { readonly name: string; readonly content: string }[]): Uint8Array {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, "utf8");
    const dataBuf = Buffer.from(entry.content, "utf8");
    const crc = crc32(dataBuf);
    const local = Buffer.alloc(30 + nameBuf.length + dataBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(dataBuf.length, 18);
    local.writeUInt32LE(dataBuf.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    nameBuf.copy(local, 30);
    dataBuf.copy(local, 30 + nameBuf.length);
    localParts.push(local);

    const central = Buffer.alloc(46 + nameBuf.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(dataBuf.length, 20);
    central.writeUInt32LE(dataBuf.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    nameBuf.copy(central, 46);
    centralParts.push(central);
    offset += local.length;
  }
  const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);
  return Buffer.concat([...localParts, ...centralParts, eocd]);
}

function crc32(buffer: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

describe("host document extractor and universal attachment flow", () => {
  it("extracts UTF-8, PDF, DOCX, and XLSX documents cleanly", async () => {
    const extractor = createHostDocumentExtractor();
    const pdfBytes = createMinimalPdf("Hello Wanex PDF Attachment");
    const pdfResult = await extractor.extract({
      resource: {
        resourceId: "res_pdf",
        sha256: createHash("sha256").update(pdfBytes).digest("hex"),
        sizeBytes: pdfBytes.byteLength,
        kind: "document",
        mediaType: "application/pdf",
      },
      bytes: pdfBytes,
      label: "brief.pdf",
    });
    expect(pdfResult.format).toBe("pdf");
    expect(pdfResult.summary).toBe("PDF · 1 page");
    expect(pdfResult.text).toContain("Hello Wanex PDF Attachment");

    const docxBytes = createStoredZip([
      {
        name: "word/document.xml",
        content:
          '<?xml version="1.0" encoding="UTF-8"?>' +
          '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
          "<w:body><w:p><w:r><w:t>Wanex DOCX Content</w:t></w:r></w:p></w:body></w:document>",
      },
    ]);
    const docxResult = await extractor.extract({
      resource: {
        resourceId: "res_docx",
        sha256: createHash("sha256").update(docxBytes).digest("hex"),
        sizeBytes: docxBytes.byteLength,
        kind: "document",
        mediaType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      },
      bytes: docxBytes,
      label: "memo.docx",
    });
    expect(docxResult.format).toBe("docx");
    expect(docxResult.text).toContain("Wanex DOCX Content");

    const xlsxBytes = createStoredZip([
      {
        name: "xl/workbook.xml",
        content:
          '<?xml version="1.0" encoding="UTF-8"?>' +
          '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ' +
          'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
          '<sheets><sheet name="Summary" sheetId="1" r:id="rId1"/></sheets></workbook>',
      },
      {
        name: "xl/_rels/workbook.xml.rels",
        content:
          '<?xml version="1.0" encoding="UTF-8"?>' +
          '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
          '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
          "</Relationships>",
      },
      {
        name: "xl/worksheets/sheet1.xml",
        content:
          '<?xml version="1.0" encoding="UTF-8"?>' +
          '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
          '<sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Quarter</t></is></c><c r="B1"><v>42</v></c></row></sheetData></worksheet>',
      },
    ]);
    const xlsxResult = await extractor.extract({
      resource: {
        resourceId: "res_xlsx",
        sha256: createHash("sha256").update(xlsxBytes).digest("hex"),
        sizeBytes: xlsxBytes.byteLength,
        kind: "document",
        mediaType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      },
      bytes: xlsxBytes,
      label: "metrics.xlsx",
    });
    expect(xlsxResult.format).toBe("xlsx");
    expect(xlsxResult.text).toContain("A1=Quarter");
    expect(xlsxResult.text).toContain("B1=42");
  });

  it("admits markdown and PDF attachments on a text-only model, projects text to provider, and rejects video/corrupt uploads", async () => {
    const capturedBodies: Array<Record<string, unknown>> = [];
    const server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
      req.on("end", () => {
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>;
        capturedBodies.push(body);
        res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8" });
        res.end(
          `data: ${JSON.stringify({ choices: [{ delta: { content: "Read the attachment." }, finish_reason: null }] })}\n\n` +
            `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop" }] })}\n\n` +
            "data: [DONE]\n\n",
        );
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("server failed to bind");

    const storeDir = await mkdtemp(join(tmpdir(), "wanex-doc-attach-"));
    tempDirs.push(storeDir);

    const host = await startAssistantHost({
      storage: { kind: "store-dir", storeDir },
      serviceBin,
      documentExtractor: createHostDocumentExtractor(),
      modelEndpoint: {
        id: "text-only-endpoint",
        protocol: { id: "openai-chat-completions" },
        connection: {
          id: "conn-text-only",
          providerId: "openai-compatible",
          baseUrl: `http://127.0.0.1:${address.port}/v1`,
          secretRef: "env://WANEX_TEST_DOC_KEY",
        },
        model: {
          id: "deepseek-chat",
          operations: ["conversation"],
          inputModalities: ["text"],
          outputModalities: ["text"],
          features: [],
          catalog: { source: "custom", catalogId: "fixture", revision: "1" },
        },
      },
      secretResolver: new SecretResolver([
        new EnvSecretProvider({ WANEX_TEST_DOC_KEY: "test-secret" }),
      ]),
    });
    try {
      const home = await host.shell.readHome();
      expect(home.providerReadiness.documentsExtracted).toBe(true);

      await expect(
        host.attachments.uploadAttachment({
          content: Uint8Array.from([0, 0, 0, 24, 102, 116, 121, 112]),
          mediaType: "video/mp4",
          label: "clip.mp4",
        }),
      ).rejects.toThrow("does not support video attachment input");

      await expect(
        host.attachments.uploadAttachment({
          content: Uint8Array.from([37, 80, 68, 70]),
          mediaType: "application/pdf",
          label: "corrupt.pdf",
        }),
      ).rejects.toThrow("could not be extracted");

      const uploaded = await host.attachments.uploadAttachment({
        content: Buffer.from("# Architecture Brief\nUniversal documents work!\n", "utf8"),
        mediaType: "text/markdown",
        label: "brief.md",
      });
      expect(uploaded.attachment.resourceKind).toBe("document");

      const submitted = await host.shell.submitConversationOperation({
        text: "What does the brief say?",
      });
      expect(submitted.kind).toBe("assistant.conversation-operation.found");
      if (submitted.kind !== "assistant.conversation-operation.found") return;
      const sessionId = submitted.operation.sessionId;

      const deadline = Date.now() + 10_000;
      let terminal = false;
      while (Date.now() < deadline) {
        const read = await host.shell.readTrackedConversationOperation({ sessionId });
        if (read.kind === "assistant.conversation-operation.found" && read.operation.capabilities.terminal) {
          terminal = read.operation.state === "succeeded";
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      expect(terminal).toBe(true);

      const chatCall = capturedBodies.find((body) => {
        const serialized = JSON.stringify(body.messages ?? []);
        return (
          serialized.includes("What does the brief say?") &&
          !serialized.includes("Name the user's conversation")
        );
      });
      expect(chatCall).toBeDefined();
      expect(JSON.stringify(chatCall!.messages)).toContain("Universal documents work!");

      const transcript = await host.shell.readSessionTranscript({ sessionId, limit: 20 });
      expect(transcript.kind).toBe("assistant.session-transcript.found");
      if (transcript.kind !== "assistant.session-transcript.found") return;
      const userMessage = transcript.transcript.rows.find((entry) => entry.role === "user");
      expect(
        userMessage?.parts.some(
          (part) => part.type === "resource" && part.resourceId === uploaded.attachment.resourceId,
        ),
      ).toBe(true);
      expect(JSON.stringify(userMessage)).not.toContain("Universal documents work!");
    } finally {
      await host.close();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
