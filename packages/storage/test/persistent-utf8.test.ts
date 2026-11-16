import type { ChildProcessWithoutNullStreams } from "node:child_process"
import { EventEmitter } from "node:events"
import { PassThrough } from "node:stream"
import { afterEach, expect, it, vi } from "vite-plus/test"
import type { JsonValue } from "@wanex/protocol"
import { PersistentSystemServiceStorageWireTransport } from "../src/transport-local-persistent.js"
import { fromRpcFinishProviderInvocationReceipt } from "../src/codec-provider-invocations.js"
import { digestCanonicalJson } from "../src/codec-canonical.js"
import type { StorageRpcRequestEnvelope } from "../src/generated/storage-rpc.js"

const { spawn } = vi.hoisted(() => ({ spawn: vi.fn() }))
vi.mock("node:child_process", () => ({ spawn }))
afterEach(() => spawn.mockReset())

function child() {
  const process = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(),
    exitCode: null as number | null, signalCode: null,
  })
  const close = () => { process.exitCode = 0; process.emit("close", 0, null) }
  process.stdin.on("finish", close)
  return { process, close }
}

function transport() {
  return new PersistentSystemServiceStorageWireTransport({
    storeDir: "unused-controlled-store", serviceBin: process.execPath, restartBackoffMs: 0,
  })
}

const request = (id: string): StorageRpcRequestEnvelope => ({
  storage_rpc_version: 1, request_id: id, request: { command: "doctor" },
})

async function exchange(wire: PersistentSystemServiceStorageWireTransport, id: string) {
  const c = child()
  spawn.mockImplementationOnce(() => {
    queueMicrotask(() => c.process.emit("spawn"))
    return c.process as unknown as ChildProcessWithoutNullStreams
  })
  const admitted = new Promise<void>(resolve => c.process.stdin.once("data", () => resolve()))
  const response = wire.exchange(request(id))
  await admitted
  return { ...c, response }
}

for (const glyph of ["é", "汉", "𠮷"]) {
  for (let offset = 1; offset < Buffer.byteLength(glyph); offset++) {
    it(`preserves ${Buffer.byteLength(glyph)}-byte UTF-8 split after byte ${offset}`, async () => {
      const wire = transport()
      try {
        const c = await exchange(wire, "unicode")
        const value = { text: `before${glyph}after`, nested: ["中文 🌙", "العربية"] }
        const bytes = Buffer.from(JSON.stringify({ request_id: "unicode", value }) + "\n")
        const split = bytes.indexOf(Buffer.from(glyph)) + offset
        c.process.stdout.write(bytes.subarray(0, split))
        c.process.stdout.write(bytes.subarray(split))
        expect(await c.response).toEqual({ request_id: "unicode", value })
      } finally { await wire.close() }
    })
  }
}

it("retains the digest of a large completed tool response split inside its Chinese content", async () => {
  const wire = transport()
  try {
    const c = await exchange(wire, "finish")
    const text = "广西城市天气 🌧️ café العربية\n".repeat(3_000)
    const checkpoint: JsonValue = {
      parts: [{ type: "text", id: "text", text }, { type: "tool_call", id: "call", toolCallId: "call", toolName: "workspace_apply_changeset", input: { text } }],
      providerState: [], finish: { type: "finish", reason: "tool_calls" },
      metrics: { timeToFirstTokenMs: 3.125 },
    }
    const receipt: JsonValue = { invocation: {
      id: "invocation", session_id: "session", turn_id: "turn", attempt_id: "attempt", input_id: "input", job_id: "job",
      step: 8, invocation_number: 1, execution_binding_digest: "a".repeat(64), request_digest: "b".repeat(64),
      input_resources: [], state: "succeeded", output_observed: true, started_at: 1, updated_at: 2,
      response_checkpoint: checkpoint, response_digest: digestCanonicalJson(checkpoint),
    } }
    const bytes = Buffer.from(JSON.stringify({ request_id: "finish", value: receipt }) + "\n")
    const split = bytes.indexOf(Buffer.from("广西"), 65_536) + 1
    expect(split).toBeGreaterThan(65_536)
    c.process.stdout.write(bytes.subarray(0, split))
    c.process.stdout.write(bytes.subarray(split))
    const response = await c.response as { value: JsonValue }
    const decoded = fromRpcFinishProviderInvocationReceipt(response.value)
    expect(decoded.invocation.responseCheckpoint).toEqual(checkpoint)
    expect(decoded.invocation.responseDigest).toBe(digestCanonicalJson(checkpoint))
  } finally { await wire.close() }
})

it("does not carry an unfinished UTF-8 character into a replacement process", async () => {
  const wire = transport()
  try {
    const first = await exchange(wire, "old")
    const rejected = expect(first.response).rejects.toMatchObject({ code: "local_persistent_closed" })
    first.process.stdout.write(Buffer.from([0xe6, 0xb1]))
    first.close()
    await rejected
    const next = await exchange(wire, "new")
    next.process.stdout.write(Buffer.from(JSON.stringify({ request_id: "new", value: "新的响应 🌙" }) + "\n"))
    expect(await next.response).toEqual({ request_id: "new", value: "新的响应 🌙" })
  } finally { await wire.close() }
})
