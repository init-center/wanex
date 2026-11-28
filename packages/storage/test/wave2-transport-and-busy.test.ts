import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vite-plus/test"
import { PersistentSystemServiceStorageWireTransport } from "../src/transport-local-persistent.js"

const tempDirs: string[] = []

afterEach(async () => {
  while (tempDirs.length > 0) {
    await rm(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe("Wave 2 persistent transport diagnostics", () => {
  it("retains bounded child stderr output in closed-process errors", async () => {
    const dir = await mkdtemp(join(tmpdir(), "wanex-wave2-stderr-"))
    tempDirs.push(dir)
    const scriptPath = join(dir, "crash-service.mjs")
    await writeFile(
      scriptPath,
      [
        "process.stderr.write('fatal: simulated storage panic\\n')",
        "process.exit(1)"
      ].join("\n"),
      "utf8"
    )
    await chmod(scriptPath, 0o755)
    const transport = new PersistentSystemServiceStorageWireTransport({
      storeDir: dir,
      serviceBin: process.execPath,
      serviceArgsPrefix: [scriptPath],
      restartBackoffMs: 1
    })
    try {
      await expect(
        transport.exchange({
          storage_rpc_version: 1,
          request_id: "req_stderr_1",
          request: { command: "doctor" }
        })
      ).rejects.toThrow(/fatal: simulated storage panic/)
    } finally {
      await transport.close()
    }
  })
})
