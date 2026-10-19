import type { AssistantOutputPhase, MessagePart, ProviderState } from "@wanex/protocol"
import {
  expectArray,
  expectString,
  isRecord,
  toRpcJsonValueFromUnknown
} from "./codec-common.js"
import type { MessagePartsWire } from "./generated/storage-rpc.js"

export function messagePartsToJson(
  parts: readonly MessagePart[]
): MessagePartsWire {
  return parts.map(toRpcJsonValueFromUnknown)
}

export function expectProviderState(value: unknown): ProviderState {
  if (!isRecord(value)) {
    throw new Error("provider state must be an object")
  }
  return value as unknown as ProviderState
}

export function messagePartFromJson(value: unknown): MessagePart {
  if (!isRecord(value)) {
    throw new Error("message part must be an object")
  }
  expectString(value.type, "message part.type")
  expectString(value.id, "message part.id")
  if (value.outputPhase !== undefined) {
    if (value.type !== "text") throw new Error("outputPhase requires a text part")
    expectOutputPhase(value.outputPhase)
  }
  return value as unknown as MessagePart
}

export function expectOutputPhase(value: unknown): AssistantOutputPhase {
  if (value !== "commentary" && value !== "partial_answer" && value !== "final_answer") {
    throw new Error("invalid assistant output phase")
  }
  return value
}

export function messagePartsFromJson(value: unknown): readonly MessagePart[] {
  const parts = expectArray(value, "message parts")
  return parts.map((part, index) => {
    try {
      return messagePartFromJson(part)
    } catch (error) {
      throw new Error(`message part ${index}: ${(error as Error).message}`)
    }
  })
}
