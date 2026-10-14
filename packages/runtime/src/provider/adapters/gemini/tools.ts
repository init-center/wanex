import type { JsonValue, ModelDescriptor } from "@wanex/protocol"
import type { ProviderRequest } from "../../types.js"
import { expectRecord, expectString } from "../../utils.js"

export function geminiToolRequest(model: ModelDescriptor, request: ProviderRequest): Record<string, JsonValue> {
  const tools = request.tools ?? []
  if (tools.length === 0) {
    if (request.toolChoice !== undefined || request.parallelToolCalls !== undefined) throw new Error("Gemini tool options require tools")
    return {}
  }
  if (!model.features.includes("tool_calling")) throw new Error("Gemini model does not support tools")
  if (request.parallelToolCalls === true && !model.features.includes("parallel_tool_calls")) throw new Error("Gemini model does not support parallel tools")
  const names = new Set<string>()
  const declarations = tools.map((tool) => {
    if (!/^[a-zA-Z0-9_.:-]{1,128}$/.test(tool.name) || names.has(tool.name)) throw new Error("invalid or duplicate Gemini tool name")
    names.add(tool.name)
    expectRecord(tool.inputSchema, "Gemini tool schema")
    return { name: tool.name, description: tool.description, parametersJsonSchema: tool.inputSchema }
  })
  const choice = request.toolChoice ?? "auto"
  if (typeof choice === "object" && !names.has(choice.name)) throw new Error("unknown Gemini tool choice")
  return {
    tools: [{ functionDeclarations: declarations }],
    toolConfig: { functionCallingConfig: {
      mode: choice === "auto" ? "AUTO" : choice === "none" ? "NONE" : "ANY",
      ...(typeof choice === "object" ? { allowedFunctionNames: [choice.name] } : {})
    } }
  }
}

export function geminiFunctionCall(value: unknown, request: ProviderRequest) {
  const call = expectRecord(value, "Gemini function call")
  if (Object.keys(call).some((key) => !["name", "args", "id"].includes(key))) throw new Error("unsupported Gemini function call")
  const name = expectString(call.name, "Gemini function name")
  if (!request.tools?.some((tool) => tool.name === name) || request.toolChoice === "none" ||
    (typeof request.toolChoice === "object" && request.toolChoice.name !== name)) throw new Error("unrequested Gemini function")
  const args = call.args === undefined ? {} : expectRecord(call.args, "Gemini function args")
  const id = call.id === undefined ? undefined : expectString(call.id, "Gemini function ID")
  if (id !== undefined && (id.length === 0 || id.length > 1024)) throw new Error("invalid Gemini function ID")
  return { name, args, id }
}
