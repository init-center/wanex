import { isPublicQuery } from "../public-query/tools.js";
import { ToolRegistry, type ToolDefinition } from "@wanex/runtime/tools";
import {
  DEFAULT_ASSISTANT_TOOL_PREFERENCES,
  type AssistantDefinition,
} from "@wanex/assistant/assistants";

export function assistantTools(
  tools: ToolRegistry | undefined,
  access: AssistantDefinition["access"],
  preferences: AssistantDefinition["toolPreferences"] = DEFAULT_ASSISTANT_TOOL_PREFERENCES,
  history?: ToolDefinition,
  mcpServerIds?: readonly string[],
): ToolRegistry {
  const effectivePreferences = {
    ...DEFAULT_ASSISTANT_TOOL_PREFERENCES,
    ...preferences,
  };
  const result = new ToolRegistry();
  for (const descriptor of tools?.list() ?? []) {
    // Delegation is controlled separately by durable Team authority. A read-only
    // member cannot launch writing descendants through this escape hatch.
    const tool = tools!.get(descriptor.name)!;
    const implementation = tool.runtimeBinding?.implementationId;
    if (mcpServerIds !== undefined && implementation?.startsWith("wanex.mcp.client:") &&
      !mcpServerIds.some(id => implementation.startsWith(`wanex.mcp.client:${id}:`))) continue;
    if (!toolPreferenceEnabled(descriptor.name, effectivePreferences)) continue;
    if (
      access === "read_only" &&
      descriptor.name === "workspace_request_access" &&
      descriptor.effectScope === "authorization"
    ) {
      result.register({
        ...tool,
        description:
          "Request explicit read-only access to a directory for this assistant. Never request editing authority.",
        inputSchema: {
          type: "object",
          additionalProperties: false,
          required: ["path", "effects"],
          properties: {
            path: { type: "string", minLength: 1, maxLength: 4096 },
            effects: {
              type: "array",
              minItems: 1,
              maxItems: 1,
              items: { type: "string", enum: ["read"] },
            },
            scope: { type: "string", enum: ["turn", "session"] },
            reason: { type: "string", minLength: 1, maxLength: 4096 },
          },
        },
      });
      continue;
    }
    if (access === "read_only" && descriptor.risk !== "read_only" && !isPublicQuery(tool)) continue;
    result.register(tool);
  }
  if (history !== undefined) result.register(history);
  return result;
}

function toolPreferenceEnabled(
  name: string,
  preferences: NonNullable<AssistantDefinition["toolPreferences"]>,
): boolean {
  if (name === "team_delegate") return preferences.delegation;
  if (name === "workspace_exec") return preferences.workspaceExecute;
  if (
    name === "workspace_apply_changeset" ||
    name === "workspace_propose_changes" ||
    name === "workspace_prepare_isolated_changes" ||
    name === "workspace_stop_preview" ||
    name === "workspace_undo_changeset" ||
    name === "workspace_reapply_changeset"
  )
    return preferences.workspaceWrite;
  if (name.startsWith("workspace_")) return preferences.workspaceRead;
  return true;
}
