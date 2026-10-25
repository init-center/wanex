import { expect, it } from "vite-plus/test";
import { isOperationDetailReadModel, parseOperationDetailRequest } from "../src/operation-details.js";

const detail = { kind: "assistant.operation-detail", detailRef: "reference", revision: "1", blocks: [{ type: "text", title: "Text", text: "```\n<script>literal</script>", truncated: false }] };
it("validates bounded plain-text evidence and rejects unknown fields, block kinds and resource URLs", () => {
  expect(isOperationDetailReadModel(detail)).toBe(true);
  expect(isOperationDetailReadModel({ ...detail, rawInput: "private" })).toBe(false);
  expect(isOperationDetailReadModel({ ...detail, blocks: [{ ...detail.blocks[0], raw: "private" }] })).toBe(false);
  expect(isOperationDetailReadModel({ ...detail, blocks: [{ type: "html", text: "<script>" }] })).toBe(false);
  expect(isOperationDetailReadModel({ ...detail, blocks: [{ type: "image", label: "Image", url: "file:///private", resourceId: "image", sha256: "a".repeat(64) }] })).toBe(false);
  expect(isOperationDetailReadModel({ ...detail, blocks: [{ ...detail.blocks[0], text: "x".repeat(65537) }] })).toBe(false);
  expect(isOperationDetailReadModel({ ...detail, blocks: Array(17).fill(detail.blocks[0]) })).toBe(false);
  const cyclic = { ...detail, self: {} }; cyclic.self = cyclic;
  expect(isOperationDetailReadModel(cyclic)).toBe(false);
});
it("rejects mutation/authority fields in requests and diff read models", () => {
  expect(parseOperationDetailRequest({ sessionId: "session", detailRef: "ref" })).toEqual({ sessionId: "session", detailRef: "ref" });
  expect(() => parseOperationDetailRequest({ sessionId: "session", detailRef: "ref", execute: true })).toThrow();
  expect(() => parseOperationDetailRequest({ sessionId: "session\n", detailRef: "ref" })).toThrow();
  const change = { status: "applied", totalFileCount: 1, files: [{ path: "a.txt", kind: "create", after: { text: "hi", truncated: false } }] };
  expect(isOperationDetailReadModel({ ...detail, blocks: [{ type: "changes", change }] })).toBe(true);
  expect(isOperationDetailReadModel({ ...detail, blocks: [{ type: "changes", change: { ...change, actions: ["undo"] } }] })).toBe(false);
  expect(isOperationDetailReadModel({ ...detail, blocks: [{ type: "changes", change: { ...change, totalFileCount: 0 } }] })).toBe(false);
});
it("accepts only typed notices and bounded folder names, never free-form diagnostics or grants", () => {
  const valid = (block: unknown) => isOperationDetailReadModel({ ...detail, blocks: [block] });
  expect(valid({ type: "notice", code: "target_directory_invalid" })).toBe(true);
  expect(valid({ type: "notice", code: "unknown" })).toBe(false);
  expect(valid({ type: "notice", code: "operation_failed", message: "private" })).toBe(false);
  expect(valid({ type: "notice", tone: "error", message: "private" })).toBe(false);
  expect(valid({ type: "folders", entries: [], truncated: false })).toBe(true);
  expect(valid({ type: "folders", entries: [{ name: "project" }], truncated: false })).toBe(true);
  expect(valid({ type: "folders", entries: [{ name: "project", grantId: "private" }], truncated: false })).toBe(false);
  expect(valid({ type: "folders", entries: Array.from({ length: 129 }, () => ({ name: "project" })), truncated: false })).toBe(false);
});
it("accepts only exact loopback previews with no navigation credentials", () => {
  const valid = (url: string) => isOperationDetailReadModel({
    ...detail,
    blocks: [{ type: "preview", id: `wprev_${"a".repeat(64)}`, url, expiresAt: 10_000 }]
  });
  expect(valid("http://127.0.0.1:4321/ready")).toBe(true);
  expect(valid("http://localhost:4321/ready")).toBe(false);
  expect(valid("https://127.0.0.1:4321/ready")).toBe(false);
  expect(valid("http://user:pass@127.0.0.1:4321/ready")).toBe(false);
  expect(valid("http://127.0.0.1:4321/ready#private")).toBe(false);
});
