import { createToolRuntimeBinding, type ToolInvocation } from "@wanex/runtime/tools"
import { digest } from "../store.js"

export function isolatedChangeRuntimeBinding(generationKey: string) {
  return createToolRuntimeBinding({ implementationId: "wanex.assistant.workspace.prepare-isolated-changes", implementationRevision: "1", configuration: { generationKey } })
}

export function isolatedChangeTaskId(generationKey: string, rootId: string, invocation: Pick<ToolInvocation, "principalId" | "sessionId" | "turnId" | "toolCallId" | "input">): string {
  return `wtsk_${digest([generationKey, rootId, invocation.principalId, invocation.sessionId, invocation.turnId, invocation.toolCallId, invocation.input])}`
}
