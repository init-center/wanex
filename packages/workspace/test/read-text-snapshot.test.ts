import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"
import { WorkspaceReadTextTool } from "../src/tools/read-tool.js"
import { WorkspaceFileReader, sha256Text } from "../src/changesets/index.js"
import type { ToolInvocation } from "@wanex/runtime/tools"
import { createWorkspaceTestExecution, disposeWorkspaceTestExecution } from "./execution.js"
const dirs: string[] = []
afterEach(async () => { await disposeWorkspaceTestExecution(); for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true }) })
const invocation = (input: ToolInvocation["input"]): ToolInvocation => ({ principalId: "p", sessionId: "s", inputId: "i", turnId: "t", attemptId: "a", toolCallId: "c", toolName: "workspace_read_text", idempotencyKey: "k", resources: {} as ToolInvocation["resources"], input })
async function fixture(bytes: string | Uint8Array, limit = 64) {
 const root = await mkdtemp(join(tmpdir(), "wanex-text-snapshot-")); dirs.push(root)
 await writeFile(join(root, "f"), bytes)
 const { scope } = await createWorkspaceTestExecution({ rootDir: root })
 const tool = new WorkspaceReadTextTool({ scopeId: "snapshot", rootDir: root, fileSystem: scope.fileSystem, maxOutputBytes: limit })
 return { root, scope, tool, read: async (input: Record<string, string | number> = {}) => {
   const result = await tool.invoke(invocation({ path: "f", ...input }))
   if (result.outcome !== "succeeded" || result.content?.[0]?.type !== "json") throw new Error("unexpected result")
   return result.content[0].value as Record<string, unknown>
 } }
}
describe("bounded UTF-8 snapshots", () => {
 it("keeps hash and byte windows consistent across multibyte boundaries", async () => {
   const f = await fixture("ab中cd", 4)
   const first = await f.read()
   expect(first).toMatchObject({ text: "ab", retainedBytes: 2, nextCursor: expect.any(String), nextStartLine: null, sha256: sha256Text("ab中cd") })
   const second = await f.read({ cursor: first.nextCursor as string })
   expect(second).toMatchObject({ text: "中c", nextCursor: expect.any(String), nextStartLine: null })
   expect(await f.read({ cursor: second.nextCursor as string })).toMatchObject({ text: "d", nextCursor: null })
   expect(f.tool.inputSchema.properties).not.toHaveProperty("offsetBytes")
   expect(first).not.toHaveProperty("nextOffsetBytes")
 })
 it("returns an actionable failure for guessed multibyte offsets and succeeds by line", async () => {
   const f = await fixture("标题\n中文正文\n")
   for (const input of [{ offsetBytes: 1 }, { offsetBytes: 9999 }, { startLine: 99 }]) {
     expect(await f.tool.invoke(invocation({ path: "f", ...input }))).toMatchObject({ outcome: "failed", content: [{ type: "json", value: { code: "workspace_read_invalid_range", effects: "none" } }] })
   }
   expect(await f.read({ startLine: 2 })).toMatchObject({ text: "中文正文\n", startLine: 2 })
 })
 it("binds continuations to a file and version across tool instances", async () => {
   const f = await fixture("中文正文😀末尾", 5)
   const first = await f.read()
   const reloaded = new WorkspaceReadTextTool({ scopeId: "snapshot", rootDir: f.root, fileSystem: f.scope.fileSystem, maxOutputBytes: 5 })
   expect(await reloaded.invoke(invocation({ path: "f", cursor: first.nextCursor as string }))).toMatchObject({ outcome: "succeeded" })
   await writeFile(join(f.root, "other"), "中文正文😀末尾")
   expect(await f.tool.invoke(invocation({ path: "other", cursor: first.nextCursor as string }))).toMatchObject({ outcome: "failed", content: [{ type: "json", value: { code: "workspace_read_invalid_range" } }] })
   await writeFile(join(f.root, "f"), "变了")
   expect(await reloaded.invoke(invocation({ path: "f", cursor: first.nextCursor as string }))).toMatchObject({ outcome: "failed", content: [{ type: "json", value: { code: "workspace_read_version_changed" } }] })
 })
 it("assembles long multibyte lines without missing or repeated content", async () => {
   const text = "\ufeff标题\r\n" + "汉字😀é".repeat(100) + "\r\n最后一行"
   const f = await fixture(text, 17)
   let actual = "", cursor: string | undefined
   for (let page = 0; page < 200; page++) {
     const result = await f.read(cursor === undefined ? {} : { cursor })
     actual += result.text
     if (result.nextCursor === null) break
     cursor = result.nextCursor as string
   }
   expect(actual).toBe(text)
 })
 it("rejects malformed and contradictory continuations explicitly", async () => {
   const f = await fixture("abc中文", 3), first = await f.read()
   for (const input of [{ cursor: "garbage" }, { cursor: first.nextCursor as string, startLine: 1 }]) {
     expect(await f.tool.invoke(invocation({ path: "f", ...input }))).toMatchObject({ outcome: "failed", content: [{ type: "json", value: { code: "workspace_read_invalid_range" } }] })
   }
 })
 it("preserves BOM and CRLF and supports line windows", async () => {
   const base = "\ufefffirst\r\n第二行\r\nlast"
   const f = await fixture(base)
   expect(await f.read({ startLine: 2, lineCount: 1 })).toMatchObject({ text: "第二行\r\n", startLine: 2, endLine: 2, sha256: sha256Text(base) })
   expect(await new WorkspaceFileReader(f.root, f.scope.fileSystem).readText("f")).toBe(base)
 })
 it("rejects invalid UTF-8 rather than returning fabricated replacement characters", async () => {
   const f = await fixture(Uint8Array.from([0xc3, 0x28]))
   expect(await f.tool.invoke(invocation({ path: "f" }))).toMatchObject({ outcome: "failed", content: [{ type: "json", value: { code: "workspace_read_invalid_utf8", effects: "none" } }] })
 })
 it("does not assemble a snapshot with path-reopening range calls", async () => {
   const f = await fixture("a".repeat(65536) + "b".repeat(65536))
   const range = vi.spyOn(f.scope.fileSystem, "readRange").mockRejectedValue(new Error("reopened a changing path"))
   expect(await f.read()).toMatchObject({ sha256: sha256Text("a".repeat(65536) + "b".repeat(65536)) })
   expect(range).not.toHaveBeenCalled()
 })
 it("rejects a file changed between snapshot and metadata verification", async () => {
   const f = await fixture("old")
   const read = f.scope.fileSystem.read.bind(f.scope.fileSystem)
   vi.spyOn(f.scope.fileSystem, "read").mockImplementation(async path => {
     const bytes = await read(path); await writeFile(join(f.root, "f"), "replacement"); return bytes
   })
   await expect(f.read()).rejects.toThrow("changed during read")
 })
})
