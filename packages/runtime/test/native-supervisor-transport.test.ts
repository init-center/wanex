import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { describe, expect, it } from "vite-plus/test";
import {
  AsyncEventQueue,
  MAX_FRAME_BYTES,
  NativeChildHelperTransport,
  decodeCanonicalBase64,
  type NativeChildHelperProcess,
} from "../src/execution/native-supervisor-transport.js";
import type { ChildSupervisorStartRequest } from "../src/execution/supervisor-types.js";
import { ToolRegistry } from "../src/tools/registry.js";

function createFakeChild(): {
  readonly child: NativeChildHelperProcess;
  readonly stdout: PassThrough;
  readonly stderr: PassThrough;
  readonly stdin: PassThrough;
} {
  const emitter = new EventEmitter();
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  const stdin = new PassThrough();
  const child: NativeChildHelperProcess = Object.assign(emitter, {
    stdin,
    stdout,
    stderr,
  });
  return { child, stdout, stderr, stdin };
}

const sampleRequest: ChildSupervisorStartRequest = {
  claim: {
    runId: "run_test",
    attemptId: "att_test",
    claimToken: "a".repeat(32),
  },
  childId: "child_1",
  program: "/bin/echo",
  args: ["ok"],
  cwd: "/tmp",
  environment: {},
  inputMode: "closed",
  stdin: new Uint8Array(0),
  stdoutLimitBytes: 1024,
  stderrLimitBytes: 1024,
  terminationGraceMs: 1000,
};

describe("Wave 4 native-supervisor-transport & ToolRegistry hardening", () => {
  it("validates and decodes canonical RFC 4648 base64 in a single pass", () => {
    expect(decodeCanonicalBase64("")?.toString("utf8")).toBe("");
    for (const sample of ["a", "ab", "abc", "hello world!", "\u0000\u00ff\u00fe\u00fd"]) {
      const encoded = Buffer.from(sample, "utf8").toString("base64");
      expect(decodeCanonicalBase64(encoded)?.toString("utf8")).toBe(sample);
    }
    // Non-canonical trailing padding bits must be rejected (for 'a' = 0x61, canonical is "YQ==", "YR==" sets low bits).
    expect(decodeCanonicalBase64("YR==")).toBeUndefined();
    // Single-pad non-canonical bit (for 'ab', canonical is "YWI=", "YWJ=" sets unused low 2 bits).
    expect(decodeCanonicalBase64("YWJ=")).toBeUndefined();
    // Invalid length / characters / misplaced '='.
    expect(decodeCanonicalBase64("YQ")).toBeUndefined();
    expect(decodeCanonicalBase64("YQ=A")).toBeUndefined();
    expect(decodeCanonicalBase64("YW\nI=")).toBeUndefined();
  });

  it("streams multi-frame stdout bursts exceeding 2 MiB without mid-frame truncation", async () => {
    const { child, stdout } = createFakeChild();
    const transport = new NativeChildHelperTransport(child, sampleRequest, "test helper");
    const chunkText = "x".repeat(512 * 1024);
    const frameCount = 6; // ~3 MiB total burst > MAX_FRAME_BYTES (2 MiB)
    const frames = Array.from({ length: frameCount }, (_, i) =>
      `${JSON.stringify({ seq: i, data: chunkText })}\n`,
    );
    // Deliver all 6 frames in one burst exceeding MAX_FRAME_BYTES.
    stdout.emit("data", Buffer.from(frames.join(""), "utf8"));

    for (let i = 0; i < frameCount; i += 1) {
      const parsed = await transport.readFrame(Date.now() + 5_000);
      expect(parsed.seq).toBe(i);
      expect((parsed.data as string).length).toBe(chunkText.length);
    }
  });

  it("rejects a single oversized NDJSON frame exceeding MAX_FRAME_BYTES", async () => {
    const { child, stdout } = createFakeChild();
    const transport = new NativeChildHelperTransport(child, sampleRequest, "test helper");
    stdout.emit("data", Buffer.alloc(MAX_FRAME_BYTES + 16, 0x61));
    await expect(transport.readFrame(Date.now() + 5_000)).rejects.toThrow(/exceeded its limit/);
  });

  it("maintains O(1) FIFO order in AsyncEventQueue and discards when disabled", async () => {
    const disabled = new AsyncEventQueue<number>(false);
    disabled.push(1);
    disabled.push(2);
    disabled.close();
    const empty: number[] = [];
    for await (const item of disabled.iterable) empty.push(item);
    expect(empty).toEqual([]);

    const queue = new AsyncEventQueue<number>(true);
    for (let i = 0; i < 200; i += 1) queue.push(i);
    queue.close();
    const drained: number[] = [];
    for await (const item of queue.iterable) drained.push(item);
    expect(drained.length).toBe(200);
    expect(drained[0]).toBe(0);
    expect(drained[199]).toBe(199);
  });

  it("compiles schemas across tools using shared Ajv and handles $id schemas cleanly", async () => {
    const registry = new ToolRegistry();
    registry.register({
      name: "tool_plain",
      description: "Plain schema tool",
      inputSchema: {
        type: "object",
        properties: { text: { type: "string" } },
        required: ["text"],
        additionalProperties: false,
      },
      risk: "read_only",
      idempotent: true,
      concurrency: "parallel_safe",
      resultMode: "immediate",
      runtimeBinding: { implementationId: "test-plain", implementationRevision: "1" },
      invoke: async (invocation) => ({
        outcome: "succeeded",
        toolCallId: invocation.toolCallId,
        content: [{ type: "text", text: "ok" }],
      }),
    });
    registry.register({
      name: "tool_with_id",
      description: "Schema with $id",
      inputSchema: {
        $id: "https://wanex.local/schemas/test-tool",
        type: "object",
        properties: { count: { type: "integer" } },
        required: ["count"],
        additionalProperties: false,
      },
      risk: "read_only",
      idempotent: true,
      concurrency: "parallel_safe",
      resultMode: "immediate",
      runtimeBinding: { implementationId: "test-with-id", implementationRevision: "1" },
      invoke: async (invocation) => ({
        outcome: "succeeded",
        toolCallId: invocation.toolCallId,
        content: [{ type: "text", text: "ok" }],
      }),
    });
    expect(registry.list().map((d) => d.name)).toEqual(["tool_plain", "tool_with_id"]);
  });
});
