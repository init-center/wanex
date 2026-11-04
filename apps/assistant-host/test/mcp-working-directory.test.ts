import { mkdtemp, rm, lstat, symlink } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, it } from "vite-plus/test"
import { prepareMcpWorkingDirectory } from "../src/mcp/working-directory.js"
import { parseLocalMcpSettingsCommand } from "../src/mcp/settings/validation.js"

it("allocates stable private per-server working directories and rejects symlink substitution", async () => {
  const root = await mkdtemp(join(tmpdir(), "wanex-mcp-"))
  try {
    const first = await prepareMcpWorkingDirectory(root, "server-one")
    expect(await prepareMcpWorkingDirectory(root, "server-one")).toBe(first)
    const second = await prepareMcpWorkingDirectory(root, "server-two")
    expect(second).not.toBe(first)
    if (process.platform !== "win32") expect((await lstat(first)).mode & 0o777).toBe(0o700)
    await symlink(second, join(root, "server-link"), "dir")
    await expect(prepareMcpWorkingDirectory(root, "server-link")).rejects.toThrow()
    await expect(prepareMcpWorkingDirectory(root, "../escape")).rejects.toThrow()
  } finally { await rm(root, { recursive: true, force: true }) }
})

it("validates protocol overrides, transport mode and empty credential slots at the Host boundary", () => {
  const request = { serverId: "notes", expectedRevision: null, label: "Notes", enabled: true, connectTimeoutMs: 1000, requestTimeoutMs: 2000, protocolVersion: "2026-07-28", transport: { kind: "streamable_http", mode: "streamable_http", url: "https://example.com/mcp", headers: [{ name: "x-empty", source: { kind: "empty" } }] } }
  expect(parseLocalMcpSettingsCommand({ operation: "save-server", request })).toMatchObject({ request })
  expect(() => parseLocalMcpSettingsCommand({ operation: "save-server", request: { ...request, protocolVersion: "latest" } })).toThrow()
  expect(() => parseLocalMcpSettingsCommand({ operation: "save-server", request: { ...request, transport: { ...request.transport, mode: "sse" } } })).toThrow()
  expect(() => parseLocalMcpSettingsCommand({ operation: "stage-credential", request: { serverId: "notes", transport: "streamable_http", name: "authorization", value: "private", protocolVersion: "legacy" } })).toThrow()
})
