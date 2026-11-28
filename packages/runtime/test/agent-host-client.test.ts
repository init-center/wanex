import { describe, expect, it } from "vite-plus/test"
import type { AgentHostEvent } from "@wanex/protocol"
import { createAgentHostClient } from "../src/host/index.js"

describe("AgentHostClient (Layer 4 runtime/host)", () => {
  it("provides one validated client port over any message transport", async () => {
    const requests: unknown[] = []
    const listeners = new Set<(event: unknown) => void>()
    const client = createAgentHostClient(
      {
        async send(request) {
          requests.push(request)
          if (request.kind === "wanex.agent-host.handshake.request") {
            return {
              kind: "wanex.agent-host.handshake.response",
              protocolVersion: 1,
              connectionId: "conn_client",
              host: {
                hostId: "host_client",
                instanceId: "instance_client",
                connectionKind: "in_process",
                executionLocation: "local"
              },
              capabilities: {
                revision: 1,
                domains: ["assistant"],
                features: ["canonical_reads", "idempotent_commands"],
                maxFrameBytes: 1024,
                maxEventPageSize: 10,
                eventReplay: "bounded"
              }
            }
          }
          if (request.kind === "wanex.agent-host.events.replay.request") {
            return {
              kind: "wanex.agent-host.events.replay.response",
              requestId: request.requestId,
              outcome: "replayed",
              page: {
                streamId: request.streamId,
                events: [],
                earliestSequence: 0,
                latestSequence: 0,
                hasMore: false
              }
            }
          }
          return {
            kind: "wanex.agent-host.operation.response",
            requestId: request.requestId,
            operationKind: request.operationKind,
            outcome: "completed",
            result: { ok: true }
          }
        },
        subscribe(listener) {
          listeners.add(listener)
          return () => listeners.delete(listener)
        }
      },
      (() => {
        let sequence = 0
        return () => `client_request_${++sequence}`
      })()
    )

    await expect(
      client.handshake({
        protocolVersion: 1,
        clientId: "client_1",
        accessToken: "access_1",
        requestedDomains: ["assistant"]
      })
    ).resolves.toMatchObject({ connectionId: "conn_client" })
    await expect(
      client.command({
        idempotencyKey: "idem_1",
        domain: "assistant",
        operation: "conversation.submit",
        payload: { text: "hello" }
      })
    ).resolves.toMatchObject({ outcome: "completed" })
    await expect(
      client.read({
        domain: "assistant",
        operation: "snapshot.read",
        payload: {}
      })
    ).resolves.toMatchObject({ operationKind: "read" })
    await expect(
      client.replay({ streamId: "stream_1", afterSequence: 0, limit: 10 })
    ).resolves.toMatchObject({ outcome: "replayed" })

    const received: AgentHostEvent[] = []
    client.subscribe((event) => received.push(event))
    for (const listener of listeners) {
      listener({
        kind: "wanex.agent-host.event",
        streamId: "stream_1",
        sequence: 1,
        eventId: "event_1",
        domain: "assistant",
        type: "snapshot.changed",
        payload: {},
        occurredAt: 1
      })
    }
    expect(received).toHaveLength(1)
    expect(requests).toHaveLength(4)
  })

  it("surfaces Host errors and rejects mismatched operation responses", async () => {
    const client = createAgentHostClient(
      {
        async send(request) {
          if (request.kind === "wanex.agent-host.operation.request") {
            return {
              kind: "wanex.agent-host.error",
              requestId: request.requestId,
              error: {
                code: "unauthorized",
                message: "denied",
                retryable: false
              }
            }
          }
          return {
            kind: "wanex.agent-host.error",
            error: {
              code: "unauthenticated",
              message: "handshake required",
              retryable: true
            }
          }
        },
        subscribe: () => () => undefined
      },
      () => "client_error"
    )

    await expect(
      client.command({
        idempotencyKey: "idem_error",
        domain: "assistant",
        operation: "conversation.submit",
        payload: {}
      })
    ).rejects.toMatchObject({
      code: "unauthorized",
      message: "denied"
    })

    const mismatched = createAgentHostClient(
      {
        async send() {
          return {
            kind: "wanex.agent-host.operation.response",
            requestId: "different_request",
            operationKind: "read",
            outcome: "completed",
            result: {}
          }
        },
        subscribe: () => () => undefined
      },
      () => "expected_request"
    )
    await expect(
      mismatched.read({
        domain: "assistant",
        operation: "snapshot.read",
        payload: {}
      })
    ).rejects.toMatchObject({ code: "invalid_response" })
  })
})
