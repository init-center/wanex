import { createHash } from "node:crypto"
import { describe, expect, it, vi } from "vite-plus/test"
import type {
  ModelEndpoint,
  ResourceRecord,
  ToolCallMessagePart,
  ToolResultContentPart
} from "@wanex/protocol"
import type { CoreStore } from "@wanex/storage"
import {
  admitUserMessage,
  prepareProviderReplayResources
} from "../src/resources/input.js"
import { toolResultContentDigest } from "../src/tools/parts.js"
import { runToolBatch } from "../src/execution/core/tool-execution.js"
import type { PreparedToolExecution, ToolRegistry } from "../src/tools/index.js"

const TEST_BYTES = new TextEncoder().encode("hello-wave3-resource")
const TEST_SHA = createHash("sha256").update(TEST_BYTES).digest("hex")

const TEXT_DOC_RESOURCE: ResourceRecord = {
  id: "res_wave3_doc",
  logicalPath: "uploads/doc.pdf",
  kind: "document",
  origin: "user_upload",
  state: "available",
  sha256: TEST_SHA,
  sizeBytes: TEST_BYTES.byteLength,
  mediaType: "application/pdf",
  createdAt: 1,
  updatedAt: 1
}

const TEST_ENDPOINT: ModelEndpoint = {
  id: "ep_wave3",
  connection: {
    id: "conn_wave3",
    providerId: "openai",
    baseUrl: "https://api.example.test"
  },
  protocol: {
    id: "openai-responses"
  },
  model: {
    id: "gpt-test",
    operations: ["conversation"],
    inputModalities: ["text", "document", "image"],
    outputModalities: ["text"],
    features: ["tool_calling"],
    catalog: { source: "builtin", catalogId: "test", revision: "1" }
  }
}

describe("Wave 3 runtime amplification regressions", () => {
  it("admitUserMessage fetches each resource record once instead of twice", async () => {
    const getResource = vi.fn(async () => TEXT_DOC_RESOURCE)
    const admitted = await admitUserMessage(
      { getResource } as unknown as Pick<CoreStore, "getResource">,
      TEST_ENDPOINT,
      [
        { type: "text", text: "Summarize this PDF" },
        { type: "resource", resourceId: TEXT_DOC_RESOURCE.id }
      ]
    )
    expect(admitted.resources).toHaveLength(1)
    expect(getResource).toHaveBeenCalledTimes(1)
  })

  it("prepareProviderReplayResources deduplicates repeated immutable resource reads and avoids double getResource on tool results", async () => {
    const getResource = vi.fn(async () => TEXT_DOC_RESOURCE)
    const readResourceContent = vi.fn(async () => ({
      resourceId: TEXT_DOC_RESOURCE.id,
      sha256: TEST_SHA,
      totalSizeBytes: TEST_BYTES.byteLength,
      offset: 0,
      content: TEST_BYTES,
      eof: true
    }))
    const prepareImageResource = vi.fn()
    const storage = {
      getResource,
      readResourceContent,
      prepareImageResource
    } as unknown as Pick<CoreStore, "getResource" | "readResourceContent" | "prepareImageResource">

    const toolContent: readonly ToolResultContentPart[] = [
      {
        type: "resource",
        resourceId: TEXT_DOC_RESOURCE.id,
        sha256: TEST_SHA,
        sizeBytes: TEST_BYTES.byteLength,
        kind: "document",
        mediaType: "application/pdf"
      }
    ]

    const prepared = await prepareProviderReplayResources(
      storage,
      {
        protocol: { id: "openai-responses", family: "openai-responses", apiVersion: "v1" } as never,
        inputModalities: ["text", "document", "image"]
      },
      [
        {
          role: "user",
          content: [
            {
              type: "resource",
              id: "user_res_1",
              resourceId: TEXT_DOC_RESOURCE.id,
              sha256: TEST_SHA,
              sizeBytes: TEST_BYTES.byteLength,
              kind: "document",
              mediaType: "application/pdf"
            }
          ]
        },
        {
          role: "tool",
          content: [
            {
              type: "tool_result",
              id: "tr_1",
              toolCallId: "tc_1",
              isError: false,
              content: toolContent,
              contentDigest: toolResultContentDigest(toolContent)
            }
          ]
        }
      ]
    )

    expect(prepared).toHaveLength(2)
    // Deduplicated across user + tool_result replay for the same immutable resource evidence.
    expect(readResourceContent).toHaveBeenCalledTimes(1)
    expect(getResource).toHaveBeenCalledTimes(1)
  })

  it("runToolBatch prepares parallel_safe tool calls concurrently", async () => {
    let arrived = 0
    let releaseBarrier!: () => void
    const barrier = new Promise<void>((resolve) => {
      releaseBarrier = resolve
    })

    const prepareExecution = vi.fn(async (req: { readonly toolName: string }) => {
      arrived += 1
      if (arrived === 2) releaseBarrier()
      // Would deadlock / time out if prepareCall ran sequentially.
      await barrier
      return {
        permission: { status: "allowed" },
        toolName: req.toolName
      } as unknown as PreparedToolExecution
    })

    const beginPreparedExecution = vi.fn(async (req: { readonly toolCallId: string }) => ({
      execution: { id: `exec_${req.toolCallId}`, toolCallId: req.toolCallId, state: "running" },
      attempt: { id: `att_${req.toolCallId}` }
    }))

    const executePrepared = vi.fn(async (req: { readonly toolCallId: string }) => ({
      state: "completed",
      result: {
        type: "tool_result",
        id: `tr_${req.toolCallId}`,
        toolCallId: req.toolCallId,
        isError: false,
        content: [{ type: "text", text: "ok" }],
        contentDigest: "digest"
      }
    }))

    const tools = {
      get: () => ({ name: "parallel_reader", concurrency: "parallel_safe" }),
      prepareExecution,
      beginPreparedExecution,
      executePrepared
    } as unknown as ToolRegistry

    const calls: readonly ToolCallMessagePart[] = [
      { type: "tool_call", id: "p1", toolCallId: "tc_1", toolName: "parallel_reader", input: {} },
      { type: "tool_call", id: "p2", toolCallId: "tc_2", toolName: "parallel_reader", input: {} }
    ]

    const getToolExecutionByCall = vi.fn(async () => null)

    const results = await runToolBatch(tools, {
      principalId: "principal_1",
      sessionId: "ses_1",
      turnId: "turn_1",
      attemptId: "att_1",
      inputId: "in_1",
      sourceMessageId: "msg_1",
      jobId: "job_1",
      workerId: "w_1",
      leaseToken: "lease_1",
      permissionPolicy: undefined,
      storage: { getToolExecutionByCall } as never,
      timeoutMs: undefined,
      maxConcurrency: 4,
      budgetGrantId: undefined,
      calls,
      signal: new AbortController().signal
    })

    expect(results).toHaveLength(2)
    expect(prepareExecution).toHaveBeenCalledTimes(2)
    expect(arrived).toBe(2)
  })
})
