import {
  isAgentHostServerMessage,
  type AgentHostClientMessage,
  type AgentHostClientTransport,
  type AgentHostCommandRequest,
  type AgentHostError,
  type AgentHostErrorCode,
  type AgentHostErrorResponse,
  type AgentHostEvent,
  type AgentHostEventReplayRequest,
  type AgentHostEventReplayResponse,
  type AgentHostHandshakeRequest,
  type AgentHostHandshakeResponse,
  type AgentHostOperationResponse,
  type AgentHostReadRequest,
  type AgentHostServerMessage,
} from "@wanex/protocol"

export interface AgentHostClient {
  handshake(
    request: Omit<AgentHostHandshakeRequest, "kind">
  ): Promise<AgentHostHandshakeResponse>
  command(
    request: Omit<
      AgentHostCommandRequest,
      "kind" | "operationKind" | "requestId"
    >
  ): Promise<AgentHostOperationResponse>
  read(
    request: Omit<AgentHostReadRequest, "kind" | "operationKind" | "requestId">
  ): Promise<AgentHostOperationResponse>
  replay(
    request: Omit<AgentHostEventReplayRequest, "kind" | "requestId">
  ): Promise<AgentHostEventReplayResponse>
  subscribe(listener: (event: AgentHostEvent) => void): () => void
}

export type AgentHostClientErrorCode =
  | AgentHostErrorCode
  | "invalid_response"

export class AgentHostClientError extends Error {
  readonly code: AgentHostClientErrorCode
  readonly detail?: AgentHostError

  constructor(
    code: AgentHostClientErrorCode,
    message: string,
    detail?: AgentHostError
  ) {
    super(message)
    this.name = "AgentHostClientError"
    this.code = code
    if (detail !== undefined) this.detail = detail
  }
}

export function createAgentHostClient(
  transport: AgentHostClientTransport,
  createRequestId: () => string = defaultAgentHostRequestId
): AgentHostClient {
  const client: AgentHostClient = {
    async handshake(request) {
      const response = await send(transport, {
        kind: "wanex.agent-host.handshake.request",
        ...request
      })
      if (isAgentHostErrorResponse(response)) throw clientError(response)
      if (!isHandshakeResponseFor(response)) {
        throw new AgentHostClientError(
          "invalid_response",
          "Agent Host handshake response is invalid"
        )
      }
      return response
    },
    async command(request) {
      const requestId = createRequestId()
      const response = await send(transport, {
        kind: "wanex.agent-host.operation.request",
        operationKind: "command",
        requestId,
        ...request
      })
      return operationClientResponse(response, requestId)
    },
    async read(request) {
      const requestId = createRequestId()
      const response = await send(transport, {
        kind: "wanex.agent-host.operation.request",
        operationKind: "read",
        requestId,
        ...request
      })
      return operationClientResponse(response, requestId)
    },
    async replay(request) {
      const requestId = createRequestId()
      const response = await send(transport, {
        kind: "wanex.agent-host.events.replay.request",
        requestId,
        ...request
      })
      if (isAgentHostErrorResponse(response)) throw clientError(response)
      if (
        !isAgentHostServerMessage(response) ||
        response.kind !== "wanex.agent-host.events.replay.response" ||
        response.requestId !== requestId
      ) {
        throw new AgentHostClientError(
          "invalid_response",
          "Agent Host replay response is invalid"
        )
      }
      return response
    },
    subscribe(listener) {
      return transport.subscribe((value) => {
        if (
          !isAgentHostServerMessage(value) ||
          value.kind !== "wanex.agent-host.event"
        ) {
          return
        }
        try {
          listener(value)
        } catch {
          // One client listener cannot affect the transport.
        }
      })
    }
  }
  return Object.freeze(client)

  async function send(
    hostTransport: AgentHostClientTransport,
    request: AgentHostClientMessage
  ): Promise<AgentHostServerMessage> {
    let response: unknown
    try {
      response = await hostTransport.send(request)
    } catch {
      throw new AgentHostClientError(
        "transport_failure",
        "Agent Host transport failed"
      )
    }
    if (!isAgentHostServerMessage(response)) {
      throw new AgentHostClientError(
        "invalid_response",
        "Agent Host response is invalid"
      )
    }
    return response
  }

  function operationClientResponse(
    response: AgentHostServerMessage,
    requestId: string
  ): AgentHostOperationResponse {
    if (isAgentHostErrorResponse(response)) throw clientError(response)
    if (
      !isAgentHostServerMessage(response) ||
      response.kind !== "wanex.agent-host.operation.response" ||
      response.requestId !== requestId
    ) {
      throw new AgentHostClientError(
        "invalid_response",
        "Agent Host operation response is invalid"
      )
    }
    return response
  }
}

function clientError(response: AgentHostErrorResponse): AgentHostClientError {
  return new AgentHostClientError(
    response.error.code,
    response.error.message,
    response.error
  )
}

function isAgentHostErrorResponse(
  value: AgentHostServerMessage
): value is AgentHostErrorResponse {
  return value.kind === "wanex.agent-host.error"
}

function isHandshakeResponseFor(
  value: AgentHostServerMessage
): value is AgentHostHandshakeResponse {
  return value.kind === "wanex.agent-host.handshake.response"
}

let agentHostRequestSequence = 0

function defaultAgentHostRequestId(): string {
  agentHostRequestSequence =
    (agentHostRequestSequence + 1) % Number.MAX_SAFE_INTEGER
  return `agent-host-${Date.now().toString(36)}-${agentHostRequestSequence.toString(36)}`
}
